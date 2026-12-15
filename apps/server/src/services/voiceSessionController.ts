import crypto from 'node:crypto';
import type {
  CharacterLore,
  PeerRelation,
  RelationshipStage,
  WsServerEvent,
} from '@buddy/shared';
import { eq } from 'drizzle-orm';
import { CompanionAgentSession } from '../agent/companionAgent.js';
import type { BuddyModelRuntime } from '../agent/modelFactory.js';
import type { BuddyDB } from '../db/client.js';
import {
  charactersTable,
  childrenTable,
  messagesTable,
  sessionsTable,
} from '../db/schema.js';
import {
  addDailyUsageSeconds,
  getGuardrailStatus,
} from './guardrailService.js';
import {
  getOrCreateRelation,
  getRecentIsolatedHistory,
  parseMemory,
} from './memoryService.js';
import { processCompletedSession } from './postSessionProcessor.js';
import { buildCompanionSystemPrompt } from './promptBuilder.js';
import { SentenceChunker } from './sentenceChunker.js';
import type { ASRProvider, ASRStreamSession, TTSProvider } from '../voice/interfaces.js';

interface ActiveSessionState {
  sessionId: string;
  childId: string;
  characterId: string;
  characterName: string;
  voiceId: string;
  startedAtMs: number;
  lastActivityMs: number;
  singleSessionReminderMin: number;
  remindedSingleSession: boolean;
  agent: CompanionAgentSession;
  ttsAbortController: AbortController | null;
  asrStream: ASRStreamSession | null;
  activeTurnId: number;
  idleTimer: NodeJS.Timeout | null;
  ended: boolean;
}

export interface VoiceSessionLogger {
  info: (obj: Record<string, unknown>, msg: string) => void;
  warn: (obj: Record<string, unknown>, msg: string) => void;
  error: (obj: Record<string, unknown>, msg: string) => void;
}

export interface VoiceSessionControllerDeps {
  db: BuddyDB;
  runtime: BuddyModelRuntime;
  voiceProviders: { asr: ASRProvider; tts: TTSProvider };
  sendEvent: (event: WsServerEvent) => void;
  logger: VoiceSessionLogger;
}

/**
 * Manages a single WebSocket connection's voice companion lifecycle:
 * - Isolated child × character session setup & 2-min idle archival
 * - Streaming ASR, pi-agent-core LLM, and Seed-TTS 3.0 WS orchestration
 * - Strict activeTurnId isolation for instant, glitch-free barge-in
 */
export class VoiceSessionController {
  private clientType: 'web' | 'esp32' = 'web';
  private active: ActiveSessionState | null = null;

  constructor(private readonly deps: VoiceSessionControllerDeps) {}

  setClientType(clientType: 'web' | 'esp32'): void {
    this.clientType = clientType;
  }

  async startSession(childId: string, characterId: string): Promise<void> {
    await this.finalize();

    const { db, runtime, voiceProviders, sendEvent } = this.deps;
    const child = db
      .select()
      .from(childrenTable)
      .where(eq(childrenTable.id, childId))
      .get();
    const character = db
      .select()
      .from(charactersTable)
      .where(eq(charactersTable.id, characterId))
      .get();

    if (!child || !character) {
      sendEvent({
        type: 'error',
        code: 'NOT_FOUND',
        message: '未找到对应的孩子档案或角色',
      });
      return;
    }

    const lore = JSON.parse(character.loreJson) as CharacterLore;
    const peerRelations = JSON.parse(character.peerRelationsJson) as PeerRelation[];
    const relation = getOrCreateRelation(db, child.id, character.id, lore.greetingHint);
    const memory = parseMemory(relation.memoryJson);
    const guard = getGuardrailStatus(db, child.id);

    const systemPrompt = buildCompanionSystemPrompt({
      ageGroup: child.ageGroup as '7yo' | '2yo',
      characterName: character.name,
      lore,
      peerRelations,
      hasMet: relation.hasMet,
      relationshipStage: relation.relationshipStage as RelationshipStage,
      childPreferredName: relation.childPreferredName,
      memory,
      todayStatus: relation.todayStatus,
      bedtimeWrapup: guard.bedtimeActive,
      dailyLimitWrapup: guard.dailyLimitReached,
    });

    // Strictly isolated history for this (childId, characterId) pair only
    const history = relation.hasMet
      ? getRecentIsolatedHistory(db, child.id, character.id, 10)
      : [];

    const sessionId = `sess_${crypto.randomUUID()}`;
    const nowIso = new Date().toISOString();

    db.insert(sessionsTable)
      .values({
        id: sessionId,
        childId: child.id,
        characterId: character.id,
        clientType: this.clientType,
        startedAt: nowIso,
        status: 'active',
      })
      .run();

    const agent = new CompanionAgentSession({
      sessionId,
      systemPrompt,
      history,
      runtime,
    });

    this.active = {
      sessionId,
      childId: child.id,
      characterId: character.id,
      characterName: character.name,
      voiceId: character.voiceId,
      startedAtMs: Date.now(),
      lastActivityMs: Date.now(),
      singleSessionReminderMin: child.singleSessionReminderMin,
      remindedSingleSession: false,
      agent,
      ttsAbortController: null,
      asrStream: null,
      activeTurnId: 0,
      idleTimer: null,
      ended: false,
    };

    this.resetIdleTimer(this.active);

    const greeting = guard.bedtimeActive
      ? `哈欠……已经到睡觉时间啦，我是${character.name}，我们明天再接着聊好不好？`
      : !relation.hasMet
        ? `你好呀！我是${character.name}，很高兴第一次见到你，请问我可以怎么称呼你呢？`
        : relation.childPreferredName
          ? `嗨，${relation.childPreferredName}！我是${character.name}，${relation.todayStatus ? `我${relation.todayStatus}，` : ''}今天想聊点什么呀？`
          : `嗨，好久不见！我是${character.name}，今天有什么新鲜事想分享吗？`;

    sendEvent({
      type: 'session.ready',
      sessionId,
      hasMet: relation.hasMet,
      expression: guard.bedtimeActive ? 'sleepy' : 'happy',
      greeting,
      bedtimeActive: guard.bedtimeActive,
      dailyLimitReached: guard.dailyLimitReached,
      remainingSeconds: guard.remainingSeconds,
      voiceMode: voiceProviders.tts.mode === 'volcengine' ? 'volcengine' : 'browser_fallback',
    });
  }

  handleAudioChunk(base64Data: string): void {
    if (!this.active || this.active.ended) return;
    const pcmBuf = Buffer.from(base64Data, 'base64');
    if (pcmBuf.length === 0) return;

    if (!this.active.asrStream) {
      this.active.asrStream = this.deps.voiceProviders.asr.openStream();
    }
    this.active.asrStream.pushPcm16(pcmBuf);
  }

  async handleAudioCommit(fallbackText?: string): Promise<void> {
    if (!this.active || this.active.ended) return;
    const sess = this.active;
    const asrCommitStart = Date.now();
    const stream = sess.asrStream;
    sess.asrStream = null;

    let transcript = '';
    if (this.deps.voiceProviders.asr.mode === 'volcengine' && stream) {
      transcript = await stream.finish();
    } else if (fallbackText) {
      stream?.abort();
      transcript = fallbackText;
    } else if (stream) {
      transcript = await stream.finish();
    }
    const asrMs = Date.now() - asrCommitStart;

    if (transcript.trim()) {
      this.deps.sendEvent({ type: 'asr.final', text: transcript.trim() });
      await this.runUserTurn(sess, transcript.trim(), asrMs);
    } else {
      this.deps.sendEvent({ type: 'assistant.state', state: 'idle' });
    }
  }

  async handleTextInput(text: string): Promise<void> {
    if (!this.active || this.active.ended) {
      this.deps.sendEvent({
        type: 'error',
        code: 'NO_ACTIVE_SESSION',
        message: '请先选择一位伙伴开始对话',
      });
      return;
    }
    await this.runUserTurn(this.active, text);
  }

  handleBargeIn(): void {
    if (!this.active || this.active.ended) return;
    this.active.activeTurnId++;
    this.active.ttsAbortController?.abort();
    this.active.ttsAbortController = null;
    this.active.asrStream?.abort();
    this.active.asrStream = null;
    this.active.agent.abort();
    this.deps.sendEvent({ type: 'assistant.state', state: 'idle' });
    this.deps.sendEvent({ type: 'assistant.expression', expression: 'listening' });
  }

  async finalize(): Promise<void> {
    if (!this.active || this.active.ended) return;
    const sess = this.active;
    sess.ended = true;
    this.active = null;

    if (sess.idleTimer) clearTimeout(sess.idleTimer);
    sess.activeTurnId++;
    sess.ttsAbortController?.abort();
    sess.asrStream?.abort();
    sess.asrStream = null;
    sess.agent.abort();

    const durationSec = Math.max(1, Math.round((Date.now() - sess.startedAtMs) / 1000));
    const nowIso = new Date().toISOString();

    this.deps.db
      .update(sessionsTable)
      .set({
        endedAt: nowIso,
        durationSeconds: durationSec,
      })
      .where(eq(sessionsTable.id, sess.sessionId))
      .run();

    addDailyUsageSeconds(this.deps.db, sess.childId, durationSec);

    void processCompletedSession(this.deps.db, this.deps.runtime, sess.sessionId).catch((err) => {
      this.deps.logger.error({ err, sessionId: sess.sessionId }, 'Post-session pipeline failed');
    });
  }

  private resetIdleTimer(sess: ActiveSessionState): void {
    if (sess.idleTimer) clearTimeout(sess.idleTimer);
    sess.lastActivityMs = Date.now();
    // Auto-archive session after 2 minutes of inactivity
    sess.idleTimer = setTimeout(() => {
      void this.finalize();
    }, 120_000);
  }

  private async runUserTurn(
    sess: ActiveSessionState,
    userText: string,
    asrMs = 0,
  ): Promise<void> {
    const cleaned = userText.trim();
    if (!cleaned || sess.ended) return;

    const { db, voiceProviders, sendEvent, logger } = this.deps;
    const turnStartMs = Date.now();
    let llmFirstTokenMs: number | null = null;
    let ttsFirstAudioMs: number | null = null;

    this.resetIdleTimer(sess);

    // Increment turnId and cancel any previous turn immediately
    const turnId = ++sess.activeTurnId;
    sess.ttsAbortController?.abort();
    sess.ttsAbortController = null;
    if (sess.agent.isStreaming) {
      sess.agent.abort();
    }

    db.insert(messagesTable)
      .values({
        id: `msg_${crypto.randomUUID()}`,
        sessionId: sess.sessionId,
        role: 'user',
        content: cleaned,
        expression: null,
        createdAt: new Date().toISOString(),
      })
      .run();

    // Re-check guardrails before replying
    const guard = getGuardrailStatus(db, sess.childId);
    const elapsedMin = (Date.now() - sess.startedAtMs) / 60_000;
    if (!sess.remindedSingleSession && elapsedMin >= sess.singleSessionReminderMin) {
      sess.remindedSingleSession = true;
      sendEvent({
        type: 'guardrail.notice',
        kind: 'session_reminder',
        message: `已经聊了 ${sess.singleSessionReminderMin} 分钟啦，记得眨眨眼看看远处哦！`,
      });
    }

    if (guard.bedtimeActive) {
      sendEvent({
        type: 'guardrail.notice',
        kind: 'bedtime_wrapup',
        message: '已经到夜间休息时间啦，和伙伴道个晚安吧！',
      });
    } else if (guard.dailyLimitReached) {
      sendEvent({
        type: 'guardrail.notice',
        kind: 'daily_limit_reached',
        message: '今天的聊天能量用完啦，让眼睛休息一下，明天再继续哦！',
      });
    }

    sendEvent({ type: 'assistant.state', state: 'thinking' });
    sendEvent({ type: 'assistant.expression', expression: 'thinking' });

    const ttsController = new AbortController();
    sess.ttsAbortController = ttsController;

    const chunker = new SentenceChunker();
    let ttsSeq = 0;

    const isCurrentTurn = () =>
      !ttsController.signal.aborted && !sess.ended && sess.activeTurnId === turnId;

    // Open a single persistent Seed-TTS 3.0 bidirectional WS stream for the entire turn
    const ttsStream =
      voiceProviders.tts.mode === 'volcengine'
        ? voiceProviders.tts.openStream(
            {
              voiceId: sess.voiceId,
              speedRatio: guard.bedtimeActive ? 0.92 : 1.0,
              volumeRatio: guard.bedtimeActive ? 0.85 : 1.0,
              signal: ttsController.signal,
            },
            (chunk) => {
              if (!isCurrentTurn()) return;
              if (ttsFirstAudioMs === null) {
                ttsFirstAudioMs = Date.now() - turnStartMs;
              }
              sendEvent({
                type: 'assistant.audio.chunk',
                seq: ttsSeq++,
                data: chunk.data.toString('base64'),
                mimeType: chunk.mimeType,
                sentenceText: chunk.sentenceText ?? '',
              });
            },
          )
        : null;

    let sentSpeakingState = false;
    let flushedFirstClause = false;
    const result = await sess.agent.runTurn(cleaned, {
      onExpression: (expr) => {
        if (!isCurrentTurn()) return;
        sendEvent({ type: 'assistant.expression', expression: expr });
      },
      onTextDelta: (delta) => {
        if (!isCurrentTurn()) return;
        if (llmFirstTokenMs === null) {
          llmFirstTokenMs = Date.now() - turnStartMs;
        }
        if (!sentSpeakingState) {
          sentSpeakingState = true;
          sendEvent({ type: 'assistant.state', state: 'speaking' });
        }
        sendEvent({ type: 'assistant.text.delta', delta });
        const sentences = chunker.push(delta);
        for (const s of sentences) {
          // Only force-flush the very first clause for low TTFA; let Seed-TTS 3.0
          // synthesize subsequent clauses continuously without mid-sentence stutters.
          const shouldFlush = !flushedFirstClause;
          flushedFirstClause = true;
          ttsStream?.pushText(s, shouldFlush);
        }
      },
    });

    if (!result.aborted && isCurrentTurn()) {
      const tail = chunker.flush();
      if (tail) ttsStream?.pushText(tail, false);
      if (ttsStream) {
        try {
          await ttsStream.finish();
        } catch (err) {
          if (isCurrentTurn()) {
            logger.warn({ err }, 'TTS 3.0 WS stream failed');
          }
        }
      }
    } else {
      ttsStream?.abort();
    }

    if (result.fullText.length > 0) {
      db.insert(messagesTable)
        .values({
          id: `msg_${crypto.randomUUID()}`,
          sessionId: sess.sessionId,
          role: 'assistant',
          content: result.fullText,
          expression: result.expression,
          createdAt: new Date().toISOString(),
        })
        .run();
    }

    if (!isCurrentTurn()) return;

    logger.info(
      {
        sessionId: sess.sessionId,
        asrMs,
        llmFirstTokenMs,
        ttsFirstAudioMs,
        totalTurnMs: Date.now() - turnStartMs,
        replyChars: result.fullText.length,
      },
      'Turn latency metrics',
    );

    sendEvent({
      type: 'assistant.done',
      fullText: result.fullText,
      expression: result.expression,
    });
    sendEvent({ type: 'assistant.state', state: 'idle' });
  }
}

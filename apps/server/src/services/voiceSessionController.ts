import crypto from 'node:crypto';
import type { AgentTool } from '@mariozechner/pi-agent-core';
import { Type } from '@mariozechner/pi-ai';
import type {
  CharacterLore,
  ClientCapability,
  PeerRelation,
  RelationshipStage,
  WsServerEvent,
} from '@buddy/shared';
import { desc, eq } from 'drizzle-orm';
import { CompanionAgentSession, type StreamTurnResult } from '../agent/companionAgent.js';
import {
  COMPANION_HISTORY_SOFT_CAP_TOKENS,
  computeHistoryTokenBudget,
  estimateTextTokens,
} from '../agent/contextManager.js';
import type {
  BuddyModelRuntime,
  ModelRuntimeResolver,
  ResolvedVoiceRuntime,
} from '../agent/modelFactory.js';
import type { BuddyDB } from '../db/client.js';
import {
  charactersTable,
  childrenTable,
  explorationCardsTable,
  messagesTable,
  sessionsTable,
} from '../db/schema.js';
import {
  buildCompanionEnvironmentContext,
  getFamilyTimeZone,
  getLastIsolatedInteractionIso,
} from './environmentContext.js';
import {
  addDailyUsageSeconds,
  getGuardrailStatus,
} from './guardrailService.js';
import { buildCompanionMcpTools } from './mcpClientService.js';
import {
  collectGreetingHints,
  getOrCreateRelation,
  getRecentIsolatedHistory,
  parseMemory,
  rotateTodayStatusForSession,
} from './memoryService.js';
import { parseCharacterModelOverride } from './modelConfigService.js';
import { processCompletedSession } from './postSessionProcessor.js';
import { buildCompanionSystemPrompt, type BuildPromptInput } from './promptBuilder.js';
import { SentenceChunker } from './sentenceChunker.js';
import {
  deriveCanvasTitle,
  generateInteractiveCanvas,
  isExplicitDrawRequest,
  type CanvasConversationTurn,
} from './visualGenerator.js';
import { getActiveWhispersForCharacter } from './whisperService.js';
import { emitDebugEvent, runWithDebugScope } from '../debug/telemetryBus.js';
import type { ASRProvider, ASRStreamSession, TTSProvider } from '../voice/interfaces.js';

interface ActiveCanvasDraft {
  diagramId: string;
  title: string;
  htmlContent: string | null;
}

/** Recent conversation turns handed to the canvas model (6 turns = 3 exchanges). */
const CANVAS_CONTEXT_TURNS = 6;
const CANVAS_CONTEXT_CHAR_LIMIT = 400;

const MAX_WRAPUP_TURNS = 2;
const MAX_PENDING_AUDIO_CHUNKS = 50;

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
  promptContext: Omit<BuildPromptInput, 'bedtimeWrapup' | 'dailyLimitWrapup'>;
  bedtimePromptApplied: boolean;
  dailyLimitPromptApplied: boolean;
  /** Cleared after the first assistant reply so "today status" is never repeated later. */
  todayStatusConsumed: boolean;
  wrapupTurnsUsed: number;
  locked: boolean;
  agent: CompanionAgentSession;
  voiceRuntime: {
    asr: ASRProvider;
    tts: TTSProvider;
    defaultSpeedRatio: number;
    defaultVolumeRatio: number;
  };
  ttsAbortController: AbortController | null;
  asrStream: ASRStreamSession | null;
  activeTurnId: number;
  activeCanvas: ActiveCanvasDraft | null;
  /** Canvases started in this session; lets a turn detect "asked to draw but no tool call". */
  canvasStartedCount: number;
  lastUserUtterance: string;
  lastAssistantReply: string;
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
  modelResolver?: ModelRuntimeResolver;
  runtime?: BuddyModelRuntime;
  voiceProviders?: { asr: ASRProvider; tts: TTSProvider };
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
  private capabilities = new Set<ClientCapability>(['audio_pcm16', 'pinyin_subtitle', 'svg_canvas']);
  private active: ActiveSessionState | null = null;
  private lastSessionTarget: { childId: string; characterId: string } | null = null;
  private autoResumePromise: Promise<boolean> | null = null;
  private pendingAudioChunks: Buffer[] = [];

  constructor(private readonly deps: VoiceSessionControllerDeps) {}

  setClientHello(clientType: 'web' | 'esp32', capabilities: ClientCapability[]): void {
    this.clientType = clientType;
    this.capabilities = new Set(capabilities);
  }

  async startSession(
    childId: string,
    characterId: string,
    options?: { silent?: boolean },
  ): Promise<void> {
    if (!options?.silent) {
      this.pendingAudioChunks = [];
      await this.finalize('explicit');
    } else if (this.active && !this.active.ended) {
      await this.finalize('idle');
    }
    this.lastSessionTarget = { childId, characterId };

    const { db, sendEvent } = this.deps;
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

    const characterOverride = parseCharacterModelOverride(character.modelOverrideJson);
    const companionRuntime = this.deps.modelResolver
      ? this.deps.modelResolver.resolve('companion', characterOverride)
      : this.deps.runtime!;
    const resolvedVoice: ResolvedVoiceRuntime | null = this.deps.modelResolver
      ? this.deps.modelResolver.resolveVoice()
      : null;
    const voiceRuntime = resolvedVoice
      ? {
          asr: resolvedVoice.asr,
          tts: resolvedVoice.tts,
          defaultSpeedRatio: resolvedVoice.config.defaultSpeedRatio,
          defaultVolumeRatio: resolvedVoice.config.defaultVolumeRatio,
        }
      : {
          asr: this.deps.voiceProviders!.asr,
          tts: this.deps.voiceProviders!.tts,
          defaultSpeedRatio: 1.0,
          defaultVolumeRatio: 1.0,
        };

    const lore = JSON.parse(character.loreJson) as CharacterLore;
    const peerRelations = JSON.parse(character.peerRelationsJson) as PeerRelation[];
    const greetingHintPool = collectGreetingHints(lore);
    const relation = getOrCreateRelation(db, child.id, character.id, lore.greetingHint, greetingHintPool);
    const memory = parseMemory(relation.memoryJson);
    const guard = getGuardrailStatus(db, child.id);
    const activeWhispers = getActiveWhispersForCharacter(db, child.id, character.id);
    const canRenderCanvas = this.capabilities.has('svg_canvas');

    const sessionId = `sess_${crypto.randomUUID()}`;
    // Every new session rotates to a different "today status" line (when the character
    // has a pool), so the companion stops opening with the identical sentence each visit.
    const rotatedStatus = rotateTodayStatusForSession(
      db,
      child.id,
      character.id,
      greetingHintPool,
      sessionId,
    );
    const todayStatus = rotatedStatus ?? relation.todayStatus;
    const sessionStartedAt = new Date();
    const nowIso = sessionStartedAt.toISOString();
    const familyTimeZone = getFamilyTimeZone(db);
    const lastInteractionIso = relation.hasMet
      ? getLastIsolatedInteractionIso(db, child.id, character.id)
      : null;
    const environment = buildCompanionEnvironmentContext({
      timeZone: familyTimeZone,
      now: sessionStartedAt,
      lastInteractionIso,
      clientType: this.clientType,
      capabilities: this.capabilities,
    });

    const mcpTools = buildCompanionMcpTools(db, {
      onToolStart: (statusMessage) => {
        if (!this.active || this.active.ended || this.active.sessionId !== sessionId) return;
        sendEvent({ type: 'assistant.expression', expression: 'thinking' });
        sendEvent({
          type: 'assistant.tool_status',
          status: 'running',
          message: statusMessage,
        });
      },
      onToolEnd: () => {
        if (!this.active || this.active.ended || this.active.sessionId !== sessionId) return;
        sendEvent({
          type: 'assistant.tool_status',
          status: 'done',
          message: '',
        });
      },
    });

    const promptContext: Omit<BuildPromptInput, 'bedtimeWrapup' | 'dailyLimitWrapup'> = {
      characterName: character.name,
      lore,
      peerRelations,
      hasMet: relation.hasMet,
      relationshipStage: relation.relationshipStage as RelationshipStage,
      childPreferredName: relation.childPreferredName,
      memory,
      todayStatus,
      activeWhispers,
      enableCanvasTool: canRenderCanvas,
      enableExternalTools: mcpTools.length > 0,
      environment,
    };

    const systemPrompt = buildCompanionSystemPrompt({
      ...promptContext,
      bedtimeWrapup: guard.bedtimeActive,
      dailyLimitWrapup: guard.dailyLimitReached,
    });

    const totalToolCount = (canRenderCanvas ? 1 : 0) + mcpTools.length;

    // Strictly isolated history for this (childId, characterId) pair only.
    // Bootstrap from recent sessions within 50% of the model's automatic history token budget.
    const rawHistory = relation.hasMet
      ? getRecentIsolatedHistory(db, child.id, character.id, 60)
      : [];
    const bootstrapBudget = Math.floor(
      computeHistoryTokenBudget({
        contextWindow: companionRuntime.model.contextWindow,
        maxTokens: companionRuntime.model.maxTokens,
        systemPrompt,
        toolCount: totalToolCount,
        softCapTokens: COMPANION_HISTORY_SOFT_CAP_TOKENS,
      }) * 0.5,
    );
    const history: typeof rawHistory = [];
    let bootstrapTokens = 0;
    for (let i = rawHistory.length - 1; i >= 0; i--) {
      const m = rawHistory[i]!;
      const t = 6 + estimateTextTokens(m.content);
      if (history.length > 0 && bootstrapTokens + t > bootstrapBudget) break;
      bootstrapTokens += t;
      history.unshift(m);
    }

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

    const canvasTools: AgentTool<any>[] = canRenderCanvas
      ? [
          {
            name: 'open_canvas',
            label: '打开画布',
            description:
              '在主画布上为当前对话异步创作一个网页作品（画面、互动小装置、对比图、分镜、故事场景等，形式自选）。对方明确要求“画给我看/画出来”时必须调用；其他时候只要你觉得把正在聊的内容画出来会更有趣、更直观，就可以调用。',
            parameters: Type.Object({
              title: Type.String({ description: '简短的画布标题（12字以内）' }),
              intent: Type.Optional(
                Type.String({
                  description: '一句话说明你想画什么、想呈现什么感觉（可留空，由画布自行判断）',
                }),
              ),
            }),
            execute: async (_toolCallId, rawParams) => {
              const params = rawParams as { title: string; intent?: string };
              this.triggerAsyncCanvas({
                title: params.title,
                intent: params.intent,
              });
              return {
                content: [
                  {
                    type: 'text',
                    text: '画布已开始后台绘制，请立刻继续用自然的口语接着聊，不要念出工具名或代码。',
                  },
                ],
                details: { started: true, title: params.title },
              };
            },
          },
        ]
      : [];

    const tools: AgentTool<any>[] = [...canvasTools, ...mcpTools];

    const agent = new CompanionAgentSession({
      sessionId,
      systemPrompt,
      history,
      runtime: companionRuntime,
      tools,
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
      promptContext,
      bedtimePromptApplied: guard.bedtimeActive,
      dailyLimitPromptApplied: guard.dailyLimitReached,
      todayStatusConsumed: false,
      wrapupTurnsUsed: 0,
      locked: false,
      agent,
      voiceRuntime,
      ttsAbortController: null,
      asrStream: null,
      activeTurnId: 0,
      activeCanvas: null,
      canvasStartedCount: 0,
      lastUserUtterance: '',
      lastAssistantReply: '',
      idleTimer: null,
      ended: false,
    };

    this.resetIdleTimer(this.active);

    // The server-side greeting stays short: the "today status" line and the opening
    // question are left to the model's first turn, otherwise the child hears the same
    // status + question pair twice (once as the subtitle, once from the companion).
    const greeting = guard.bedtimeActive
      ? `夜深了，我是${character.name}。今天先早点休息补充能量，我们明天再接着聊。`
      : !relation.hasMet
        ? `你好，我是${character.name}，很高兴第一次见面。`
        : relation.childPreferredName
          ? `嗨，${relation.childPreferredName}，我是${character.name}。`
          : `嗨，又见面了，我是${character.name}。`;

    sendEvent({
      type: 'session.ready',
      sessionId,
      hasMet: relation.hasMet,
      expression: guard.bedtimeActive ? 'sleepy' : 'happy',
      greeting: options?.silent ? undefined : greeting,
      bedtimeActive: guard.bedtimeActive,
      dailyLimitReached: guard.dailyLimitReached,
      remainingSeconds: guard.remainingSeconds,
      locked: false,
      voiceMode: voiceRuntime.tts.mode === 'volcengine' ? 'volcengine' : 'browser_fallback',
    });

    if (options?.silent && this.pendingAudioChunks.length > 0 && this.active && !this.active.ended) {
      const queued = this.pendingAudioChunks.splice(0);
      for (const chunk of queued) {
        this.pushPcmToAsr(this.active, chunk);
      }
    }
  }

  private async ensureActiveSession(): Promise<boolean> {
    if (this.active && !this.active.ended) return true;
    if (!this.lastSessionTarget) return false;
    if (!this.autoResumePromise) {
      const target = this.lastSessionTarget;
      this.autoResumePromise = this.startSession(target.childId, target.characterId, {
        silent: true,
      })
        .then(() => Boolean(this.active && !this.active.ended))
        .catch((err) => {
          this.deps.logger.warn({ err }, 'Failed to auto-resume idle session');
          return false;
        })
        .finally(() => {
          this.autoResumePromise = null;
        });
    }
    return this.autoResumePromise;
  }

  private pushPcmToAsr(sess: ActiveSessionState, pcmBuf: Buffer): void {
    if (sess.locked || sess.ended) return;
    if (!sess.asrStream) {
      let openedStream: ASRStreamSession | null = null;
      openedStream = sess.voiceRuntime.asr.openStream({
        onPartial: (text) => {
          if (this.active !== sess || sess.ended || sess.asrStream !== openedStream) return;
          const cleaned = text.trim();
          if (cleaned) {
            this.deps.sendEvent({ type: 'asr.partial', text: cleaned });
          }
        },
      });
      sess.asrStream = openedStream;
    }
    sess.asrStream.pushPcm16(pcmBuf);
  }

  handleAudioChunk(base64Data: string): void {
    const pcmBuf = Buffer.from(base64Data, 'base64');
    if (pcmBuf.length === 0) return;

    if (!this.active || this.active.ended) {
      if (!this.lastSessionTarget) return;
      if (this.pendingAudioChunks.length < MAX_PENDING_AUDIO_CHUNKS) {
        this.pendingAudioChunks.push(pcmBuf);
      }
      void this.ensureActiveSession();
      return;
    }

    this.pushPcmToAsr(this.active, pcmBuf);
  }

  /** Read-only accessor for tests and diagnostics. */
  get debugSystemPrompt(): string {
    return this.active?.agent.currentSystemPrompt ?? '';
  }

  async handleAudioCommit(fallbackText?: string): Promise<void> {
    const ready = await this.ensureActiveSession();
    if (!ready || !this.active || this.active.ended) return;
    const sess = this.active;
    const asrCommitStart = Date.now();
    const stream = sess.asrStream;
    sess.asrStream = null;

    let transcript = '';
    if (sess.voiceRuntime.asr.mode === 'volcengine' && stream) {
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
    const ready = await this.ensureActiveSession();
    if (!ready || !this.active || this.active.ended) {
      this.deps.sendEvent({
        type: 'error',
        code: 'NO_ACTIVE_SESSION',
        message: '请先选择一位伙伴开始对话',
      });
      return;
    }
    await this.runUserTurn(this.active, text);
  }

  /**
   * Immediately aborts any in-flight LLM/TTS turn without changing client UI to 'listening'.
   * Used on the WS fast-path when a new text.input arrives so it never queues behind a stuck turn.
   */
  interruptActiveTurn(): void {
    if (!this.active || this.active.ended) return;
    if (!this.active.ttsAbortController && !this.active.agent.isStreaming) return;
    this.active.activeTurnId++;
    this.active.ttsAbortController?.abort();
    this.active.ttsAbortController = null;
    this.active.asrStream?.abort();
    this.active.asrStream = null;
    this.active.agent.abort();
  }

  handleBargeIn(): void {
    if (!this.active || this.active.ended) return;
    emitDebugEvent({
      type: 'voice.barge_in',
      sessionId: this.active.sessionId,
      timestamp: Date.now(),
    });
    this.active.activeTurnId++;
    this.active.ttsAbortController?.abort();
    this.active.ttsAbortController = null;
    this.active.asrStream?.abort();
    this.active.asrStream = null;
    this.active.agent.abort();
    this.deps.sendEvent({ type: 'assistant.tool_status', status: 'done', message: '' });
    this.deps.sendEvent({ type: 'assistant.state', state: 'idle' });
    this.deps.sendEvent({ type: 'assistant.expression', expression: 'listening' });
  }

  async handleRequestDraw(explicitTopic?: string): Promise<void> {
    const ready = await this.ensureActiveSession();
    if (!ready || !this.active || this.active.ended || this.active.locked) return;
    const topic = explicitTopic?.trim() || this.active.lastUserUtterance || '刚才聊到的话题';

    this.triggerAsyncCanvas({
      title: topic.slice(0, 14),
      intent: explicitTopic?.trim() ? `孩子想看：${explicitTopic.trim()}` : undefined,
    });
  }

  handleSaveCard(diagramId: string): void {
    if (!this.active || this.active.ended) return;
    const canvas = this.active.activeCanvas;
    if (!canvas || canvas.diagramId !== diagramId || !canvas.htmlContent) {
      this.deps.sendEvent({
        type: 'error',
        code: 'CANVAS_NOT_READY',
        message: '画布还在绘制中，稍等一秒再收藏哦',
      });
      return;
    }

    const cardId = `card_${crypto.randomUUID()}`;
    this.deps.db
      .insert(explorationCardsTable)
      .values({
        id: cardId,
        childId: this.active.childId,
        characterId: this.active.characterId,
        sessionId: this.active.sessionId,
        title: canvas.title,
        summary: '',
        quizQuestion: '',
        htmlContent: canvas.htmlContent,
        createdAt: new Date().toISOString(),
      })
      .run();

    this.deps.sendEvent({
      type: 'card.saved',
      diagramId: canvas.diagramId,
      cardId,
      title: canvas.title,
    });
  }

  handleDismissCanvas(): void {
    if (!this.active || this.active.ended) return;
    this.active.activeCanvas = null;
  }

  /** Collects the most recent conversation turns (oldest → newest) for the canvas model. */
  private collectCanvasConversation(sess: ActiveSessionState): CanvasConversationTurn[] {
    const rows = this.deps.db
      .select({ role: messagesTable.role, content: messagesTable.content })
      .from(messagesTable)
      .where(eq(messagesTable.sessionId, sess.sessionId))
      .orderBy(desc(messagesTable.createdAt))
      .limit(CANVAS_CONTEXT_TURNS)
      .all();

    return rows
      .reverse()
      .filter((r): r is CanvasConversationTurn => r.role === 'user' || r.role === 'assistant')
      .map((r) => ({
        role: r.role,
        content: r.content.replace(/^\[expr:[a-z]+\]\s*/, '').slice(0, CANVAS_CONTEXT_CHAR_LIMIT),
      }))
      .filter((r) => r.content.trim().length > 0);
  }

  private triggerAsyncCanvas(params: { title: string; intent?: string }): void {
    const sess = this.active;
    if (!sess || sess.ended || !this.capabilities.has('svg_canvas')) return;
    sess.canvasStartedCount += 1;

    const diagramId = `diag_${crypto.randomUUID()}`;
    const draft: ActiveCanvasDraft = {
      diagramId,
      title: params.title,
      htmlContent: null,
    };
    sess.activeCanvas = draft;

    this.deps.sendEvent({
      type: 'canvas.loading',
      diagramId,
      title: params.title,
    });

    // Generate the HTML/CSS/JS canvas asynchronously with live streaming previews
    const canvasRuntime = this.deps.modelResolver
      ? this.deps.modelResolver.resolve('visual_canvas')
      : this.deps.runtime!;
    void generateInteractiveCanvas(
      canvasRuntime,
      {
        title: params.title,
        intent: params.intent,
        conversation: this.collectCanvasConversation(sess),
      },
      {
        onProgress: (progress) => {
          if (sess.ended || sess.activeCanvas?.diagramId !== diagramId) return;
          this.deps.sendEvent({
            type: 'canvas.progress',
            diagramId,
            phase: progress.phase,
            outputTokens: progress.outputTokens,
          });
        },
        onPartialHtml: (partialHtml) => {
          if (sess.ended || sess.activeCanvas?.diagramId !== diagramId) return;
          this.deps.sendEvent({
            type: 'canvas.partial',
            diagramId,
            htmlContent: partialHtml,
          });
        },
      },
    )
      .then((result) => {
        if (sess.ended || sess.activeCanvas?.diagramId !== diagramId) return;
        draft.htmlContent = result.htmlContent;
        this.deps.sendEvent({
          type: 'canvas.ready',
          diagramId,
          title: params.title,
          htmlContent: result.htmlContent,
          outputTokens: result.outputTokens,
          tokensExact: result.tokensExact,
        });
      })
      .catch((err) => {
        this.deps.logger.warn({ err, diagramId }, 'Async HTML/SVG canvas generation failed');
        if (sess.ended || sess.activeCanvas?.diagramId !== diagramId) return;
        this.deps.sendEvent({
          type: 'canvas.error',
          diagramId,
          message: '画笔稍微卡了一下，点“画给我看”可以再试一次哦',
        });
      });
  }

  async finalize(reason: 'idle' | 'explicit' = 'explicit'): Promise<void> {
    if (reason === 'explicit') {
      this.lastSessionTarget = null;
      this.pendingAudioChunks = [];
    }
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

    const endMs = reason === 'idle' ? sess.lastActivityMs : Date.now();
    const durationSec = Math.max(1, Math.round((endMs - sess.startedAtMs) / 1000));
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

    const postSessionRuntime = this.deps.modelResolver
      ? this.deps.modelResolver.resolve('post_session')
      : this.deps.runtime!;
    void processCompletedSession(this.deps.db, postSessionRuntime, sess.sessionId).catch((err) => {
      this.deps.logger.error({ err, sessionId: sess.sessionId }, 'Post-session pipeline failed');
    });
  }

  private resetIdleTimer(sess: ActiveSessionState): void {
    if (sess.idleTimer) clearTimeout(sess.idleTimer);
    sess.lastActivityMs = Date.now();
    // Auto-archive session after 2 minutes of inactivity (preserving target for seamless auto-resume)
    sess.idleTimer = setTimeout(() => {
      void this.finalize('idle');
    }, 120_000);
  }

  private async runUserTurn(
    sess: ActiveSessionState,
    userText: string,
    asrMs = 0,
  ): Promise<void> {
    const cleaned = userText.trim();
    if (!cleaned || sess.ended) return;
    sess.lastUserUtterance = cleaned;

    const turnTraceId = `turn_${crypto.randomUUID()}`;
    return runWithDebugScope(
      {
        turnTraceId,
        sessionId: sess.sessionId,
        characterName: sess.characterName,
        slotHint: 'companion',
      },
      async () => {
        emitDebugEvent({
          type: 'turn.start',
          traceId: turnTraceId,
          sessionId: sess.sessionId,
          characterName: sess.characterName,
          userInputPreview: cleaned,
          asrMs: asrMs > 0 ? asrMs : undefined,
          asrMode: asrMs > 0 ? sess.voiceRuntime.asr.mode : undefined,
          asrText: asrMs > 0 ? cleaned : undefined,
          startedAt: Date.now(),
        });
        await this.executeUserTurn(sess, cleaned, asrMs, turnTraceId);
      },
    );
  }

  private async executeUserTurn(
    sess: ActiveSessionState,
    cleaned: string,
    asrMs: number,
    turnTraceId: string,
  ): Promise<void> {
    const { db, sendEvent, logger } = this.deps;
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

    // Re-check guardrails with live session elapsed seconds included
    const liveElapsedSec = Math.max(0, Math.floor((Date.now() - sess.startedAtMs) / 1000));
    const guard = getGuardrailStatus(db, sess.childId, new Date(), liveElapsedSec);
    const elapsedMin = liveElapsedSec / 60;

    if (!guard.bedtimeActive && !guard.dailyLimitReached) {
      // Parent may have granted a temporary extension — clear lock & restore normal prompt
      if (
        sess.locked ||
        sess.wrapupTurnsUsed > 0 ||
        sess.bedtimePromptApplied ||
        sess.dailyLimitPromptApplied
      ) {
        sess.locked = false;
        sess.wrapupTurnsUsed = 0;
        sess.bedtimePromptApplied = false;
        sess.dailyLimitPromptApplied = false;
        sess.agent.updateSystemPrompt(
          buildCompanionSystemPrompt({
            ...sess.promptContext,
            bedtimeWrapup: false,
            dailyLimitWrapup: false,
          }),
        );
      }
    } else {
      // Enforce hard lock after MAX_WRAPUP_TURNS gentle goodbye turns
      if (sess.locked || sess.wrapupTurnsUsed >= MAX_WRAPUP_TURNS) {
        sess.locked = true;
        sendEvent({
          type: 'guardrail.notice',
          kind: guard.bedtimeActive ? 'bedtime_locked' : 'daily_limit_locked',
          message: guard.bedtimeActive
            ? '伙伴已经进入夜间休眠啦，请爸爸妈妈输入 PIN 码临时续时，或者明天再聊哦！'
            : '今天的护眼时长已经用完啦，请爸爸妈妈输入 PIN 码临时续时，或者明天再继续哦！',
        });
        sendEvent({ type: 'assistant.expression', expression: 'sleepy' });
        sendEvent({ type: 'assistant.state', state: 'idle' });
        emitDebugEvent({
          type: 'turn.end',
          traceId: turnTraceId,
          aborted: true,
          cleanOutputText: '',
          detectedExpression: 'sleepy',
          endedAt: Date.now(),
        });
        return;
      }

      // Dynamically switch LLM system prompt if bedtime/limit crossed mid-session
      if (
        guard.bedtimeActive !== sess.bedtimePromptApplied ||
        guard.dailyLimitReached !== sess.dailyLimitPromptApplied
      ) {
        sess.bedtimePromptApplied = guard.bedtimeActive;
        sess.dailyLimitPromptApplied = guard.dailyLimitReached;
        sess.agent.updateSystemPrompt(
          buildCompanionSystemPrompt({
            ...sess.promptContext,
            bedtimeWrapup: guard.bedtimeActive,
            dailyLimitWrapup: guard.dailyLimitReached,
          }),
        );
      }
      sess.wrapupTurnsUsed += 1;
    }

    // The child explicitly asked for a drawing: force a real open_canvas call for this turn
    // (the model otherwise sometimes just narrates "画好啦" without ever calling the tool).
    const explicitDrawRequested =
      this.capabilities.has('svg_canvas') && isExplicitDrawRequest(cleaned);
    const canvasCountBeforeTurn = sess.canvasStartedCount;
    const buildTurnPrompt = (forceCanvasDraw: boolean) =>
      buildCompanionSystemPrompt({
        ...sess.promptContext,
        bedtimeWrapup: guard.bedtimeActive,
        dailyLimitWrapup: guard.dailyLimitReached,
        forceCanvasDraw,
      });
    if (explicitDrawRequested) {
      sess.agent.updateSystemPrompt(buildTurnPrompt(true));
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

    // Open a single persistent Seed-TTS 3.0 bidirectional WS stream for the entire turn.
    // Read the admin-configured audio format from the in-memory model config cache so
    // toggling MP3/PCM in the parent console takes effect on the very next turn with zero
    // extra DB latency. When MP3 is configured but the client doesn't support streaming MP3,
    // automatically fall back to raw 24kHz PCM.
    const configuredFormat = this.deps.modelResolver?.getConfiguredTtsAudioFormat() ?? 'mp3';
    const ttsFormat =
      configuredFormat === 'mp3' && this.capabilities.has('audio_mp3') ? 'mp3' : 'pcm';
    const ttsStream =
      sess.voiceRuntime.tts.mode === 'volcengine'
        ? sess.voiceRuntime.tts.openStream(
            {
              voiceId: sess.voiceId,
              format: ttsFormat,
              speedRatio: guard.bedtimeActive
                ? Math.max(0.7, sess.voiceRuntime.defaultSpeedRatio * 0.92)
                : sess.voiceRuntime.defaultSpeedRatio,
              volumeRatio: guard.bedtimeActive
                ? Math.max(0.5, sess.voiceRuntime.defaultVolumeRatio * 0.85)
                : sess.voiceRuntime.defaultVolumeRatio,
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
    let result: StreamTurnResult;
    try {
      result = await sess.agent.runTurn(cleaned, {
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
            // Stream clauses directly without mid-turn `flush`: Seed-TTS 3.0 starts
            // synthesizing on punctuation boundaries automatically, whereas sending
            // `flush` mid-stream followed by more text + `close` can stall/drop
            // subsequent clauses on the TTS server.
            ttsStream?.pushText(s, false);
          }
        },
      });
    } finally {
      if (explicitDrawRequested) {
        sess.agent.updateSystemPrompt(buildTurnPrompt(false));
      }
    }

    // Safety net: the child asked for a drawing but the turn ended without opening a canvas.
    // Never leave them staring at "画好啦" with nothing on screen — start it server-side.
    if (
      explicitDrawRequested &&
      isCurrentTurn() &&
      sess.canvasStartedCount === canvasCountBeforeTurn
    ) {
      logger.warn(
        { sessionId: sess.sessionId, utterance: cleaned },
        'Explicit draw request without open_canvas call; starting canvas server-side',
      );
      this.triggerAsyncCanvas({
        title: deriveCanvasTitle(cleaned),
        intent: `孩子想看：${cleaned}`,
      });
    }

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
      sess.lastAssistantReply = result.fullText;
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

      // The "today status" is first-reply-only material. Once the companion has actually
      // produced a reply in this session, drop it from the system prompt so later turns
      // cannot repeat it (bedtime/limit prompt rebuilds also read from promptContext).
      if (!sess.todayStatusConsumed && sess.promptContext.todayStatus) {
        sess.todayStatusConsumed = true;
        sess.promptContext = { ...sess.promptContext, todayStatus: null };
        if (!sess.ended) {
          sess.agent.updateSystemPrompt(
            buildCompanionSystemPrompt({
              ...sess.promptContext,
              bedtimeWrapup: guard.bedtimeActive,
              dailyLimitWrapup: guard.dailyLimitReached,
            }),
          );
        }
      }
    }

    if (!isCurrentTurn()) {
      emitDebugEvent({
        type: 'turn.end',
        traceId: turnTraceId,
        aborted: true,
        cleanOutputText: result.fullText,
        detectedExpression: result.expression,
        endedAt: Date.now(),
      });
      return;
    }

    emitDebugEvent({
      type: 'turn.end',
      traceId: turnTraceId,
      aborted: result.aborted,
      cleanOutputText: result.fullText,
      detectedExpression: result.expression,
      endedAt: Date.now(),
    });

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

    if ((guard.bedtimeActive || guard.dailyLimitReached) && sess.wrapupTurnsUsed >= MAX_WRAPUP_TURNS) {
      sess.locked = true;
      sendEvent({
        type: 'guardrail.notice',
        kind: guard.bedtimeActive ? 'bedtime_locked' : 'daily_limit_locked',
        message: guard.bedtimeActive
          ? '伙伴已经进入夜间休眠啦，请爸爸妈妈输入 PIN 码临时续时，或者明天再聊哦！'
          : '今天的护眼时长已经用完啦，请爸爸妈妈输入 PIN 码临时续时，或者明天再继续哦！',
      });
    }
  }
}

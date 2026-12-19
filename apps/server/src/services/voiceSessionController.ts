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
import { openingHint } from './companionInvitations.js';
import { asrHints, rememberAsrTurn } from './asrHints.js';
import { selectOpening, markShown, feedback } from './openings/selection.js';
import type {Offer} from './openings/catalog.js';
import {storyContext} from './openings/threads.js';
import { and, eq } from 'drizzle-orm';
import { waitForTurn } from '../agent/turnLifecycle.js';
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
  restWindow, MAX_WRAPUP_TURNS,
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
import { checkpointSession } from './sessionLifecycle.js';
import { invitationFact } from './invitationCanvas.js';
import { CanvasCoordinator } from './canvasCoordinator.js';
import { checkSafety, resumeSafety, routeSafety } from './safetyRouting.js';
import { saveChildMessage } from './safetyService.js';
import { hiddenCharacterIds } from './accessPolicy.js';
import type { ConversationState } from './conversationStyle.js';
import { planCompanionTurn, type CompanionContext } from './companionTurn.js';
import { SentenceChunker } from './sentenceChunker.js';
import { deriveCanvasTitle } from './visualGenerator.js';
import { getActiveWhispersForCharacter } from './whisperService.js';
import { emitDebugEvent, runWithDebugScope } from '../debug/telemetryBus.js';
import { TtsNoAudioError, type ASRProvider, type ASRStreamSession, type TTSProvider } from '../voice/interfaces.js';

const MAX_PENDING_AUDIO_CHUNKS = 50;

interface SessionOpening {
  invitationId?: string;
  exposureId?: string;
  previewToken?: string;
  confirmOpening?: boolean;
  reconnect?: boolean;
  explore?: boolean;
  cardId?: string;
}

interface ActiveSessionState {
  invitation?: Offer;
  exposureId?: string;
  skips: number;
  sessionId: string;
  childId: string;
  characterId: string;
  characterName: string;
  voiceId: string;
  startedAtMs: number;
  lastActivityMs: number;
  singleSessionReminderMin: number;
  remindedSingleSession: boolean;
  promptContext: CompanionContext;
  conversation: ConversationState;
  agent: CompanionAgentSession;
  companionRuntime: BuddyModelRuntime;
  safetyPending: boolean;
  // Restored protection has no conversation history. Never invent what the child said.
  safetyResumed: boolean;
  voiceRuntime: {
    asr: ASRProvider;
    tts: TTSProvider;
    defaultSpeedRatio: number;
    defaultVolumeRatio: number;
  };
  turnAbortController: AbortController | null;
  asrStream: ASRStreamSession | null;
  asrContext: string[];
  activeTurnId: number;
  canvas: CanvasCoordinator;
  finishingAsr: ASRStreamSession | null;
  lastUserUtterance: string;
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
  authorize?: (childId: string, characterId: string) => boolean;
  wakeReviews?: () => void;
  owner?: string;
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
  private lastSessionTarget: (SessionOpening & { childId: string; characterId: string }) | null = null;
  private autoResumePromise: Promise<boolean> | null = null;
  private pendingAudioChunks: Buffer[] = [];

  constructor(private readonly deps: VoiceSessionControllerDeps) {}

  checkpointUsage(): void {
    if (this.active && !this.active.ended) checkpointSession(this.deps.db, this.active, Date.now());
  }

  validateSession(): boolean {
    const sess = this.active;
    if (!sess) return true;
    const row = this.deps.db
      .select({ status: sessionsTable.status })
      .from(sessionsTable)
      .where(eq(sessionsTable.id, sess.sessionId))
      .get();
    return row?.status === 'active' && (this.deps.authorize?.(sess.childId, sess.characterId) ?? true);
  }

  setClientHello(clientType: 'web' | 'esp32', capabilities: ClientCapability[]): void {
    this.clientType = clientType;
    this.capabilities = new Set(capabilities);
  }

  async startSession(
    childId: string,
    characterId: string,
    options?: SessionOpening & { silent?: boolean },
  ): Promise<void> {
    if (!options?.silent) {
      this.pendingAudioChunks = [];
      await this.finalize('explicit');
    } else if (this.active && !this.active.ended) {
      await this.finalize('idle');
    }
    if (this.deps.authorize && !this.deps.authorize(childId, characterId)) return;

    const { db, sendEvent } = this.deps;
    const child = db.select().from(childrenTable).where(eq(childrenTable.id, childId)).get();
    const character = db.select().from(charactersTable).where(eq(charactersTable.id, characterId)).get();

    if (
      !child ||
      !character?.isActive ||
      hiddenCharacterIds(child.hiddenCharacterIdsJson).includes(characterId)
    ) {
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
    // A quick reconnect can beat asynchronous review of the first conversation.
    const rawHistory = getRecentIsolatedHistory(db, child.id, character.id, 60);
    const hasMet = relation.hasMet || rawHistory.length > 0;
    const guard = restWindow(db, child.id);
    const activeWhispers = getActiveWhispersForCharacter(db, child.id, character.id);
    const canRenderCanvas = this.capabilities.has('svg_canvas');

    const safetyPending = resumeSafety(db, child.id, character.id);
    const canExplore = !safetyPending && !guard.bedtimeActive && !guard.dailyLimitReached && !guard.locked;
    const card =
      options?.cardId && canRenderCanvas && canExplore
        ? db
            .select()
            .from(explorationCardsTable)
            .where(
              and(
                eq(explorationCardsTable.childId, childId),
                eq(explorationCardsTable.characterId, characterId),
                eq(explorationCardsTable.id, options.cardId),
              ),
            )
            .get()
        : undefined;
    const resuming = options?.silent || options?.reconnect;
    const sessionId = `sess_${crypto.randomUUID()}`;
    // Every new session rotates to a different "today status" line (when the character
    // has a pool), so the companion stops opening with the identical sentence each visit.
    const rotatedStatus = resuming
      ? null
      : rotateTodayStatusForSession(db, child.id, character.id, greetingHintPool, sessionId);
    const todayStatus = rotatedStatus ?? relation.todayStatus;
    const sessionStartedAt = new Date();
    const nowIso = sessionStartedAt.toISOString();
    const familyTimeZone = getFamilyTimeZone(db);
    const lastInteractionIso = hasMet ? getLastIsolatedInteractionIso(db, child.id, character.id) : null;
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

    const selected =
      canExplore && options?.explore && !options.cardId
        ? selectOpening(
            db,
            {
              owner: this.deps.owner ?? 'internal',
              child: childId,
              partner: character,
              memory,
              hasMet,
              status: relation.todayStatus,
            },
            {
              resume: resuming,
              requestedId: options.invitationId,
              previewToken: options.previewToken,
              exposureId: options.exposureId,
            },
            sessionId,
          )
        : undefined;
    const invitation = selected?.item;
    this.lastSessionTarget = {
      childId,
      characterId,
      explore: options?.explore,
      cardId: options?.cardId,
      invitationId: invitation?.id,
      exposureId: selected?.exposureId,
      confirmOpening: options?.confirmOpening,
    };
    const openingTopic = card
      ? `我们接着聊《${card.title.slice(0, 60)}》吧！你还想知道什么？`
      : invitation?.opening;

    const promptContext: CompanionContext = {
      characterName: character.name,
      lore,
      peerRelations,
      hasMet,
      relationshipStage: relation.relationshipStage as RelationshipStage,
      childPreferredName: relation.childPreferredName,
      memory,
      todayStatus: card ? null : todayStatus,
      openingTopic,
      openingReply: invitation?.reply,
      openingFact: invitation && (invitationFact(invitation.scene) ?? openingHint(invitation)),
      activeWhispers,
      enableCanvasTool: canRenderCanvas,
      enableExternalTools: mcpTools.length > 0,
      environment,
    };

    const { systemPrompt } = planCompanionTurn(promptContext, { ...guard, urgent: safetyPending });

    const totalToolCount = (canRenderCanvas ? 1 : 0) + mcpTools.length;

    // Strictly isolated history for this (childId, characterId) pair only.
    // Bootstrap from recent sessions within 50% of the model's automatic history token budget.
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
    for (let i = rawHistory.length - 2; i >= 0; i -= 2) {
      const user = rawHistory[i]!;
      const assistant = rawHistory[i + 1]!;
      const cost = 12 + estimateTextTokens(user.content) + estimateTextTokens(assistant.content);
      if (bootstrapTokens + cost > bootstrapBudget) break;
      bootstrapTokens += cost;
      history.unshift(user, assistant);
    }

    const canvasSession = { childId, characterId, sessionId, ended: false };
    const canvas = new CanvasCoordinator(this.deps, canvasSession, canRenderCanvas);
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
            execute: async (_toolCallId, rawParams, signal) => {
              if (signal?.aborted) throw new Error('本轮已结束');
              const params = rawParams as { title: string; intent?: string };
              const started = canvas.start({
                title: params.title,
                intent: params.intent,
              });
              return {
                content: [
                  {
                    type: 'text',
                    text: !started
                      ? '当前不能绘制，请不要承诺已画好。'
                      : '画布已开始后台绘制，请立刻继续用自然的口语接着聊，不要念出工具名或代码。',
                  },
                ],
                details: { started, title: params.title },
              };
            },
          },
        ]
      : [];

    const tools: AgentTool<any>[] = [...canvasTools, ...mcpTools];

    const agent = new CompanionAgentSession({
      sessionId,
      systemPrompt,
      history: safetyPending || invitation?.threadId ? [] : history,
      runtime: companionRuntime,
      tools,
    });

    this.active = {
      invitation,
      exposureId: selected?.exposureId,
      skips: selected?.skips ?? 0,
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
      conversation: {
        listeningOnly: false,
        lastReplyAskedQuestion: /[?？]/u.test(history.at(-1)?.content ?? ''),
      },
      companionRuntime,
      safetyPending,
      safetyResumed: safetyPending,
      agent,
      voiceRuntime,
      turnAbortController: null,
      asrStream: null,
      asrContext: [],
      activeTurnId: 0,
      canvas,
      finishingAsr: null,
      lastUserUtterance: '',
      idleTimer: null,
      ended: false,
    };

    this.resetIdleTimer(this.active);

    // Keep the generic greeting for older clients and rest periods.
    const greeting = guard.bedtimeActive
      ? `夜深了，我是${character.name}。今天先早点休息补充能量，我们明天再接着聊。`
      : !hasMet
        ? `你好，我是${character.name}，很高兴第一次见面。`
        : relation.childPreferredName
          ? `嗨，${relation.childPreferredName}，我是${character.name}。`
          : `嗨，又见面了，我是${character.name}。`;

    sendEvent({
      type: 'session.ready',
      sessionId,
      hasMet,
      expression: guard.bedtimeActive ? 'sleepy' : 'happy',
      greeting: resuming ? undefined : (openingTopic ?? greeting),
      invitationId: invitation?.id,
      suggestedReply: invitation?.reply,
      exposureId: selected?.exposureId,
      bedtimeActive: guard.bedtimeActive,
      dailyLimitReached: guard.dailyLimitReached,
      remainingSeconds: guard.remainingSeconds,
      locked: guard.locked,
      voiceMode: voiceRuntime.tts.mode === 'volcengine' ? 'volcengine' : 'browser_fallback',
    });

    if (!options?.confirmOpening && selected?.exposureId) this.confirmOpening(selected.exposureId);
    sendEvent({ type: 'safety.status', pending: safetyPending });

    if (!options?.silent && card) {
      sendEvent({
        type: 'canvas.ready',
        diagramId: card.id,
        savedCardId: card.id,
        title: card.title,
        htmlContent: card.htmlContent,
        outputTokens: 0,
        tokensExact: false,
      });
    } else if (!options?.silent && options?.cardId && canExplore && !card) {
      sendEvent({ type: 'error', code: 'CARD_NOT_FOUND', message: '找不到这张作品了，回探索册看看吧。' });
    }

    if (options?.silent && this.pendingAudioChunks.length > 0 && this.active && !this.active.ended) {
      const queued = this.pendingAudioChunks.splice(0);
      for (const chunk of queued) {
        this.pushPcmToAsr(this.active, chunk);
      }
    }
  }

  private async ensureActiveSession(): Promise<boolean> {
    if (this.active && !this.active.ended) {
      const { childId, characterId } = this.active;
      return this.deps.authorize?.(childId, characterId) ?? true;
    }
    if (!this.lastSessionTarget) return false;
    if (!this.autoResumePromise) {
      const target = this.lastSessionTarget;
      this.autoResumePromise = this.startSession(target.childId, target.characterId, {
        explore: target.explore,
        invitationId: target.invitationId,
        exposureId: target.exposureId,
        confirmOpening: target.confirmOpening,
        cardId: target.cardId,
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
    if (sess.ended) return;
    if (!sess.asrStream) {
      if (this.deps.authorize && !this.deps.authorize(sess.childId, sess.characterId)) return;
      if (restWindow(this.deps.db, sess.childId).locked) return;
      this.resetIdleTimer(sess);
      let openedStream: ASRStreamSession | null = null;
      openedStream = sess.voiceRuntime.asr.openStream({
        ...(!sess.safetyPending && asrHints(
          sess.characterName,
          sess.asrContext,
          sess.promptContext.openingTopic,
          sess.invitation?.title,
        )),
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
      if (!this.lastSessionTarget || !pcmBuf.some((byte) => byte !== 0)) return;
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
    const sess = this.active;
    if (!sess) return '';
    return (
      sess.agent.currentSystemPrompt ??
      planCompanionTurn(sess.promptContext, {
        ...restWindow(this.deps.db, sess.childId),
        urgent: sess.safetyPending,
      }).systemPrompt
    );
  }

  async handleAudioCommit(fallbackText?: string): Promise<void> {
    const original = this.active;
    const previousTurn = original?.activeTurnId;
    const ready = await this.ensureActiveSession();
    if (!ready || !this.active || this.active.ended) return;
    const sess = this.active;
    if (original && (original !== sess || previousTurn !== sess.activeTurnId)) return;
    const asrCommitStart = Date.now();
    const stream = sess.asrStream;
    sess.asrStream = null;

    const turn = ++sess.activeTurnId;
    sess.turnAbortController?.abort();
    const recognition = new AbortController();
    sess.turnAbortController = recognition;
    sess.finishingAsr = stream;
    let transcript = '';
    try {
      if (sess.voiceRuntime.asr.mode === 'volcengine' && stream) {
        transcript = (await waitForTurn(stream.finish(), recognition.signal)) ?? '';
      } else if (fallbackText) {
        stream?.abort();
        transcript = fallbackText;
      } else if (stream) {
        transcript = (await waitForTurn(stream.finish(), recognition.signal)) ?? '';
      }
    } catch (error) {
      if (this.active !== sess || sess.ended || turn !== sess.activeTurnId) return;
      throw error;
    } finally {
      if (sess.finishingAsr === stream) sess.finishingAsr = null;
      if (sess.turnAbortController === recognition) sess.turnAbortController = null;
    }
    if (this.active !== sess || sess.ended || turn !== sess.activeTurnId) return;
    const asrMs = Date.now() - asrCommitStart;

    if (transcript.trim()) {
      this.deps.sendEvent({ type: 'asr.final', text: transcript.trim() });
      await this.runUserTurn(sess, transcript.trim(), asrMs);
    } else {
      this.deps.sendEvent({ type: 'assistant.state', state: 'idle' });
      if (stream || sess.voiceRuntime.asr.mode === 'mock') {
        this.deps.sendEvent({ type: 'asr.empty' });
      }
    }
  }

  confirmOpening(id: string) {
    const sess = this.active;
    if (sess?.invitation && sess.exposureId === id && !sess.ended && this.validateSession())
      markShown(this.deps.db, id, sess.invitation);
  }

  async skipOpening(id: string) {
    const { db, sendEvent } = this.deps;
    const reject = () =>
      sendEvent({ type: 'error', code: 'OPENING_CHANGED', message: '话题已更新，请重新进入伙伴页面。' });
    if (!(await this.ensureActiveSession())) return reject();
    const sess = this.active;
    if (
      !sess ||
      sess.exposureId !== id ||
      !sess.invitation ||
      sess.lastUserUtterance ||
      sess.turnAbortController ||
      !this.validateSession() ||
      sess.safetyPending ||
      resumeSafety(db, sess.childId, sess.characterId)
    )
      return reject();
    const guard = restWindow(db, sess.childId);
    if (guard.locked || guard.dailyLimitReached || guard.bedtimeActive) return reject();
    const partner = db.select().from(charactersTable).where(eq(charactersTable.id, sess.characterId)).get();
    if (!partner?.isActive) return reject();
    this.confirmOpening(id);
    feedback(db, id, 'skipped');
    const next = selectOpening(
      db,
      {
        child: sess.childId,
        owner: this.deps.owner ?? 'internal',
        partner,
        hasMet: sess.promptContext.hasMet,
        memory: sess.promptContext.memory,
        status: sess.promptContext.todayStatus,
      },
      { skips: ++sess.skips },
      sess.sessionId,
    );
    if (!next?.exposureId) return reject();
    sess.exposureId = next.exposureId;
    sess.invitation = next.item;
    sess.promptContext.openingTopic = next.item.opening;
    sess.promptContext.openingReply = next.item.reply;
    sess.promptContext.openingFact = invitationFact(next.item.scene) ?? openingHint(next.item);
    if (this.lastSessionTarget)
      Object.assign(this.lastSessionTarget, { invitationId: next.item.id, exposureId: next.exposureId });
    this.resetIdleTimer(sess);
    sendEvent({
      type: 'opening.changed',
      exposureId: next.exposureId,
      invitationId: next.item.id,
      greeting: next.item.opening,
      suggestedReply: next.item.reply,
    });
  }

  async handleTextInput(text: string, suggested = false): Promise<void> {
    const ready = await this.ensureActiveSession();
    if (!ready || !this.active || this.active.ended) {
      this.deps.sendEvent({
        type: 'error',
        code: 'NO_ACTIVE_SESSION',
        message: '请先选择一位伙伴开始对话',
      });
      return;
    }
    await this.runUserTurn(this.active, text, undefined, suggested);
  }

  /**
   * Immediately aborts any in-flight LLM/TTS turn without changing client UI to 'listening'.
   * Used on the WS fast-path when a new text.input arrives so it never queues behind a stuck turn.
   */
  interruptActiveTurn(): void {
    if (!this.active || this.active.ended) return;

    this.active.activeTurnId++;
    this.active.finishingAsr?.abort();
    this.active.finishingAsr = null;
    this.active.turnAbortController?.abort();
    this.active.turnAbortController = null;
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
    this.interruptActiveTurn();
    this.deps.sendEvent({ type: 'assistant.tool_status', status: 'done', message: '' });
    this.deps.sendEvent({ type: 'assistant.state', state: 'idle' });
    this.deps.sendEvent({ type: 'assistant.expression', expression: 'listening' });
  }

  async handleRequestDraw(explicitTopic?: string): Promise<void> {
    const ready = await this.ensureActiveSession();
    if (!ready || !this.active || this.active.ended) return;
    if (this.active.safetyPending || resumeSafety(this.deps.db, this.active.childId, this.active.characterId))
      return;
    if (explicitTopic) {
      const route = routeSafety(explicitTopic, false);
      if (route === 'check' || route.signal) return this.runUserTurn(this.active, explicitTopic);
    }
    const { invitation, lastUserUtterance } = this.active;
    const starter =
      !explicitTopic && invitation && (!lastUserUtterance || lastUserUtterance === invitation.reply)
        ? invitation
        : undefined;
    // Only an authored world name may become a canvas request from a generated invitation.
    const generated = starter?.id.startsWith('gen-');
    const topic = explicitTopic?.trim() || starter?.title || lastUserUtterance || '刚才聊到的话题';

    this.active.canvas.start({
      title: topic.slice(0, 14),
      scene: starter?.scene,
      intent: explicitTopic?.trim()
        ? `孩子想看：${explicitTopic.trim()}`
        : generated
          ? starter?.title
          : starter?.opening,
    });
  }

  handleSaveCard(diagramId: string): void {
    this.active?.canvas.save(diagramId);
  }

  handleDismissCanvas(): void {
    this.active?.canvas.dismiss();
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
    sess.turnAbortController?.abort();
    sess.canvas.close();
    sess.finishingAsr?.abort();
    sess.asrStream?.abort();
    sess.asrStream = null;
    sess.agent.abort();

    const endMs = reason === 'idle' ? sess.lastActivityMs : Date.now();
    if (checkpointSession(this.deps.db, sess, endMs, true)) this.deps.wakeReviews?.();
  }

  private resetIdleTimer(sess: ActiveSessionState): void {
    if (sess.idleTimer) clearTimeout(sess.idleTimer);
    sess.lastActivityMs = Date.now();
    // Auto-archive session after 2 minutes of inactivity (preserving target for seamless auto-resume)
    sess.idleTimer = setTimeout(() => {
      if (this.active === sess)
        void this.finalize('idle').catch(() =>
          this.deps.logger.error({ sessionId: sess.sessionId }, '会话归档未完成'),
        );
    }, 120_000);
  }

  private async runUserTurn(
    sess: ActiveSessionState,
    userText: string,
    asrMs?: number,
    suggested = false,
  ): Promise<void> {
    const cleaned = userText.trim();
    if (!cleaned || sess.ended) return;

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
          asrMs,
          asrMode: asrMs !== undefined ? sess.voiceRuntime.asr.mode : undefined,
          asrText: asrMs !== undefined ? cleaned : undefined,
          startedAt: Date.now(),
        });
        await this.executeUserTurn(sess, cleaned, asrMs, turnTraceId, suggested);
      },
    );
  }

  private async executeUserTurn(
    sess: ActiveSessionState,
    cleaned: string,
    asrMs: number | undefined,
    turnTraceId: string,
    suggested: boolean,
  ): Promise<void> {
    const { db, sendEvent, logger } = this.deps;
    const turnStartMs = Date.now();
    let llmFirstTokenMs: number | null = null;
    let ttsFirstAudioMs: number | null = null;

    this.resetIdleTimer(sess);

    // Increment turnId and cancel any previous turn immediately
    const turnId = ++sess.activeTurnId;
    sess.turnAbortController?.abort();
    sess.turnAbortController = null;
    sess.agent.abort();

    // Re-check guardrails with live session elapsed seconds included
    const liveElapsedSec = Math.max(0, Math.floor((Date.now() - sess.startedAtMs) / 1000));
    if (!checkpointSession(db, sess, Date.now())) {
      await this.finalize();
      sendEvent({ type: 'error', code: 'SESSION_RESET', message: '这段对话已重置，请重新进入伙伴页面。' });
      return;
    }
    const pending = sess.safetyPending || resumeSafety(db, sess.childId, sess.characterId);
    const route = routeSafety(cleaned, pending);
    const turnController = new AbortController();
    sess.turnAbortController = turnController;
    const provisionalId =
      route === 'check' && !restWindow(db, sess.childId).locked
        ? saveChildMessage(db, sess, cleaned, route)
        : undefined;
    const decision =
      route === 'check'
        ? await checkSafety(
            sess.companionRuntime,
            sess.sessionId,
            cleaned,
            sess.lastUserUtterance,
            turnController.signal,
          )
        : route;
    if (turnController.signal.aborted || sess.ended || turnId !== sess.activeTurnId) return;
    if (route === 'check' && !this.validateSession()) {
      await this.finalize();
      sendEvent({ type: 'error', code: 'SESSION_RESET', message: '这段对话已重置，请重新进入伙伴页面。' });
      return;
    }

    const urgent = decision.state === 'pending';
    if (decision.state) sess.asrContext = [];
    const guard = restWindow(db, sess.childId, new Date(), !urgent);
    const elapsedMin = liveElapsedSec / 60;

    const lockedHelp = decision.signal || (urgent && route === 'check');
    if (guard.locked && !lockedHelp) {
      if (decision.state === 'cleared') {
        saveChildMessage(db, sess, cleaned, decision);
        sess.safetyPending = false;
        sess.agent.clearHistory();
        sendEvent({ type: 'safety.status', pending: false });
      }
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

    // Record accepted input (including safety evidence) even if playback is interrupted.
    const quick =
      suggested &&
      (cleaned === sess.invitation?.reply || cleaned === '再讲一点吧' || cleaned === '换个话题吧');
    saveChildMessage(db, sess, cleaned, decision, provisionalId, quick);
    if (sess.exposureId) this.confirmOpening(sess.exposureId);
    if (decision.state) {
      if (!sess.safetyPending || !urgent) sess.agent.clearHistory();
      sess.safetyPending = urgent;
      sess.canvas.dismiss();
      sendEvent({ type: 'safety.status', pending: urgent, helpSaved: guard.locked && !!decision.signal });
    }
    sess.lastUserUtterance = decision.state ? '' : cleaned;
    sess.promptContext.activeWhispers = getActiveWhispersForCharacter(db, sess.childId, sess.characterId);
    const thread = sess.invitation?.threadId;
    const continuingStory =
      thread && sess.exposureId && !decision.state && !guard.bedtimeActive && !guard.dailyLimitReached
        ? storyContext(db, sess.childId, sess.characterId, sess.exposureId, thread, cleaned)
        : undefined;
    const context = thread
      ? {
          ...sess.promptContext,
          openingFact: continuingStory,
          openingTopic: continuingStory ? sess.invitation?.opening : undefined,
          openingReply: continuingStory ? cleaned : undefined,
          activeWhispers: undefined,
          hasMet: false,
          skipIntroduction: true,
        }
      : sess.promptContext;
    const plan = planCompanionTurn(context, {
      ...guard,
      urgent,
      text: cleaned,
      spoken: asrMs !== undefined,
      conversation: sess.conversation,
      continuing: pending && !decision.signal,
      resumed: sess.safetyResumed,
      cleared: decision.state === 'cleared',
    });
    sess.safetyResumed = false;
    const canvasCountBeforeTurn = sess.canvas.startedCount;

    if (
      plan.mode !== 'urgent' &&
      !sess.remindedSingleSession &&
      elapsedMin >= sess.singleSessionReminderMin
    ) {
      sess.remindedSingleSession = true;
      sendEvent({
        type: 'guardrail.notice',
        kind: 'session_reminder',
        message: `已经聊了 ${sess.singleSessionReminderMin} 分钟啦，记得眨眨眼看看远处哦！`,
      });
    }

    if (plan.mode === 'wrapup' && guard.bedtimeActive) {
      sendEvent({
        type: 'guardrail.notice',
        kind: 'bedtime_wrapup',
        message: '已经到夜间休息时间啦，和伙伴道个晚安吧！',
      });
    } else if (plan.mode === 'wrapup' && guard.dailyLimitReached) {
      sendEvent({
        type: 'guardrail.notice',
        kind: 'daily_limit_reached',
        message: '今天的聊天能量用完啦，让眼睛休息一下，明天再继续哦！',
      });
    }

    sendEvent({ type: 'assistant.state', state: 'thinking' });
    sendEvent({ type: 'assistant.expression', expression: 'thinking' });

    const chunker = new SentenceChunker();
    let ttsSeq = 0;

    const isCurrentTurn = () => !turnController.signal.aborted && !sess.ended && sess.activeTurnId === turnId;

    // Read the admin-configured audio format from the in-memory model config cache so
    // toggling MP3/PCM in the parent console takes effect on the very next turn with zero
    // extra DB latency. When MP3 is configured but the client doesn't support streaming MP3,
    // automatically fall back to raw 24kHz PCM.
    const configuredFormat = this.deps.modelResolver?.getConfiguredTtsAudioFormat() ?? 'mp3';
    const ttsFormat = configuredFormat === 'mp3' && this.capabilities.has('audio_mp3') ? 'mp3' : 'pcm';
    const openTts = () =>
      sess.voiceRuntime.tts.openStream(
        {
          voiceId: sess.voiceId,
          firstAudioTimeoutMs: 4_000,
          format: ttsFormat,
          speedRatio: guard.bedtimeActive
            ? Math.max(0.7, sess.voiceRuntime.defaultSpeedRatio * 0.92)
            : sess.voiceRuntime.defaultSpeedRatio,
          volumeRatio: guard.bedtimeActive
            ? Math.max(0.5, sess.voiceRuntime.defaultVolumeRatio * 0.85)
            : sess.voiceRuntime.defaultVolumeRatio,
          signal: turnController.signal,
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
      );
    const ttsStream = sess.voiceRuntime.tts.mode === 'volcengine' ? openTts() : null;

    let sentSpeakingState = false;
    let result: StreamTurnResult;
    try {
      result = await sess.agent.runTurn(
        cleaned,
        {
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
        },
        plan,
      );
    } catch (err) {
      ttsStream?.abort();
      emitDebugEvent({
        type: 'turn.end',
        traceId: turnTraceId,
        aborted: true,
        cleanOutputText: '',
        detectedExpression: 'idle',
        endedAt: Date.now(),
      });
      if (!isCurrentTurn()) return;
      sendEvent({ type: 'assistant.state', state: 'idle' });
      throw err;
    }

    // Safety net: the child asked for a drawing but the turn ended without opening a canvas.
    // Never leave them staring at "画好啦" with nothing on screen — start it server-side.
    if (
      plan.mode === 'draw' &&
      !result.aborted &&
      isCurrentTurn() &&
      sess.canvas.startedCount === canvasCountBeforeTurn
    ) {
      logger.warn(
        { sessionId: sess.sessionId },
        'Explicit draw request without open_canvas call; starting canvas server-side',
      );
      sess.canvas.start({
        title: deriveCanvasTitle(cleaned),
        intent: `孩子想看：${cleaned}`,
      });
    }

    if (!result.aborted && isCurrentTurn()) {
      const tail = chunker.flush();
      if (tail) ttsStream?.pushText(tail, false);
      if (ttsStream) {
        try {
          await waitForTurn(ttsStream.finish(), turnController.signal);
        } catch (err) {
          if (isCurrentTurn() && ttsSeq === 0 && err instanceof TtsNoAudioError && result.fullText) {
            // Replay synthesis only. Never re-run the agent, its tools or text deltas.
            logger.warn({ reason: err.reason, turnTraceId }, 'No TTS audio, retrying once');
            try {
              const retry = openTts();
              retry.pushText(result.fullText);
              await waitForTurn(retry.finish(), turnController.signal);
            } catch (retryError) {
              if (isCurrentTurn()) logger.warn({ err: retryError, turnTraceId }, 'TTS retry failed');
            }
          } else if (isCurrentTurn()) {
            logger.warn({ err, turnTraceId }, 'TTS 3.0 WS stream failed');
          }
        }
      }
    } else {
      ttsStream?.abort();
    }

    if (!result.aborted && isCurrentTurn() && result.fullText.length > 0) {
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

      result.commit();
      if (!decision.state && !plan.fixedReply && plan.mode !== 'wrapup') {
        sess.asrContext = rememberAsrTurn(sess.asrContext, cleaned, result.fullText);
      }
      sess.conversation = {
        listeningOnly: plan.listeningOnly,
        lastReplyAskedQuestion: /[?？]/u.test(result.fullText),
      };
      // Consume opening-only material exactly once, without granting access to prior memory.
      sess.promptContext.skipIntroduction = true;
      sess.promptContext.todayStatus = null;
      sess.promptContext.openingTopic = undefined;
      sess.promptContext.openingFact = undefined;
      sess.promptContext.openingReply = undefined;
      if (this.lastSessionTarget) {
        this.lastSessionTarget.invitationId = undefined;
        this.lastSessionTarget.exposureId = undefined;
      }
      if (sess.exposureId) {
        const declined =
          !decision.state && /(以后|再也).{0,4}(别|不要|不想).{0,4}(这个|这类|再讲|再聊)/u.test(cleaned);
        feedback(db, sess.exposureId, declined ? 'declined' : quick ? 'suggested' : 'own');
        sess.exposureId = undefined;
      }
      if (decision.state || thread || cleaned !== sess.invitation?.reply) sess.invitation = undefined;
    }

    if (!isCurrentTurn() || result.aborted) {
      if (isCurrentTurn()) sendEvent({ type: 'assistant.state', state: 'idle' });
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
    if (ttsStream && ttsSeq === 0 && result.fullText) {
      sendEvent({ type: 'error', code: 'TTS_EMPTY', message: '这次声音没出来，回答已经显示在屏幕上了。' });
    }

    if ((guard.bedtimeActive || guard.dailyLimitReached) && guard.turns >= MAX_WRAPUP_TURNS) {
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

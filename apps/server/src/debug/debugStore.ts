import type {
  DebugSseEvent,
  DebugTraceDeltaPayload,
  DebugTraceRecord,
  DebugVoiceMetrics,
} from '@buddy/shared';
import { estimateTextTokens } from '../agent/contextManager.js';
import { safeTruncate, type DebugTelemetryEvent } from './telemetryBus.js';

export type DebugStoreListener = (event: DebugSseEvent) => void;

interface PendingPruneInfo {
  budgetTokens: number;
  beforeCount: number;
  afterCount: number;
  prunedCount: number;
  capturedAt: number;
}

interface PendingCompactionInfo {
  budgetTokens: number;
  compacted: boolean;
  keptCount: number;
  capturedAt: number;
}

const MAX_OUTPUT_CHARS = 131_072;
const DELTA_FLUSH_MS = 60;

export class DebugTraceStore {
  private readonly maxCapacity: number;
  private traces: DebugTraceRecord[] = [];
  private readonly byId = new Map<string, DebugTraceRecord>();
  private readonly latestTraceBySession = new Map<string, string>();
  private readonly pendingPruneByKey = new Map<string, PendingPruneInfo>();
  private readonly pendingCompactionByKey = new Map<string, PendingCompactionInfo>();
  private readonly listeners = new Set<DebugStoreListener>();
  private readonly pendingDeltas = new Map<string, DebugTraceDeltaPayload>();
  private deltaTimer: NodeJS.Timeout | null = null;

  constructor(maxCapacity = 200) {
    this.maxCapacity = Math.max(10, maxCapacity);
  }

  get capacity(): number {
    return this.maxCapacity;
  }

  listTraces(filter?: { slot?: string; status?: string }): DebugTraceRecord[] {
    let result = this.traces;
    if (filter?.slot && filter.slot !== 'all') {
      result = result.filter((t) => t.slotId === filter.slot);
    }
    if (filter?.status && filter.status !== 'all') {
      result = result.filter((t) => t.status === filter.status);
    }
    return result;
  }

  getTrace(id: string): DebugTraceRecord | undefined {
    return this.byId.get(id);
  }

  clear(): void {
    this.traces = [];
    this.byId.clear();
    this.latestTraceBySession.clear();
    this.pendingPruneByKey.clear();
    this.pendingCompactionByKey.clear();
    this.pendingDeltas.clear();
    this.broadcast({ type: 'traces.cleared' });
  }

  private readonly disposeListeners = new Set<() => void>();

  subscribe(listener: DebugStoreListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  onDispose(listener: () => void): () => void {
    this.disposeListeners.add(listener);
    return () => {
      this.disposeListeners.delete(listener);
    };
  }

  dispose(): void {
    if (this.deltaTimer) {
      clearTimeout(this.deltaTimer);
      this.deltaTimer = null;
    }
    this.pendingDeltas.clear();
    this.listeners.clear();
    for (const cb of Array.from(this.disposeListeners)) {
      try {
        cb();
      } catch {
        // ignore
      }
    }
    this.disposeListeners.clear();
  }

  readonly handleEvent = (ev: DebugTelemetryEvent): void => {
    switch (ev.type) {
      case 'turn.start':
        this.onTurnStart(ev);
        break;
      case 'turn.end':
        this.onTurnEnd(ev);
        break;
      case 'llm.start':
        this.onLlmStart(ev);
        break;
      case 'llm.delta':
        this.onLlmDelta(ev);
        break;
      case 'llm.done':
        this.onLlmDone(ev);
        break;
      case 'context.pruned':
        this.onContextPruned(ev);
        break;
      case 'context.compacted':
        this.onContextCompacted(ev);
        break;
      case 'tool.start':
        this.onToolStart(ev);
        break;
      case 'tool.end':
        this.onToolEnd(ev);
        break;
      case 'companion.expression':
        this.onCompanionExpression(ev);
        break;
      case 'voice.asr':
        this.onVoiceAsr(ev);
        break;
      case 'voice.tts.sentence':
        this.onVoiceTtsSentence(ev);
        break;
      case 'voice.tts.chunk':
        this.onVoiceTtsChunk(ev);
        break;
      case 'voice.tts.done':
        this.onVoiceTtsDone(ev);
        break;
      case 'voice.barge_in':
        this.onVoiceBargeIn(ev);
        break;
    }
  };

  private insertTrace(trace: DebugTraceRecord): void {
    this.traces.unshift(trace);
    this.byId.set(trace.id, trace);
    if (trace.sessionId) {
      this.latestTraceBySession.set(trace.sessionId, trace.id);
    }

    while (this.traces.length > this.maxCapacity) {
      const evicted = this.traces.pop();
      if (evicted) {
        this.byId.delete(evicted.id);
        this.pendingDeltas.delete(evicted.id);
        if (evicted.sessionId && this.latestTraceBySession.get(evicted.sessionId) === evicted.id) {
          this.latestTraceBySession.delete(evicted.sessionId);
        }
      }
    }

    // Sweep stale unconsumed context-meta entries so maps stay bounded
    const cutoff = Date.now() - 15_000;
    for (const [k, v] of this.pendingPruneByKey) {
      if (v.capturedAt < cutoff) this.pendingPruneByKey.delete(k);
    }
    for (const [k, v] of this.pendingCompactionByKey) {
      if (v.capturedAt < cutoff) this.pendingCompactionByKey.delete(k);
    }
  }

  private resolveTargetTrace(traceId?: string, sessionId?: string): DebugTraceRecord | undefined {
    if (traceId) {
      const direct = this.byId.get(traceId);
      if (direct) return direct;
    }
    if (sessionId) {
      const latestId = this.latestTraceBySession.get(sessionId);
      if (latestId) return this.byId.get(latestId);
    }
    return undefined;
  }

  private ensureVoiceMetrics(trace: DebugTraceRecord): DebugVoiceMetrics {
    if (!trace.voice) {
      trace.voice = {
        ttsChunkCount: 0,
        ttsTotalBytes: 0,
        sentences: [],
      };
    }
    return trace.voice;
  }

  private onTurnStart(ev: Extract<DebugTelemetryEvent, { type: 'turn.start' }>): void {
    const voice: DebugVoiceMetrics = {
      asrMode: ev.asrMode,
      asrMs: ev.asrMs,
      asrText: ev.asrText,
      ttsChunkCount: 0,
      ttsTotalBytes: 0,
      sentences: [],
    };

    const trace: DebugTraceRecord = {
      id: ev.traceId,
      kind: 'voice_turn',
      slotId: 'companion',
      sessionId: ev.sessionId,
      characterName: ev.characterName,
      status: 'running',
      startedAt: ev.startedAt,
      userInputPreview: safeTruncate(ev.userInputPreview, 500),
      thinkingText: '',
      rawOutputText: '',
      toolCalls: [],
      voice,
    };

    this.insertTrace(trace);
    this.broadcast({ type: 'trace.upsert', trace });
  }

  private onTurnEnd(ev: Extract<DebugTelemetryEvent, { type: 'turn.end' }>): void {
    const trace = this.byId.get(ev.traceId);
    if (!trace) return;

    this.flushDeltasNow(trace.id);

    if (ev.cleanOutputText !== undefined) {
      trace.cleanOutputText = safeTruncate(ev.cleanOutputText, MAX_OUTPUT_CHARS);
    }
    if (ev.detectedExpression) {
      trace.detectedExpression = ev.detectedExpression;
    }
    if (ev.aborted) {
      trace.status = 'aborted';
    } else if (trace.status === 'running') {
      trace.status = 'done';
    }
    trace.endedAt = Math.max(trace.endedAt ?? 0, ev.endedAt);
    trace.durationMs = Math.max(0, trace.endedAt - trace.startedAt);
    this.broadcast({ type: 'trace.upsert', trace });
  }

  private onLlmStart(ev: Extract<DebugTelemetryEvent, { type: 'llm.start' }>): void {
    // Attach to an existing voice_turn trace if it hasn't received an LLM call yet
    if (ev.attachToTurnId) {
      const existing = this.byId.get(ev.attachToTurnId);
      if (existing && !existing.context) {
        existing.providerName = ev.providerName;
        existing.modelId = ev.modelId;
        existing.mode = ev.mode;
        existing.thinkingLevel = ev.thinkingLevel;
        existing.context = this.applyPendingContextMeta(ev.context, existing.id, existing.sessionId);
        if (!existing.userInputPreview && ev.userInputPreview) {
          existing.userInputPreview = safeTruncate(ev.userInputPreview, 500);
        }
        this.broadcast({ type: 'trace.upsert', trace: existing });
        return;
      }
    }

    const trace: DebugTraceRecord = {
      id: ev.traceId,
      parentTurnId: ev.parentTurnId,
      kind: 'llm',
      slotId: ev.slotId,
      sessionId: ev.sessionId,
      characterName: ev.characterName,
      providerName: ev.providerName,
      modelId: ev.modelId,
      mode: ev.mode,
      thinkingLevel: ev.thinkingLevel,
      status: 'running',
      startedAt: ev.startedAt,
      userInputPreview: ev.userInputPreview ? safeTruncate(ev.userInputPreview, 500) : undefined,
      thinkingText: '',
      rawOutputText: '',
      context: this.applyPendingContextMeta(ev.context, ev.traceId, ev.sessionId),
      toolCalls: [],
    };

    this.insertTrace(trace);
    this.broadcast({ type: 'trace.upsert', trace });
  }

  private applyPendingContextMeta(
    ctx: DebugTraceRecord['context'],
    traceId: string,
    sessionId?: string,
  ): DebugTraceRecord['context'] {
    if (!ctx) return ctx;
    const now = Date.now();
    const keys = [traceId, sessionId ?? '', '__latest__'].filter(Boolean);

    for (const key of keys) {
      const prune = this.pendingPruneByKey.get(key);
      if (prune && now - prune.capturedAt < 10_000) {
        ctx.historyBudgetTokens = prune.budgetTokens;
        ctx.messageCountBeforePrune = prune.beforeCount;
        ctx.messageCountAfterPrune = prune.afterCount;
        ctx.prunedCount = prune.prunedCount;
        this.pendingPruneByKey.delete(key);
        break;
      }
    }

    for (const key of keys) {
      const comp = this.pendingCompactionByKey.get(key);
      if (comp && now - comp.capturedAt < 10_000) {
        ctx.historyBudgetTokens = ctx.historyBudgetTokens ?? comp.budgetTokens;
        ctx.compacted = comp.compacted;
        this.pendingCompactionByKey.delete(key);
        break;
      }
    }

    return ctx;
  }

  private onLlmDelta(ev: Extract<DebugTelemetryEvent, { type: 'llm.delta' }>): void {
    const trace = this.byId.get(ev.traceId);
    if (!trace) return;

    if (trace.firstTokenAt === undefined) {
      trace.firstTokenAt = ev.timestamp;
      trace.ttftMs = Math.max(0, ev.timestamp - trace.startedAt);
    }

    if (ev.thinkingDelta && trace.thinkingText.length < MAX_OUTPUT_CHARS) {
      trace.thinkingText += ev.thinkingDelta;
    }
    if (ev.textDelta && trace.rawOutputText.length < MAX_OUTPUT_CHARS) {
      trace.rawOutputText += ev.textDelta;
    }

    const genMs = Math.max(1, ev.timestamp - (trace.firstTokenAt ?? trace.startedAt));
    const estOutTokens = estimateTextTokens(trace.thinkingText) + estimateTextTokens(trace.rawOutputText);
    trace.durationMs = Math.max(0, ev.timestamp - trace.startedAt);
    trace.tokensPerSec = Number(((estOutTokens * 1000) / genMs).toFixed(1));

    const prev = this.pendingDeltas.get(trace.id);
    if (prev) {
      if (ev.thinkingDelta) prev.thinkingDelta = (prev.thinkingDelta ?? '') + ev.thinkingDelta;
      if (ev.textDelta) prev.textDelta = (prev.textDelta ?? '') + ev.textDelta;
      prev.firstTokenAt = trace.firstTokenAt;
      prev.ttftMs = trace.ttftMs;
      prev.tokensPerSec = trace.tokensPerSec;
      prev.durationMs = trace.durationMs;
    } else {
      this.pendingDeltas.set(trace.id, {
        id: trace.id,
        ...(ev.thinkingDelta ? { thinkingDelta: ev.thinkingDelta } : {}),
        ...(ev.textDelta ? { textDelta: ev.textDelta } : {}),
        firstTokenAt: trace.firstTokenAt,
        ttftMs: trace.ttftMs,
        tokensPerSec: trace.tokensPerSec,
        durationMs: trace.durationMs,
      });
    }

    this.scheduleDeltaFlush();
  }

  private onLlmDone(ev: Extract<DebugTelemetryEvent, { type: 'llm.done' }>): void {
    const trace = this.byId.get(ev.traceId);
    if (!trace) return;

    this.flushDeltasNow(trace.id);

    trace.endedAt = ev.endedAt;
    trace.durationMs = Math.max(0, ev.endedAt - trace.startedAt);
    trace.stopReason = ev.stopReason;
    if (ev.usage) {
      trace.usage = ev.usage;
    }
    if (ev.errorMessage) {
      trace.errorMessage = ev.errorMessage;
    }

    if (ev.aborted || ev.stopReason === 'aborted') {
      trace.status = 'aborted';
    } else if (ev.errorMessage || ev.stopReason === 'error') {
      trace.status = 'error';
    } else if (trace.kind === 'llm') {
      trace.status = 'done';
    }

    // Recompute accurate TPS using real provider output tokens when available
    const genMs = Math.max(1, ev.endedAt - (trace.firstTokenAt ?? trace.startedAt));
    const outputTokens =
      ev.usage && ev.usage.output > 0
        ? ev.usage.output
        : estimateTextTokens(trace.thinkingText) + estimateTextTokens(trace.rawOutputText);
    if (outputTokens > 0) {
      trace.tokensPerSec = Number(((outputTokens * 1000) / genMs).toFixed(1));
    }

    this.broadcast({ type: 'trace.upsert', trace });
  }

  private onContextPruned(ev: Extract<DebugTelemetryEvent, { type: 'context.pruned' }>): void {
    const info: PendingPruneInfo = {
      budgetTokens: ev.budgetTokens,
      beforeCount: ev.beforeCount,
      afterCount: ev.afterCount,
      prunedCount: ev.prunedCount,
      capturedAt: Date.now(),
    };
    const key = ev.traceId ?? ev.sessionId ?? '__latest__';
    this.pendingPruneByKey.set(key, info);

    const existing = ev.traceId ? this.byId.get(ev.traceId) : undefined;
    if (existing?.context) {
      existing.context.historyBudgetTokens = info.budgetTokens;
      existing.context.messageCountBeforePrune = info.beforeCount;
      existing.context.messageCountAfterPrune = info.afterCount;
      existing.context.prunedCount = info.prunedCount;
      this.broadcast({ type: 'trace.upsert', trace: existing });
    }
  }

  private onContextCompacted(ev: Extract<DebugTelemetryEvent, { type: 'context.compacted' }>): void {
    const key = ev.traceId ?? ev.sessionId ?? '__latest__';
    this.pendingCompactionByKey.set(key, {
      budgetTokens: ev.budgetTokens,
      compacted: ev.compacted,
      keptCount: ev.keptCount,
      capturedAt: Date.now(),
    });
  }

  private onToolStart(ev: Extract<DebugTelemetryEvent, { type: 'tool.start' }>): void {
    const trace = this.resolveTargetTrace(ev.traceId, ev.sessionId);
    if (!trace) return;

    const existing = trace.toolCalls.find((t) => t.toolCallId === ev.toolCallId);
    if (existing) {
      existing.argumentsJson = ev.argumentsJson;
    } else {
      trace.toolCalls.push({
        toolCallId: ev.toolCallId,
        name: ev.name,
        argumentsJson: ev.argumentsJson,
        isError: false,
        startedAt: ev.startedAt,
      });
    }
    this.broadcast({ type: 'trace.upsert', trace });
  }

  private onToolEnd(ev: Extract<DebugTelemetryEvent, { type: 'tool.end' }>): void {
    const trace = this.resolveTargetTrace(ev.traceId, ev.sessionId);
    if (!trace) return;

    const existing = trace.toolCalls.find((t) => t.toolCallId === ev.toolCallId);
    if (existing) {
      existing.resultPreview = ev.resultPreview;
      existing.isError = ev.isError;
      existing.endedAt = ev.endedAt;
      existing.durationMs = Math.max(0, ev.endedAt - existing.startedAt);
    } else {
      trace.toolCalls.push({
        toolCallId: ev.toolCallId,
        name: ev.name,
        argumentsJson: '{}',
        resultPreview: ev.resultPreview,
        isError: ev.isError,
        startedAt: ev.endedAt,
        endedAt: ev.endedAt,
        durationMs: 0,
      });
    }
    this.broadcast({ type: 'trace.upsert', trace });
  }

  private onCompanionExpression(
    ev: Extract<DebugTelemetryEvent, { type: 'companion.expression' }>,
  ): void {
    const trace = this.resolveTargetTrace(ev.traceId, ev.sessionId);
    if (!trace) return;
    trace.detectedExpression = ev.expression;
    this.broadcast({ type: 'trace.upsert', trace });
  }

  private onVoiceAsr(ev: Extract<DebugTelemetryEvent, { type: 'voice.asr' }>): void {
    const trace = this.resolveTargetTrace(ev.traceId, ev.sessionId);
    if (!trace) return;
    const voice = this.ensureVoiceMetrics(trace);
    voice.asrMode = ev.asrMode;
    voice.asrMs = ev.asrMs;
    voice.asrText = ev.asrText;
    this.broadcast({ type: 'trace.upsert', trace });
  }

  private onVoiceTtsSentence(
    ev: Extract<DebugTelemetryEvent, { type: 'voice.tts.sentence' }>,
  ): void {
    const trace = this.resolveTargetTrace(ev.traceId, ev.sessionId);
    if (!trace) return;
    const voice = this.ensureVoiceMetrics(trace);
    voice.ttsMode = ev.ttsMode;
    voice.sentences.push(ev.sentence);
    this.broadcast({ type: 'trace.upsert', trace });
  }

  private onVoiceTtsChunk(ev: Extract<DebugTelemetryEvent, { type: 'voice.tts.chunk' }>): void {
    const trace = this.resolveTargetTrace(ev.traceId, ev.sessionId);
    if (!trace) return;
    const voice = this.ensureVoiceMetrics(trace);
    voice.ttsMode = ev.ttsMode;
    voice.ttsChunkCount += 1;
    voice.ttsTotalBytes += ev.bytes;
    if (voice.ttsFirstAudioMs === undefined) {
      voice.ttsFirstAudioMs = Math.max(0, ev.timestamp - trace.startedAt);
      voice.e2eFirstAudioMs = voice.ttsFirstAudioMs + (voice.asrMs ?? 0);
      this.broadcast({ type: 'trace.upsert', trace });
    }
  }

  private onVoiceTtsDone(ev: Extract<DebugTelemetryEvent, { type: 'voice.tts.done' }>): void {
    const trace = this.resolveTargetTrace(ev.traceId, ev.sessionId);
    if (!trace) return;
    const voice = this.ensureVoiceMetrics(trace);
    voice.ttsTotalMs = ev.ttsTotalMs;
    this.broadcast({ type: 'trace.upsert', trace });
  }

  private onVoiceBargeIn(ev: Extract<DebugTelemetryEvent, { type: 'voice.barge_in' }>): void {
    const trace = this.resolveTargetTrace(undefined, ev.sessionId);
    if (!trace) return;
    const voice = this.ensureVoiceMetrics(trace);
    voice.bargeInAt = ev.timestamp;
    if (trace.status === 'running') {
      trace.status = 'aborted';
    }
    this.broadcast({ type: 'trace.upsert', trace });
  }

  private scheduleDeltaFlush(): void {
    if (this.deltaTimer) return;
    this.deltaTimer = setTimeout(() => {
      this.deltaTimer = null;
      this.flushAllDeltas();
    }, DELTA_FLUSH_MS);
  }

  private flushDeltasNow(traceId: string): void {
    const delta = this.pendingDeltas.get(traceId);
    if (!delta) return;
    this.pendingDeltas.delete(traceId);
    this.broadcast({ type: 'trace.delta', delta });
  }

  private flushAllDeltas(): void {
    if (this.pendingDeltas.size === 0) return;
    for (const delta of this.pendingDeltas.values()) {
      this.broadcast({ type: 'trace.delta', delta });
    }
    this.pendingDeltas.clear();
  }

  private broadcast(event: DebugSseEvent): void {
    if (this.listeners.size === 0) return;
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch {
        // Ignore broken listener
      }
    }
  }
}

import { AsyncLocalStorage } from 'node:async_hooks';
import type { AgentEvent } from '@mariozechner/pi-agent-core';
import type {
  CharacterExpression,
  DebugContextSnapshot,
  DebugUsageSnapshot,
  ModelSlotId,
  ModelThinkingLevel,
} from '@buddy/shared';

export interface DebugScopeContext {
  turnTraceId?: string;
  activeLlmTraceId?: string;
  sessionId?: string;
  characterName?: string;
  slotHint?: ModelSlotId;
}

export type DebugTelemetryEvent =
  | {
      type: 'turn.start';
      traceId: string;
      sessionId: string;
      characterName: string;
      userInputPreview: string;
      asrMs?: number;
      asrMode?: 'volcengine' | 'mock';
      asrText?: string;
      startedAt: number;
    }
  | {
      type: 'turn.end';
      traceId: string;
      aborted: boolean;
      cleanOutputText?: string;
      detectedExpression?: CharacterExpression;
      endedAt: number;
    }
  | {
      type: 'llm.start';
      traceId: string;
      parentTurnId?: string;
      attachToTurnId?: string;
      slotId: ModelSlotId;
      sessionId?: string;
      characterName?: string;
      providerName: string;
      modelId: string;
      mode: 'volcengine' | 'live' | 'mock';
      thinkingLevel: ModelThinkingLevel;
      context: DebugContextSnapshot;
      userInputPreview?: string;
      startedAt: number;
    }
  | {
      type: 'llm.delta';
      traceId: string;
      thinkingDelta?: string;
      textDelta?: string;
      timestamp: number;
    }
  | {
      type: 'llm.done';
      traceId: string;
      stopReason?: string;
      usage?: DebugUsageSnapshot;
      errorMessage?: string;
      aborted?: boolean;
      endedAt: number;
    }
  | {
      type: 'context.pruned';
      traceId?: string;
      sessionId?: string;
      budgetTokens: number;
      beforeCount: number;
      afterCount: number;
      prunedCount: number;
    }
  | {
      type: 'context.compacted';
      traceId?: string;
      sessionId?: string;
      budgetTokens: number;
      compacted: boolean;
      keptCount: number;
    }
  | {
      type: 'tool.start';
      traceId?: string;
      sessionId?: string;
      toolCallId: string;
      name: string;
      argumentsJson: string;
      startedAt: number;
    }
  | {
      type: 'tool.end';
      traceId?: string;
      sessionId?: string;
      toolCallId: string;
      name: string;
      resultPreview: string;
      isError: boolean;
      endedAt: number;
    }
  | {
      type: 'companion.expression';
      traceId?: string;
      sessionId?: string;
      expression: CharacterExpression;
    }
  | {
      type: 'voice.asr';
      traceId?: string;
      sessionId?: string;
      asrMode: 'volcengine' | 'mock';
      asrMs: number;
      asrText: string;
    }
  | {
      type: 'voice.tts.sentence';
      traceId?: string;
      sessionId?: string;
      ttsMode: 'volcengine' | 'mock';
      sentence: string;
    }
  | {
      type: 'voice.tts.chunk';
      traceId?: string;
      sessionId?: string;
      ttsMode: 'volcengine' | 'mock';
      bytes: number;
      timestamp: number;
    }
  | {
      type: 'voice.tts.done';
      traceId?: string;
      sessionId?: string;
      ttsTotalMs: number;
      aborted?: boolean;
    }
  | {
      type: 'voice.barge_in';
      sessionId: string;
      timestamp: number;
    };

export type DebugTelemetrySink = (event: DebugTelemetryEvent) => void;

const scopeStorage = new AsyncLocalStorage<DebugScopeContext>();
let activeSink: DebugTelemetrySink | null = null;

export function setDebugSink(sink: DebugTelemetrySink | null): void {
  activeSink = sink;
}

export function isDebugTelemetryActive(): boolean {
  return activeSink !== null;
}

export function getCurrentDebugScope(): DebugScopeContext | undefined {
  return scopeStorage.getStore();
}

export function runWithDebugScope<T>(scope: DebugScopeContext, fn: () => T): T {
  if (!activeSink) {
    return fn();
  }
  const parent = scopeStorage.getStore();
  const merged: DebugScopeContext = { ...(parent ?? {}), ...scope };
  return scopeStorage.run(merged, fn);
}

export function emitDebugEvent(event: DebugTelemetryEvent): void {
  const sink = activeSink;
  if (!sink) return;
  try {
    sink(event);
  } catch {
    // Strictly isolated: debug telemetry must never affect business execution.
  }
}

export function safeTruncate(text: string, maxChars = 65_536): string {
  if (text.length <= maxChars) return text;
  return `${text.slice(0, maxChars)}\n... [truncated ${text.length - maxChars} chars]`;
}

function safeSerialize(value: unknown, maxChars = 16_384): string {
  try {
    const raw = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
    return safeTruncate(raw ?? '', maxChars);
  } catch {
    return '[unserializable]';
  }
}

/**
 * Lightweight 1-line helper for pi-agent-core `agent.subscribe(...)` hooks.
 * No-op when debug telemetry is disabled.
 */
export function observeAgentEvent(ev: AgentEvent): void {
  if (!activeSink) return;
  const scope = scopeStorage.getStore();
  const traceId = scope?.activeLlmTraceId ?? scope?.turnTraceId;

  if (ev.type === 'tool_execution_start') {
    emitDebugEvent({
      type: 'tool.start',
      traceId,
      sessionId: scope?.sessionId,
      toolCallId: ev.toolCallId,
      name: ev.toolName,
      argumentsJson: safeSerialize(ev.args ?? {}, 8_192),
      startedAt: Date.now(),
    });
  } else if (ev.type === 'tool_execution_end') {
    emitDebugEvent({
      type: 'tool.end',
      traceId,
      sessionId: scope?.sessionId,
      toolCallId: ev.toolCallId,
      name: ev.toolName,
      resultPreview: safeSerialize(ev.result, 16_384),
      isError: Boolean(ev.isError),
      endedAt: Date.now(),
    });
  }
}

import crypto from 'node:crypto';
import type { StreamFn } from '@mariozechner/pi-agent-core';
import {
  createAssistantMessageEventStream,
  type AssistantMessage,
  type Context,
  type Message,
} from '@mariozechner/pi-ai';
import type {
  DebugContextSnapshot,
  DebugMessageSummary,
  DebugUsageSnapshot,
  ModelSlotId,
  ModelThinkingLevel,
} from '@buddy/shared';
import { estimateMessageTokens, estimateTextTokens } from '../agent/contextManager.js';
import {
  emitDebugEvent,
  getCurrentDebugScope,
  isDebugTelemetryActive,
  safeTruncate,
} from './telemetryBus.js';

export interface StreamDebugMeta {
  slotId: ModelSlotId;
  providerName: string;
  modelId: string;
  mode: 'volcengine' | 'live' | 'mock';
  thinkingLevel: ModelThinkingLevel;
  contextWindow?: number;
  maxTokens?: number;
}

function summarizeMessage(msg: Message): DebugMessageSummary {
  const estimatedTokens = estimateMessageTokens(msg);

  if (msg.role === 'user') {
    let text = '';
    if (typeof msg.content === 'string') {
      text = msg.content;
    } else if (Array.isArray(msg.content)) {
      text = msg.content
        .map((block) => (block.type === 'text' ? block.text : `[${block.type}]`))
        .join('\n');
    }
    return {
      role: 'user',
      text: safeTruncate(text, 32_768),
      timestamp: msg.timestamp,
      estimatedTokens,
    };
  }

  if (msg.role === 'assistant') {
    const texts: string[] = [];
    const thinkings: string[] = [];
    const toolCalls: Array<{ id: string; name: string; argumentsJson: string }> = [];

    if (Array.isArray(msg.content)) {
      for (const block of msg.content) {
        if (block.type === 'text') {
          texts.push(block.text);
        } else if (block.type === 'thinking') {
          thinkings.push(block.thinking);
        } else if (block.type === 'toolCall') {
          toolCalls.push({
            id: block.id,
            name: block.name,
            argumentsJson: safeTruncate(JSON.stringify(block.arguments ?? {}, null, 2), 8_192),
          });
        }
      }
    }

    return {
      role: 'assistant',
      text: safeTruncate(texts.join('\n'), 32_768),
      ...(thinkings.length > 0 ? { thinkingText: safeTruncate(thinkings.join('\n'), 16_384) } : {}),
      ...(toolCalls.length > 0 ? { toolCalls } : {}),
      timestamp: msg.timestamp,
      estimatedTokens,
    };
  }

  if (msg.role === 'toolResult') {
    const texts = Array.isArray(msg.content)
      ? msg.content.map((block) => (block.type === 'text' ? block.text : `[${block.type}]`))
      : [];
    return {
      role: 'toolResult',
      toolName: msg.toolName,
      isError: msg.isError,
      text: safeTruncate(texts.join('\n'), 16_384),
      timestamp: msg.timestamp,
      estimatedTokens,
    };
  }

  return {
    role: 'other',
    text: safeTruncate(JSON.stringify(msg), 8_192),
    estimatedTokens,
  };
}

function buildContextSnapshot(context: Context, meta: StreamDebugMeta): DebugContextSnapshot {
  const systemPrompt = safeTruncate(context.systemPrompt ?? '', 65_536);
  const messages = (context.messages ?? []).map(summarizeMessage);
  return {
    systemPrompt,
    systemPromptTokens: estimateTextTokens(context.systemPrompt ?? ''),
    contextWindow: meta.contextWindow,
    maxTokens: meta.maxTokens,
    messages,
  };
}

function extractLastUserPreview(context: Context): string | undefined {
  const msgs = context.messages ?? [];
  for (let i = msgs.length - 1; i >= 0; i--) {
    const m = msgs[i];
    if (m && m.role === 'user') {
      if (typeof m.content === 'string') return safeTruncate(m.content, 500);
      if (Array.isArray(m.content)) {
        const text = m.content
          .filter((b): b is { type: 'text'; text: string } => b.type === 'text')
          .map((b) => b.text)
          .join(' ');
        if (text) return safeTruncate(text, 500);
      }
    }
  }
  return undefined;
}

function extractUsage(msg?: AssistantMessage): DebugUsageSnapshot | undefined {
  if (!msg?.usage) return undefined;
  const u = msg.usage;
  const total =
    u.totalTokens > 0 ? u.totalTokens : u.input + u.output + u.cacheRead + u.cacheWrite;
  if (total === 0 && u.input === 0 && u.output === 0) return undefined;
  return {
    input: u.input,
    output: u.output,
    cacheRead: u.cacheRead,
    cacheWrite: u.cacheWrite,
    totalTokens: total,
  };
}

/**
 * Pure pass-through StreamFn decorator.
 * - Zero overhead when debug telemetry sink is inactive.
 * - Always pushes events to outStream before observing, so business streaming latency is unaffected.
 */
export function wrapStreamFnWithDebug(innerStreamFn: StreamFn, meta: StreamDebugMeta): StreamFn {
  return (model, context, options) => {
    if (!isDebugTelemetryActive()) {
      return innerStreamFn(model, context, options);
    }

    const scope = getCurrentDebugScope();
    const attachToTurnId =
      scope?.turnTraceId && meta.slotId === 'companion' && !scope.activeLlmTraceId
        ? scope.turnTraceId
        : undefined;

    const traceId = attachToTurnId ?? `dbg_${crypto.randomUUID()}`;
    if (scope && (meta.slotId === 'companion' || meta.slotId === 'manager')) {
      scope.activeLlmTraceId = traceId;
    }

    const startedAt = Date.now();
    try {
      emitDebugEvent({
        type: 'llm.start',
        traceId,
        parentTurnId: attachToTurnId ? undefined : scope?.turnTraceId,
        attachToTurnId,
        slotId: meta.slotId,
        sessionId: scope?.sessionId,
        characterName: scope?.characterName,
        providerName: meta.providerName,
        modelId: model.id || meta.modelId,
        mode: meta.mode,
        thinkingLevel: meta.thinkingLevel,
        context: buildContextSnapshot(context, {
          ...meta,
          contextWindow: model.contextWindow ?? meta.contextWindow,
          maxTokens: model.maxTokens ?? meta.maxTokens,
        }),
        userInputPreview: extractLastUserPreview(context),
        startedAt,
      });
    } catch {
      // Never block stream creation
    }

    const outStream = createAssistantMessageEventStream();

    void (async () => {
      let finalMessage: AssistantMessage | undefined;
      let doneEmitted = false;
      try {
        const innerStream = await Promise.resolve(innerStreamFn(model, context, options));
        for await (const ev of innerStream) {
          // 1. Always forward to business consumer first
          outStream.push(ev);

          // 2. Fail-safe telemetry observation
          try {
            if (ev.type === 'thinking_delta') {
              emitDebugEvent({
                type: 'llm.delta',
                traceId,
                thinkingDelta: ev.delta,
                timestamp: Date.now(),
              });
            } else if (ev.type === 'text_delta') {
              emitDebugEvent({
                type: 'llm.delta',
                traceId,
                textDelta: ev.delta,
                timestamp: Date.now(),
              });
            } else if (ev.type === 'done') {
              finalMessage = ev.message;
              doneEmitted = true;
              emitDebugEvent({
                type: 'llm.done',
                traceId,
                stopReason: ev.reason,
                usage: extractUsage(ev.message),
                endedAt: Date.now(),
              });
            } else if (ev.type === 'error') {
              finalMessage = ev.error;
              doneEmitted = true;
              emitDebugEvent({
                type: 'llm.done',
                traceId,
                stopReason: ev.reason,
                usage: extractUsage(ev.error),
                errorMessage: ev.error?.errorMessage || 'LLM stream error',
                aborted: ev.reason === 'aborted',
                endedAt: Date.now(),
              });
            }
          } catch {
            // Isolated
          }
        }

        if (!doneEmitted) {
          emitDebugEvent({
            type: 'llm.done',
            traceId,
            stopReason: finalMessage?.stopReason ?? 'stop',
            usage: extractUsage(finalMessage),
            endedAt: Date.now(),
          });
        }
        outStream.end(finalMessage);
      } catch (err) {
        if (!doneEmitted) {
          emitDebugEvent({
            type: 'llm.done',
            traceId,
            stopReason: 'error',
            errorMessage: err instanceof Error ? err.message : String(err),
            endedAt: Date.now(),
          });
        }
        outStream.end(finalMessage);
      }
    })();

    return outStream;
  };
}

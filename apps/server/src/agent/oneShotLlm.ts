import { Agent } from '@mariozechner/pi-agent-core';
import type { BuddyModelRuntime } from './modelFactory.js';

export interface TextCompletionOptions {
  signal?: AbortSignal;
  maxOutputBytes?: number;
  sessionId: string;
  systemPrompt: string;
  prompt: string;
  /** Fired for every streamed text chunk (visible answer output). */
  onDelta?: (delta: string, accumulated: string) => void;
  /** Fired for every streamed reasoning chunk (only when the model thinks before answering). */
  onThinkingDelta?: (delta: string, accumulated: string) => void;
}

export interface TextCompletionResult {
  text: string;
  thinking: string;
  /**
   * Provider-reported output token count when available (streamed `usage` chunk or
   * final assistant message), otherwise `null` so callers can keep their estimate.
   */
  inputTokens?: number | null;
  outputTokens: number | null;
}

/**
 * Runs a single-turn, tool-free LLM completion and surfaces provider errors
 * (including pi-agent-core's `stopReason === 'error'` assistant messages) as
 * thrown Errors instead of silently returning empty strings.
 */
export async function runTextCompletion(
  runtime: BuddyModelRuntime,
  options: TextCompletionOptions,
): Promise<TextCompletionResult> {
  let output = '';
  let thinking = '';
  const agent = new Agent({
    sessionId: options.sessionId,
    initialState: {
      systemPrompt: options.systemPrompt,
      model: runtime.model,
      thinkingLevel: runtime.thinkingLevel,
      tools: [],
      messages: [],
    },
    streamFn: runtime.streamFn,
    getApiKey: runtime.getApiKey,
  });

  let outputBytes = 0;
  let overflow = false;
  const unsub = agent.subscribe((ev) => {
    if (ev.type !== 'message_update') return;
    const streamEvent = ev.assistantMessageEvent;
    if (overflow || options.signal?.aborted) return;
    if (streamEvent.type === 'text_delta' || streamEvent.type === 'thinking_delta') {
      outputBytes += Buffer.byteLength(streamEvent.delta);
      if (options.maxOutputBytes && outputBytes > options.maxOutputBytes) {
        overflow = true;
        agent.abort();
        return;
      }
    }
    if (streamEvent.type === 'text_delta') {
      output += streamEvent.delta;
      options.onDelta?.(streamEvent.delta, output);
    } else if (streamEvent.type === 'thinking_delta') {
      thinking += streamEvent.delta;
      options.onThinkingDelta?.(streamEvent.delta, thinking);
    }
  });

  const abort = () => agent.abort();
  try {
    options.signal?.throwIfAborted();
    options.signal?.addEventListener('abort', abort, { once: true });
    await agent.prompt(options.prompt);
    if (overflow) throw new Error('模型输出超过限制');
    options.signal?.throwIfAborted();
  } finally {
    options.signal?.removeEventListener('abort', abort);
    unsub();
  }

  const lastMsg = agent.state.messages[agent.state.messages.length - 1] as
    | { role?: string; stopReason?: string; errorMessage?: string; usage?: { output?: number; input?: number } }
    | undefined;
  if (lastMsg?.role === 'assistant' && lastMsg.stopReason === 'error') {
    throw new Error(lastMsg.errorMessage || '模型调用返回错误');
  }

  const reportedUsage =
    lastMsg?.role === 'assistant' && typeof lastMsg.usage?.output === 'number'
      ? lastMsg.usage.output
      : null;

  return {
    text: output,
    thinking,
    inputTokens: lastMsg?.usage?.input ?? null,
    outputTokens: reportedUsage && reportedUsage > 0 ? reportedUsage : null,
  };
}

function findBalancedJsonObjects(text: string): string[] {
  const results: string[] = [];
  let i = 0;
  while (i < text.length) {
    const start = text.indexOf('{', i);
    if (start === -1) break;
    let depth = 0;
    let inString = false;
    let escaped = false;
    let foundEnd = -1;
    for (let j = start; j < text.length; j++) {
      const ch = text[j]!;
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (ch === '\\') {
          escaped = true;
        } else if (ch === '"') {
          inString = false;
        }
        continue;
      }
      if (ch === '"') {
        inString = true;
      } else if (ch === '{') {
        depth++;
      } else if (ch === '}') {
        depth--;
        if (depth === 0) {
          foundEnd = j;
          break;
        }
      }
    }
    if (foundEnd !== -1) {
      results.push(text.slice(start, foundEnd + 1));
      i = foundEnd + 1;
    } else {
      break;
    }
  }
  return results;
}

/**
 * Extracts the first valid balanced JSON object `{ ... }` from an LLM response
 * (tolerating markdown code fences and surrounding prose).
 */
export function extractJsonObject(raw: string): string | null {
  const candidates: string[] = [];
  for (const match of raw.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)) {
    if (match[1]) candidates.push(match[1].trim());
  }
  candidates.push(raw.trim());

  for (const text of candidates) {
    for (const slice of findBalancedJsonObjects(text)) {
      try {
        const parsed = JSON.parse(slice);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return slice;
        }
      } catch {
        // continue scanning later `{...}` candidates
      }
    }
  }
  return null;
}

export function parseJsonObject(raw: string): Record<string, unknown> | null {
  const jsonStr = extractJsonObject(raw);
  if (!jsonStr) return null;
  try {
    const parsed = JSON.parse(jsonStr);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // ignore malformed JSON
  }
  return null;
}

export function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

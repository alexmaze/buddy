import { Agent } from '@mariozechner/pi-agent-core';
import type { BuddyModelRuntime } from './modelFactory.js';

export interface TextCompletionOptions {
  sessionId: string;
  systemPrompt: string;
  prompt: string;
}

/**
 * Runs a single-turn, tool-free LLM completion and surfaces provider errors
 * (including pi-agent-core's `stopReason === 'error'` assistant messages) as
 * thrown Errors instead of silently returning empty strings.
 */
export async function runTextCompletion(
  runtime: BuddyModelRuntime,
  options: TextCompletionOptions,
): Promise<string> {
  let output = '';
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

  const unsub = agent.subscribe((ev) => {
    if (ev.type === 'message_update' && ev.assistantMessageEvent.type === 'text_delta') {
      output += ev.assistantMessageEvent.delta;
    }
  });

  try {
    await agent.prompt(options.prompt);
  } finally {
    unsub();
  }

  const lastMsg = agent.state.messages[agent.state.messages.length - 1] as
    | { role?: string; stopReason?: string; errorMessage?: string }
    | undefined;
  if (lastMsg?.role === 'assistant' && lastMsg.stopReason === 'error') {
    throw new Error(lastMsg.errorMessage || '模型调用返回错误');
  }

  return output;
}

/**
 * Extracts the first balanced JSON object `{ ... }` from an LLM response
 * (tolerating markdown code fences and surrounding prose).
 */
export function extractJsonObject(raw: string): string | null {
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = (fenced ? fenced[1]! : raw).trim();
  const start = candidate.indexOf('{');
  if (start === -1) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < candidate.length; i++) {
    const ch = candidate[i]!;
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
        return candidate.slice(start, i + 1);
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

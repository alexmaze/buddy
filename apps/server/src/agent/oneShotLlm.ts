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

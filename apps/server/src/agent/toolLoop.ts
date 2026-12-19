import { isDeepStrictEqual } from 'node:util';
import type { Agent, StreamFn } from '@mariozechner/pi-agent-core';

// One budget per user input. A single model response can contain many parallel calls.
const LIMITS = {
  companion: { batches: 2, calls: 4 },
  manager: { batches: 4, calls: 8 },
};

export function boundedToolLoop(stream: StreamFn, role: keyof typeof LIMITS) {
  const limit = LIMITS[role];
  const executed: Array<{ name: string; args: unknown }> = [];
  let batches = 0;
  let finalPass = false;

  const streamFn: StreamFn = (model, context, options) => {
    if (finalPass) throw new Error('工具调用未能在本轮内完成');
    if (options?.signal?.aborted) throw new Error('对话已被打断');
    const drew = executed.some((call) => call.name === 'open_canvas');
    const tools = drew ? context.tools?.filter((tool) => tool.name !== 'open_canvas') : context.tools;
    // Reserve one final response without tools, even if the last calls were invalid.
    finalPass = !tools?.length || batches >= limit.batches || executed.length >= limit.calls;
    batches++;
    return stream(model, { ...context, tools: finalPass ? [] : tools }, options);
  };

  const beforeToolCall: NonNullable<Agent['beforeToolCall']> = async (
    { assistantMessage, toolCall, args },
    signal,
  ) => {
    if (
      signal?.aborted ||
      assistantMessage.stopReason === 'length' ||
      finalPass ||
      executed.length >= limit.calls
    ) {
      return { block: true, reason: '本轮不再执行工具。' };
    }
    const name = toolCall.name;
    // A second drawing replaces the first draft, even with a slightly different title.
    const readOnlyQuery = role === 'manager' && /^(get|list)_/.test(name);
    if (
      !readOnlyQuery &&
      executed.some(
        (call) => call.name === name && (name === 'open_canvas' || isDeepStrictEqual(call.args, args)),
      )
    ) {
      return { block: true, reason: '本轮已处理过该请求，请使用已有结果。' };
    }
    executed.push({ name, args });
    return undefined;
  };
  return { streamFn, beforeToolCall };
}

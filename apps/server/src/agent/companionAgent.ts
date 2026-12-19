import { Agent, type AgentMessage, type AgentTool } from '@mariozechner/pi-agent-core';
import type { CharacterExpression } from '@buddy/shared';
import {
  COMPANION_HISTORY_SOFT_CAP_TOKENS,
  createTokenBudgetTransformContext,
} from './contextManager.js';
import { emitDebugEvent, getCurrentDebugScope, observeAgentEvent } from '../debug/telemetryBus.js';
import type { BuddyModelRuntime } from './modelFactory.js';

const EXPRESSION_TAG_RE = /^\[expr:(idle|listening|thinking|happy|surprised|comforting|sleepy)\]\s*/;

export interface CompanionAgentOptions {
  sessionId: string;
  systemPrompt: string;
  history: Array<{ role: 'user' | 'assistant'; content: string; timestamp: number }>;
  runtime: BuddyModelRuntime;
  tools?: AgentTool<any>[];
  /** Optional token budget override (primarily for tests). */
  historyBudgetTokens?: number;
}

export interface StreamTurnCallbacks {
  onExpression: (expression: CharacterExpression) => void;
  onTextDelta: (delta: string) => void;
}

export interface StreamTurnResult {
  fullText: string;
  expression: CharacterExpression;
  aborted: boolean;
}

/**
 * Wraps @mariozechner/pi-agent-core Agent for a single child × character session.
 * - Uses transformContext for sliding-window compaction
 * - Exposes native agent.abort() for instant tap-to-barge-in
 * - Reserves tools[] (TypeBox) for Phase 1b drawing & exploration card tools
 */
export class CompanionAgentSession {
  private readonly agent: Agent;

  constructor(options: CompanionAgentOptions) {
    const initialMessages: AgentMessage[] = options.history.map((m) =>
      m.role === 'user'
        ? {
            role: 'user',
            content: m.content,
            timestamp: m.timestamp,
          }
        : {
            role: 'assistant',
            content: [{ type: 'text', text: m.content }],
            api: options.runtime.model.api,
            provider: options.runtime.model.provider,
            model: options.runtime.model.id,
            usage: {
              input: 0,
              output: 0,
              cacheRead: 0,
              cacheWrite: 0,
              totalTokens: 0,
              cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
            },
            stopReason: 'stop',
            timestamp: m.timestamp,
          },
    );

    const tools = options.tools ?? [];

    this.agent = new Agent({
      sessionId: options.sessionId,
      initialState: {
        systemPrompt: options.systemPrompt,
        model: options.runtime.model,
        thinkingLevel: options.runtime.thinkingLevel,
        tools,
        messages: initialMessages,
      },
      streamFn: options.runtime.streamFn,
      getApiKey: options.runtime.getApiKey,
      transformContext: createTokenBudgetTransformContext({
        contextWindow: options.runtime.model.contextWindow,
        maxTokens: options.runtime.model.maxTokens,
        getSystemPrompt: () => this.agent.state.systemPrompt,
        toolCount: tools.length,
        softCapTokens: COMPANION_HISTORY_SOFT_CAP_TOKENS,
        budgetOverrideTokens: options.historyBudgetTokens,
      }),
    });
  }

  updateSystemPrompt(nextPrompt: string): void {
    this.agent.state.systemPrompt = nextPrompt;
  }

  get currentSystemPrompt(): string {
    return this.agent.state.systemPrompt;
  }

  abort(): void {
    this.agent.abort();
  }

  get isStreaming(): boolean {
    return this.agent.state.isStreaming;
  }

  async runTurn(userText: string, callbacks: StreamTurnCallbacks): Promise<StreamTurnResult> {
    let rawBuffer = '';
    let tagParsed = false;
    let detectedExpression: CharacterExpression = 'happy';
    let cleanEmitted = '';
    let wasAborted = false;

    const unsubscribe = this.agent.subscribe((event, signal) => {
      observeAgentEvent(event);
      if (signal.aborted) {
        wasAborted = true;
      }
      if (
        event.type === 'message_update' &&
        event.assistantMessageEvent.type === 'text_start'
      ) {
        // Reset expression-tag parser for each new assistant text block (e.g. after tool calls)
        rawBuffer = '';
        tagParsed = false;
      }
      if (event.type === 'message_update' && event.assistantMessageEvent.type === 'text_delta') {
        const delta = event.assistantMessageEvent.delta;
        if (!tagParsed) {
          rawBuffer += delta;
          const match = rawBuffer.match(EXPRESSION_TAG_RE);
          if (match) {
            detectedExpression = match[1] as CharacterExpression;
            tagParsed = true;
            const scope = getCurrentDebugScope();
            emitDebugEvent({
              type: 'companion.expression',
              traceId: scope?.turnTraceId ?? scope?.activeLlmTraceId,
              sessionId: scope?.sessionId,
              expression: detectedExpression,
            });
            callbacks.onExpression(detectedExpression);
            const remainder = rawBuffer.slice(match[0].length);
            if (remainder) {
              cleanEmitted += remainder;
              callbacks.onTextDelta(remainder);
            }
          } else if (rawBuffer.length >= 20 || !rawBuffer.startsWith('[')) {
            // Model didn't emit expression tag; flush buffer as normal text
            tagParsed = true;
            callbacks.onExpression(detectedExpression);
            cleanEmitted += rawBuffer;
            callbacks.onTextDelta(rawBuffer);
          }
        } else {
          cleanEmitted += delta;
          callbacks.onTextDelta(delta);
        }
      }
    });

    try {
      await this.agent.prompt(userText);
      // Flush any remaining short unparsed buffer
      if (!tagParsed && rawBuffer.length > 0) {
        const cleaned = rawBuffer.replace(EXPRESSION_TAG_RE, '');
        callbacks.onExpression(detectedExpression);
        if (cleaned) {
          cleanEmitted += cleaned;
          callbacks.onTextDelta(cleaned);
        }
      }
    } finally {
      unsubscribe();
    }

    const lastMsg = this.agent.state.messages[this.agent.state.messages.length - 1];
    if (!wasAborted && lastMsg?.role === 'assistant' && lastMsg.stopReason === 'error') {
      throw new Error('伙伴暂时无法回复，请稍后再试');
    }
    if (lastMsg && lastMsg.role === 'assistant' && lastMsg.stopReason === 'aborted') {
      wasAborted = true;
    }

    if (!wasAborted && !cleanEmitted.trim()) {
      throw new Error('伙伴没有返回有效内容，请稍后再试');
    }
    return {
      fullText: cleanEmitted.trim(),
      expression: detectedExpression,
      aborted: wasAborted,
    };
  }
}

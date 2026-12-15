import { Agent, type AgentMessage, type AgentTool } from '@mariozechner/pi-agent-core';
import type { CharacterExpression } from '@buddy/shared';
import type { BuddyModelRuntime } from './modelFactory.js';

const EXPRESSION_TAG_RE = /^\[expr:(idle|listening|thinking|happy|surprised|comforting|sleepy)\]\s*/;

export interface CompanionAgentOptions {
  sessionId: string;
  systemPrompt: string;
  history: Array<{ role: 'user' | 'assistant'; content: string; timestamp: number }>;
  runtime: BuddyModelRuntime;
  tools?: AgentTool<any>[];
  maxHistoryMessages?: number;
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
  private readonly maxHistoryMessages: number;

  constructor(options: CompanionAgentOptions) {
    this.maxHistoryMessages = options.maxHistoryMessages ?? 20;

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

    this.agent = new Agent({
      sessionId: options.sessionId,
      initialState: {
        systemPrompt: options.systemPrompt,
        model: options.runtime.model,
        thinkingLevel: 'off',
        tools: options.tools ?? [],
        messages: initialMessages,
      },
      streamFn: options.runtime.streamFn,
      getApiKey: options.runtime.getApiKey,
      transformContext: async (messages) => {
        if (messages.length <= this.maxHistoryMessages) {
          return messages;
        }
        return messages.slice(-this.maxHistoryMessages);
      },
    });
  }

  updateSystemPrompt(nextPrompt: string): void {
    this.agent.state.systemPrompt = nextPrompt;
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
      if (signal.aborted) {
        wasAborted = true;
      }
      if (event.type === 'message_update' && event.assistantMessageEvent.type === 'text_delta') {
        const delta = event.assistantMessageEvent.delta;
        if (!tagParsed) {
          rawBuffer += delta;
          const match = rawBuffer.match(EXPRESSION_TAG_RE);
          if (match) {
            detectedExpression = match[1] as CharacterExpression;
            tagParsed = true;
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
    if (lastMsg && lastMsg.role === 'assistant' && lastMsg.stopReason === 'aborted') {
      wasAborted = true;
    }

    return {
      fullText: cleanEmitted.trim(),
      expression: detectedExpression,
      aborted: wasAborted,
    };
  }
}

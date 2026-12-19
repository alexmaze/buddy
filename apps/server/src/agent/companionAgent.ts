import { Agent, type AgentMessage, type AgentTool } from '@mariozechner/pi-agent-core';
import { CharacterExpressionSchema, type CharacterExpression } from '@buddy/shared';
import {
  COMPANION_HISTORY_SOFT_CAP_TOKENS,
  createTokenBudgetTransformContext,
  pruneMessagesToTokenBudget,
} from './contextManager.js';
import { emitDebugEvent, getCurrentDebugScope, observeAgentEvent } from '../debug/telemetryBus.js';
import { SpokenText } from './spokenText.js';
import { waitForTurn } from './turnLifecycle.js';
import { boundedToolLoop } from './toolLoop.js';
import type { BuddyModelRuntime } from './modelFactory.js';

const EXPRESSION_TAG_RE = /^\s*\[expr:(idle|listening|thinking|happy|surprised|comforting|sleepy)\]\s*/;

export interface CompanionAgentOptions {
  sessionId: string;
  systemPrompt: string;
  history: Array<{
    role: 'user' | 'assistant';
    content: string;
    timestamp: number;
    expression?: string | null;
  }>;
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
  /** The voice controller commits only after playback and persistence succeed. */
  commit: () => void;
}

type TurnOptions = {
  systemPrompt: string;
  allowCanvas: boolean;
  allowExternal: boolean;
  fixedReply?: string;
  defaultExpression?: CharacterExpression;
  answeringInvitation?: boolean;
  review?: { accept(text: string): boolean; fallback: string };
};

/** Keep only committed dialogue between turns. Tool results, partial model output,
 * and subscriptions belong to a single run, including during a rapid barge-in. */
export class CompanionAgentSession {
  private active: Agent | null = null;
  private history: AgentMessage[];
  private generation = 0;

  constructor(private readonly options: CompanionAgentOptions) {
    this.history = options.history.map((m) =>
      m.role === 'user'
        ? { role: 'user', content: m.content, timestamp: m.timestamp }
        : this.assistantMessage(
            m.content,
            m.timestamp,
            CharacterExpressionSchema.safeParse(m.expression).data ?? 'idle',
          ),
    );
  }

  // Keep the protocol visible in model history only. Persisted text, captions
  // and speech remain separate from the expression metadata.
  private assistantMessage(
    text: string,
    timestamp: number,
    expression: CharacterExpression,
  ): AgentMessage {
    const { model } = this.options.runtime;
    return {
      role: 'assistant',
      content: [{ type: 'text', text: `[expr:${expression}]${text.replace(EXPRESSION_TAG_RE, '')}` }],
      api: model.api,
      provider: model.provider,
      model: model.id,
      usage: {
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 0,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
      stopReason: 'stop',
      timestamp,
    };
  }

  get currentSystemPrompt(): string | undefined {
    return this.active?.state.systemPrompt;
  }

  clearHistory(): void {
    this.history = [];
  }

  abort(): void {
    this.generation++;
    this.active?.abort();
    this.active = null;
  }

  async runTurn(
    userText: string,
    callbacks: StreamTurnCallbacks,
    turn?: TurnOptions,
  ): Promise<StreamTurnResult> {
    this.abort();
    if (turn?.fixedReply) {
      // Policy replies share playback and persistence but do not seed future model history.
      callbacks.onExpression('comforting');
      callbacks.onTextDelta(turn.fixedReply);
      return { fullText: turn.fixedReply, expression: 'comforting', aborted: false, commit() {} };
    }
    const generation = this.generation;
    const review = turn?.review;
    // For a protected turn, no unreviewed fragment may reach captions or TTS.
    // Ordinary turns keep the original low-latency streaming path.
    const stream = review ? { onTextDelta() {}, onExpression() {} } : callbacks;
    const started = Date.now();
    const { runtime, sessionId } = this.options;
    const systemPrompt = turn?.systemPrompt ?? this.options.systemPrompt;
    const tools = (this.options.tools ?? []).filter(
      (tool) => !turn || (tool.name === 'open_canvas' ? turn.allowCanvas : turn.allowExternal),
    );
    const agent = new Agent({
      sessionId,
      initialState: {
        systemPrompt,
        model: runtime.model,
        thinkingLevel: runtime.thinkingLevel,
        tools,
        // The quick reply belongs to the displayed opening, not the final
        // question from an earlier visit. Keep the history for subsequent turns.
        messages: turn?.answeringInvitation ? [] : [...this.history],
      },
      ...boundedToolLoop(runtime.streamFn, 'companion'),
      getApiKey: runtime.getApiKey,
      transformContext: createTokenBudgetTransformContext({
        contextWindow: runtime.model.contextWindow,
        maxTokens: runtime.model.maxTokens,
        getSystemPrompt: () => systemPrompt,
        toolCount: tools.length,
        softCapTokens: COMPANION_HISTORY_SOFT_CAP_TOKENS,
        budgetOverrideTokens: this.options.historyBudgetTokens,
      }),
    });
    this.active = agent;
    let expressionSent = false;
    let detectedExpression: CharacterExpression = turn?.defaultExpression ?? 'happy';
    let cleanEmitted = '';
    let wasAborted = false;

    function emitText(text: string) {
      if (!text) return;
      if (!expressionSent) {
        stream.onExpression(detectedExpression);
        expressionSent = true;
      }
      cleanEmitted += text;
      stream.onTextDelta(text);
    }
    const spoken = new SpokenText((expression) => {
      if (expressionSent) return;
      detectedExpression = expression;
      expressionSent = true;
      const scope = getCurrentDebugScope();
      emitDebugEvent({
        type: 'companion.expression',
        traceId: scope?.turnTraceId ?? scope?.activeLlmTraceId,
        sessionId: scope?.sessionId,
        expression,
      });
      stream.onExpression(expression);
    });
    const unsubscribe = agent.subscribe((event, signal) => {
      observeAgentEvent(event);
      if (signal.aborted || this.active !== agent) {
        wasAborted = true;
        return;
      }
      if (event.type !== 'message_update') return;
      const update = event.assistantMessageEvent;
      if (update.type === 'text_delta') emitText(spoken.push(update.delta));
      if (update.type === 'text_end') emitText(spoken.push('', true));
    });

    try {
      const work = agent.prompt(userText);
      await waitForTurn(work, agent.signal);
      if (generation !== this.generation) wasAborted = true;
      if (!wasAborted) emitText(spoken.push('', true));
    } catch (err) {
      if (!review) throw err;
      if (generation !== this.generation) wasAborted = true;
      cleanEmitted = '';
    } finally {
      unsubscribe();
      if (this.active === agent) this.active = null;
    }

    const lastMsg = agent.state.messages.at(-1);
    if (lastMsg?.role === 'assistant' && lastMsg.stopReason === 'aborted') wasAborted = true;
    const failed = lastMsg?.role !== 'assistant' || ['error', 'length'].includes(lastMsg.stopReason);
    if (!wasAborted && review) {
      if (failed || !review.accept(cleanEmitted.trim())) cleanEmitted = review.fallback;
      detectedExpression = 'comforting';
      callbacks.onExpression(detectedExpression);
      callbacks.onTextDelta(cleanEmitted);
    } else if (!wasAborted && failed) {
      throw new Error('伙伴暂时无法回复，请稍后再试');
    } else if (!wasAborted && !cleanEmitted.trim()) {
      throw new Error('伙伴没有返回有效内容，请稍后再试');
    }
    const fullText = cleanEmitted.trim();
    return {
      fullText,
      expression: detectedExpression,
      aborted: wasAborted,
      commit: () => {
        if (wasAborted || generation !== this.generation) return;
        this.generation++;
        this.history = pruneMessagesToTokenBudget(
          [
            ...this.history,
            { role: 'user', content: userText, timestamp: started },
            this.assistantMessage(fullText, Date.now(), detectedExpression),
          ],
          COMPANION_HISTORY_SOFT_CAP_TOKENS,
        ).messages;
      },
    };
  }
}

import crypto from 'node:crypto';
import { Agent, type AgentMessage } from '@mariozechner/pi-agent-core';
import type { ManagerMessageDTO } from '@buddy/shared';
import { eq } from 'drizzle-orm';
import type { BuddyDB } from '../db/client.js';
import { appConfigTable } from '../db/schema.js';
import { emitDebugEvent, getCurrentDebugScope } from '../debug/telemetryBus.js';
import type { BuddyModelRuntime } from './modelFactory.js';

export const COMPANION_HISTORY_SOFT_CAP_TOKENS = 12_000;
export const MANAGER_HISTORY_SOFT_CAP_TOKENS = 24_000;

const CJK_RE = /[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]/g;

/**
 * Lightweight zero-dependency token estimator tuned for mixed Chinese / English text.
 * CJK characters average ~0.67 tokens/char (~1.5 chars/token); Latin averages ~4 chars/token.
 */
export function estimateTextTokens(text: string): number {
  if (!text) return 0;
  const cjkMatches = text.match(CJK_RE);
  const cjkCount = cjkMatches ? cjkMatches.length : 0;
  const otherCount = Math.max(0, text.length - cjkCount);
  return Math.ceil(cjkCount / 1.5) + Math.ceil(otherCount / 4);
}

export function estimateMessageTokens(msg: AgentMessage): number {
  const baseOverhead = 6;
  if (msg.role === 'user') {
    if (typeof msg.content === 'string') {
      return baseOverhead + estimateTextTokens(msg.content);
    }
    if (Array.isArray(msg.content)) {
      let total = baseOverhead;
      for (const block of msg.content) {
        if (block.type === 'text') {
          total += estimateTextTokens(block.text);
        } else if (block.type === 'image') {
          total += 512;
        }
      }
      return total;
    }
    return baseOverhead;
  }

  if (msg.role === 'assistant') {
    let total = baseOverhead;
    if (Array.isArray(msg.content)) {
      for (const block of msg.content) {
        if (block.type === 'text') {
          total += estimateTextTokens(block.text);
        } else if (block.type === 'thinking') {
          total += estimateTextTokens(block.thinking);
        } else if (block.type === 'toolCall') {
          total += estimateTextTokens(block.name) + estimateTextTokens(JSON.stringify(block.arguments ?? {})) + 16;
        }
      }
    }
    return total;
  }

  if (msg.role === 'toolResult') {
    let total = baseOverhead + 8;
    if (Array.isArray(msg.content)) {
      for (const block of msg.content) {
        if (block.type === 'text') {
          total += estimateTextTokens(block.text);
        } else if (block.type === 'image') {
          total += 512;
        }
      }
    }
    return total;
  }

  return baseOverhead + estimateTextTokens(JSON.stringify(msg));
}

/**
 * Estimates total context tokens using the last AssistantMessage's real provider usage
 * when available, plus estimated tokens for any subsequent messages.
 */
export function estimateContextTokens(messages: AgentMessage[], systemPrompt = ''): number {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m && m.role === 'assistant' && m.usage) {
      const realTotal =
        m.usage.totalTokens > 0
          ? m.usage.totalTokens
          : m.usage.input + m.usage.output + m.usage.cacheRead + m.usage.cacheWrite;
      if (realTotal > 0) {
        let deltaTokens = 0;
        for (let j = i + 1; j < messages.length; j++) {
          deltaTokens += estimateMessageTokens(messages[j]!);
        }
        return realTotal + deltaTokens;
      }
    }
  }

  let total = estimateTextTokens(systemPrompt);
  for (const m of messages) {
    total += estimateMessageTokens(m);
  }
  return total;
}

export interface HistoryBudgetOptions {
  contextWindow: number;
  maxTokens: number;
  systemPrompt: string;
  toolCount?: number;
  softCapTokens: number;
}

/**
 * Computes the safe token budget for conversation history based on the model's contextWindow:
 * available = contextWindow - maxTokens - systemPromptTokens - toolOverhead - safetyMargin
 * historyBudget = min(floor(available * 0.7), softCapTokens)
 */
export function computeHistoryTokenBudget(options: HistoryBudgetOptions): number {
  const { contextWindow, maxTokens, systemPrompt, toolCount = 0, softCapTokens } = options;
  const systemTokens = estimateTextTokens(systemPrompt) + toolCount * 180;
  const safetyMargin = Math.max(512, Math.min(2048, Math.floor(contextWindow * 0.05)));
  const available = Math.max(512, contextWindow - maxTokens - systemTokens - safetyMargin);
  const proportional = Math.floor(available * 0.7);
  return Math.max(256, Math.min(proportional, softCapTokens));
}

/**
 * Groups AgentMessages into atomic units so an assistant toolCall and its subsequent
 * toolResult messages are NEVER split apart during pruning or compaction.
 */
export function groupAtomicMessages(messages: AgentMessage[]): AgentMessage[][] {
  const groups: AgentMessage[][] = [];
  for (const msg of messages) {
    if (msg.role === 'toolResult' && groups.length > 0) {
      groups[groups.length - 1]!.push(msg);
    } else {
      groups.push([msg]);
    }
  }
  return groups;
}

export interface PruneResult {
  messages: AgentMessage[];
  prunedCount: number;
  estimatedTokens: number;
}

/**
 * Prunes oldest atomic message groups until the remaining history fits within `budgetTokens`.
 * Always preserves at least the newest atomic group so active turns are never dropped.
 */
export function pruneMessagesToTokenBudget(
  messages: AgentMessage[],
  budgetTokens: number,
): PruneResult {
  if (messages.length === 0) {
    return { messages: [], prunedCount: 0, estimatedTokens: 0 };
  }

  const groups = groupAtomicMessages(messages);
  const groupTokens = groups.map((g) => g.reduce((sum, m) => sum + estimateMessageTokens(m), 0));

  let totalTokens = 0;
  let startGroupIdx = groups.length - 1;

  // Always include the newest group
  totalTokens = groupTokens[startGroupIdx] ?? 0;

  for (let i = groups.length - 2; i >= 0; i--) {
    const candidate = groupTokens[i] ?? 0;
    if (totalTokens + candidate > budgetTokens) {
      break;
    }
    totalTokens += candidate;
    startGroupIdx = i;
  }

  const keptGroups = groups.slice(startGroupIdx);
  const kept = keptGroups.flat();
  return {
    messages: kept,
    prunedCount: messages.length - kept.length,
    estimatedTokens: totalTokens,
  };
}

/**
 * Creates a pi-agent-core `transformContext` hook that automatically prunes
 * conversation history according to the active model's `contextWindow` and `softCapTokens`.
 */
export function createTokenBudgetTransformContext(options: {
  contextWindow: number;
  maxTokens: number;
  getSystemPrompt: () => string;
  toolCount?: number;
  softCapTokens?: number;
  budgetOverrideTokens?: number;
}): (messages: AgentMessage[], signal?: AbortSignal) => Promise<AgentMessage[]> {
  return async (messages) => {
    try {
      const budget =
        options.budgetOverrideTokens ??
        computeHistoryTokenBudget({
          contextWindow: options.contextWindow,
          maxTokens: options.maxTokens,
          systemPrompt: options.getSystemPrompt(),
          toolCount: options.toolCount ?? 0,
          softCapTokens: options.softCapTokens ?? COMPANION_HISTORY_SOFT_CAP_TOKENS,
        });

      const { messages: pruned, prunedCount } = pruneMessagesToTokenBudget(messages, budget);
      const scope = getCurrentDebugScope();
      emitDebugEvent({
        type: 'context.pruned',
        traceId: scope?.activeLlmTraceId ?? scope?.turnTraceId,
        sessionId: scope?.sessionId,
        budgetTokens: budget,
        beforeCount: messages.length,
        afterCount: pruned.length,
        prunedCount,
      });
      return pruned;
    } catch {
      // pi-agent-core contract: transformContext must never throw
      return messages;
    }
  };
}

// ==========================================
// Manager AI Auto-Compaction & Persistent Checkpoint
// ==========================================

export interface ManagerCompactionCheckpoint {
  summaryText: string;
  compactedThroughMessageId: string;
  compactedThroughCreatedAt: string;
  updatedAt: string;
}

function managerCompactionDbKey(childId: string): string {
  return `manager_compaction_${childId}`;
}

export function getManagerCompactionCheckpoint(
  db: BuddyDB,
  childId: string,
): ManagerCompactionCheckpoint | null {
  const row = db
    .select()
    .from(appConfigTable)
    .where(eq(appConfigTable.key, managerCompactionDbKey(childId)))
    .get();
  if (!row) return null;
  try {
    const parsed = JSON.parse(row.value) as Partial<ManagerCompactionCheckpoint>;
    if (
      typeof parsed.summaryText === 'string' &&
      typeof parsed.compactedThroughMessageId === 'string' &&
      typeof parsed.compactedThroughCreatedAt === 'string'
    ) {
      return {
        summaryText: parsed.summaryText,
        compactedThroughMessageId: parsed.compactedThroughMessageId,
        compactedThroughCreatedAt: parsed.compactedThroughCreatedAt,
        updatedAt: parsed.updatedAt ?? row.updatedAt,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function saveManagerCompactionCheckpoint(
  db: BuddyDB,
  childId: string,
  checkpoint: ManagerCompactionCheckpoint,
): void {
  const key = managerCompactionDbKey(childId);
  db.insert(appConfigTable)
    .values({
      key,
      value: JSON.stringify(checkpoint),
      updatedAt: checkpoint.updatedAt,
    })
    .onConflictDoUpdate({
      target: appConfigTable.key,
      set: {
        value: JSON.stringify(checkpoint),
        updatedAt: checkpoint.updatedAt,
      },
    })
    .run();
}

export function clearManagerCompactionCheckpoint(db: BuddyDB, childId: string): void {
  db.delete(appConfigTable)
    .where(eq(appConfigTable.key, managerCompactionDbKey(childId)))
    .run();
}

const COMPACTION_SYSTEM_PROMPT = `你是「家长管理者 AI 对话压缩器」。
请将历史对话与既有摘要合并提炼为一段简洁、结构化的中文背景摘要（300字以内），重点保留：
1. 家长关注的核心教育/情绪/习惯议题及孩子的关键背景事实；
2. 涉及的具体角色名称，以及已讨论、创建、修改或归档的悄悄话引导目标；
3. 尚未完结的待跟进事项与家长的明确偏好。
只输出纯文本摘要，不要加寒暄、推测或 Markdown 代码块。`;

async function summarizeManagerTurns(
  compactorRuntime: BuddyModelRuntime,
  previousSummary: string | null,
  turns: ManagerMessageDTO[],
): Promise<string> {
  if (compactorRuntime.mode === 'mock') {
    const parentHighlights = turns
      .filter((t) => t.role === 'parent')
      .map((t) => t.content.slice(0, 30))
      .slice(-4);
    const prefix = previousSummary ? `${previousSummary.slice(0, 120)}；` : '';
    return `${prefix}历史共压缩 ${turns.length} 条对话，家长主要关注：${parentHighlights.join('、') || '孩子日常成长与引导'}。`;
  }

  const transcript = turns
    .map((m) => `${m.role === 'parent' ? '家长' : '管理者AI'}: ${m.content}`)
    .join('\n');

  const prompt = previousSummary
    ? `【既有历史摘要】\n${previousSummary}\n\n【需要并入摘要的新增较早对话】\n${transcript}`
    : `【需要压缩的历史对话】\n${transcript}`;

  let output = '';
  const compactor = new Agent({
    sessionId: `compact_mgr_${crypto.randomUUID()}`,
    initialState: {
      systemPrompt: COMPACTION_SYSTEM_PROMPT,
      model: compactorRuntime.model,
      thinkingLevel: compactorRuntime.thinkingLevel,
      tools: [],
      messages: [],
    },
    streamFn: compactorRuntime.streamFn,
    getApiKey: compactorRuntime.getApiKey,
  });

  const unsub = compactor.subscribe((ev) => {
    if (ev.type === 'message_update' && ev.assistantMessageEvent.type === 'text_delta') {
      output += ev.assistantMessageEvent.delta;
    }
  });

  try {
    await compactor.prompt(prompt);
  } catch {
    const fallbackHighlights = turns
      .filter((t) => t.role === 'parent')
      .map((t) => t.content.slice(0, 24))
      .slice(-3)
      .join('、');
    return `${previousSummary ? `${previousSummary}；` : ''}较早讨论了：${fallbackHighlights || '孩子成长情况'}。`;
  } finally {
    unsub();
  }

  return output.trim() || previousSummary || '家长与管理者 AI 讨论了孩子近期成长与引导安排。';
}

export interface ManagerCompactionResult {
  summaryText: string | null;
  keptMessages: ManagerMessageDTO[];
  compacted: boolean;
  budgetTokens: number;
}

/**
 * Automatically manages Manager AI history against the manager model's contextWindow:
 * - Reuses any persisted compaction checkpoint so older turns aren't re-summarized every HTTP turn
 * - When incremental messages exceed the token budget, compacts older turns using `compactorRuntime`
 *   (post_session slot) and persists a new checkpoint while keeping raw `manager_messages` intact.
 */
export async function prepareManagerContext(options: {
  db: BuddyDB;
  childId: string;
  allPriorMessages: ManagerMessageDTO[];
  contextWindow: number;
  maxTokens: number;
  systemPrompt: string;
  toolCount: number;
  compactorRuntime: BuddyModelRuntime;
  budgetOverrideTokens?: number;
}): Promise<ManagerCompactionResult> {
  const {
    db,
    childId,
    allPriorMessages,
    contextWindow,
    maxTokens,
    systemPrompt,
    toolCount,
    compactorRuntime,
    budgetOverrideTokens,
  } = options;

  const budgetTokens =
    budgetOverrideTokens ??
    computeHistoryTokenBudget({
      contextWindow,
      maxTokens,
      systemPrompt,
      toolCount,
      softCapTokens: MANAGER_HISTORY_SOFT_CAP_TOKENS,
    });

  const checkpoint = getManagerCompactionCheckpoint(db, childId);

  // Filter to messages strictly after the checkpoint boundary
  let incremental = allPriorMessages;
  if (checkpoint) {
    const boundaryIdx = allPriorMessages.findIndex(
      (m) => m.id === checkpoint.compactedThroughMessageId,
    );
    if (boundaryIdx >= 0) {
      incremental = allPriorMessages.slice(boundaryIdx + 1);
    } else {
      incremental = allPriorMessages.filter(
        (m) => m.createdAt > checkpoint.compactedThroughCreatedAt,
      );
    }
  }

  const summaryTokens = checkpoint ? estimateTextTokens(checkpoint.summaryText) + 24 : 0;
  const incrementalTokens = incremental.reduce(
    (sum, m) => sum + 6 + estimateTextTokens(m.content),
    0,
  );

  if (summaryTokens + incrementalTokens <= budgetTokens || incremental.length < 4) {
    emitDebugEvent({
      type: 'context.compacted',
      sessionId: `mgr_${childId}`,
      budgetTokens,
      compacted: false,
      keptCount: incremental.length,
    });
    return {
      summaryText: checkpoint?.summaryText ?? null,
      keptMessages: incremental,
      compacted: false,
      budgetTokens,
    };
  }

  // Keep the most recent turns within ~45% of the history budget (at least the last 2 messages)
  const keepRecentBudget = Math.max(128, Math.floor(budgetTokens * 0.45));
  let keptTokens = 0;
  let splitIdx = incremental.length - 2;
  for (let i = incremental.length - 1; i >= 0; i--) {
    const t = 6 + estimateTextTokens(incremental[i]!.content);
    if (i < incremental.length - 2 && keptTokens + t > keepRecentBudget) {
      break;
    }
    keptTokens += t;
    splitIdx = i;
  }

  // Ensure we summarize at least 2 messages
  if (splitIdx < 2) {
    splitIdx = Math.min(2, incremental.length - 2);
  }

  const toSummarize = incremental.slice(0, splitIdx);
  const keptMessages = incremental.slice(splitIdx);
  const lastSummarized = toSummarize[toSummarize.length - 1]!;

  const nextSummary = await summarizeManagerTurns(
    compactorRuntime,
    checkpoint?.summaryText ?? null,
    toSummarize,
  );

  saveManagerCompactionCheckpoint(db, childId, {
    summaryText: nextSummary,
    compactedThroughMessageId: lastSummarized.id,
    compactedThroughCreatedAt: lastSummarized.createdAt,
    updatedAt: new Date().toISOString(),
  });

  emitDebugEvent({
    type: 'context.compacted',
    sessionId: `mgr_${childId}`,
    budgetTokens,
    compacted: true,
    keptCount: keptMessages.length,
  });

  return {
    summaryText: nextSummary,
    keptMessages,
    compacted: true,
    budgetTokens,
  };
}

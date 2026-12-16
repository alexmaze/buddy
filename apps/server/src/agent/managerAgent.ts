import crypto from 'node:crypto';
import { Agent, type AgentTool } from '@mariozechner/pi-agent-core';
import { Type } from '@mariozechner/pi-ai';
import type { ManagerMessageDTO, ManagerToolActionDTO } from '@buddy/shared';
import { asc, desc, eq } from 'drizzle-orm';
import {
  clearManagerCompactionCheckpoint,
  createTokenBudgetTransformContext,
  MANAGER_HISTORY_SOFT_CAP_TOKENS,
  prepareManagerContext,
} from './contextManager.js';
import type { BuddyModelRuntime } from './modelFactory.js';
import { observeAgentEvent, runWithDebugScope } from '../debug/telemetryBus.js';
import type { BuddyDB } from '../db/client.js';
import {
  charactersTable,
  childCharacterRelationsTable,
  childrenTable,
  explorationCardsTable,
  managerMessagesTable,
  sessionsTable,
} from '../db/schema.js';
import {
  createWhisper,
  listWhispersForChild,
  updateWhisper,
} from '../services/whisperService.js';

const MANAGER_SYSTEM_PROMPT = `你是「角色管理者 AI」——面向家长的幕后成长管家（你面对的是家长，不是孩子）。

核心职责：
1. 帮家长了解孩子近期的情绪变化、科普兴趣点、各角色互动亲密度和探索成果（严格保护孩子的树洞信任感，不泄露未告警的原始逐字聊天记录）。
2. 当家长用自然语言表达引导希望（例如“让奥特曼这周多鼓励他克服怕黑”或“大家最近多夸夸他按时写作业”）时，直接调用 create_whisper 工具创建对应悄悄话，立刻生效并告知家长；也可以查询（list_whispers）或归档关闭（archive_whisper）悄悄话。
3. 回答要温暖、专业、简明有条理，用中文与家长沟通。`;

export function listManagerMessages(db: BuddyDB, childId: string): ManagerMessageDTO[] {
  const rows = db
    .select()
    .from(managerMessagesTable)
    .where(eq(managerMessagesTable.childId, childId))
    .orderBy(asc(managerMessagesTable.createdAt))
    .all();

  return rows.map((r) => {
    let toolActions: ManagerToolActionDTO[] = [];
    try {
      const parsed = JSON.parse(r.toolSummaryJson);
      if (Array.isArray(parsed)) toolActions = parsed;
    } catch {
      // ignore
    }
    return {
      id: r.id,
      childId: r.childId,
      role: r.role as 'parent' | 'manager',
      content: r.content,
      toolActions,
      createdAt: r.createdAt,
    };
  });
}

export function clearManagerMessages(db: BuddyDB, childId: string): void {
  db.delete(managerMessagesTable).where(eq(managerMessagesTable.childId, childId)).run();
  clearManagerCompactionCheckpoint(db, childId);
}

function buildChildOverviewSnapshot(db: BuddyDB, childId: string) {
  const child = db.select().from(childrenTable).where(eq(childrenTable.id, childId)).get();
  const characters = db.select().from(charactersTable).all();
  const charMap = new Map(characters.map((c) => [c.id, c.name]));

  const relations = db
    .select()
    .from(childCharacterRelationsTable)
    .where(eq(childCharacterRelationsTable.childId, childId))
    .all()
    .map((r) => ({
      characterId: r.characterId,
      characterName: charMap.get(r.characterId) ?? r.characterId,
      hasMet: r.hasMet,
      relationshipStage: r.relationshipStage,
      sessionCount: r.sessionCount,
      effectiveTurns: r.effectiveTurns,
    }));

  const recentSessions = db
    .select()
    .from(sessionsTable)
    .where(eq(sessionsTable.childId, childId))
    .orderBy(desc(sessionsTable.startedAt))
    .limit(10)
    .all()
    .map((s) => ({
      date: s.startedAt.slice(0, 10),
      characterName: charMap.get(s.characterId) ?? s.characterId,
      emotionLabel: s.emotionLabel,
      summaryText: s.summaryText,
      safetyLevel: s.safetyLevel,
    }));

  const cards = db
    .select({
      id: explorationCardsTable.id,
      title: explorationCardsTable.title,
      characterId: explorationCardsTable.characterId,
      createdAt: explorationCardsTable.createdAt,
    })
    .from(explorationCardsTable)
    .where(eq(explorationCardsTable.childId, childId))
    .orderBy(desc(explorationCardsTable.createdAt))
    .limit(10)
    .all()
    .map((c) => ({
      title: c.title,
      characterName: charMap.get(c.characterId) ?? c.characterId,
      date: c.createdAt.slice(0, 10),
    }));

  return {
    childName: child?.name ?? '孩子',
    ageGroup: child?.ageGroup ?? '7yo',
    availableCharacters: characters.map((c) => ({ id: c.id, name: c.name, isActive: c.isActive })),
    relations,
    recentSummaries: recentSessions,
    recentExplorationCards: cards,
  };
}

/**
 * Runs a single turn with the isolated Parent <-> Character Manager AI.
 * Messages are stored strictly in `manager_messages` and NEVER touch character memory.
 */
export async function runManagerChatTurn(
  db: BuddyDB,
  runtime: BuddyModelRuntime,
  childId: string,
  parentText: string,
  compactorRuntime?: BuddyModelRuntime,
): Promise<{ userMessage: ManagerMessageDTO; replyMessage: ManagerMessageDTO }> {
  const cleaned = parentText.trim();
  const nowIso = new Date().toISOString();

  const userMsgId = `mmsg_${crypto.randomUUID()}`;
  db.insert(managerMessagesTable)
    .values({
      id: userMsgId,
      childId,
      role: 'parent',
      content: cleaned,
      toolSummaryJson: '[]',
      createdAt: nowIso,
    })
    .run();

  const toolActions: ManagerToolActionDTO[] = [];

  // Zero-key mock mode deterministic handler so offline dev & tests work smoothly
  if (runtime.mode === 'mock') {
    const characters = db.select().from(charactersTable).all();
    let replyContent = '';

    if (cleaned.includes('鼓励') || cleaned.includes('安排') || cleaned.includes('悄悄话') || cleaned.includes('提醒')) {
      const matchedChar = characters.find((c) => cleaned.includes(c.name));
      const created = createWhisper(db, {
        childId,
        scope: matchedChar ? 'character' : 'global',
        characterId: matchedChar?.id ?? null,
        goal: cleaned,
      });
      toolActions.push({
        tool: 'create_whisper',
        summary: matchedChar
          ? `已创建定向悄悄话（${matchedChar.name}）：${created.goal}`
          : `已创建全局悄悄话：${created.goal}`,
      });
      replyContent = matchedChar
        ? `明白！我已经帮您给「${matchedChar.name}」安排好了定向悄悄话，后续聊天中会在自然契机温和引导，您可以随时在「悄悄话」看板查看孩子反应或调整。`
        : `明白！我已经帮您创建了一条全局悄悄话，各位伙伴在自然聊到相关话题时都会轻柔留意，您也可以随时在「悄悄话」看板编辑或归档。`;
    } else if (cleaned.includes('归档') || cleaned.includes('关闭')) {
      const active = listWhispersForChild(db, childId).find((w) => w.status === 'active');
      if (active) {
        updateWhisper(db, active.id, { status: 'completed' });
        toolActions.push({
          tool: 'archive_whisper',
          summary: `已归档悄悄话：${active.goal}`,
        });
        replyContent = `已帮您归档悄悄话「${active.goal}」。`;
      } else {
        replyContent = '当前没有进行中的悄悄话需要归档。';
      }
    } else {
      const overview = buildChildOverviewSnapshot(db, childId);
      const whispers = listWhispersForChild(db, childId).filter((w) => w.status === 'active');
      toolActions.push({
        tool: 'get_child_overview',
        summary: `已汇总 ${overview.recentSummaries.length} 条近期摘要与 ${whispers.length} 条活跃悄悄话`,
      });
      replyContent = `${overview.childName}近期共有 ${overview.recentSummaries.length} 次互动摘要、${overview.recentExplorationCards.length} 张探索卡片，当前有 ${whispers.length} 条进行中的悄悄话。如需安排新的引导目标，直接告诉我即可。`;
    }

    const replyId = `mmsg_${crypto.randomUUID()}`;
    const replyTime = new Date().toISOString();
    db.insert(managerMessagesTable)
      .values({
        id: replyId,
        childId,
        role: 'manager',
        content: replyContent,
        toolSummaryJson: JSON.stringify(toolActions),
        createdAt: replyTime,
      })
      .run();

    return {
      userMessage: {
        id: userMsgId,
        childId,
        role: 'parent',
        content: cleaned,
        toolActions: [],
        createdAt: nowIso,
      },
      replyMessage: {
        id: replyId,
        childId,
        role: 'manager',
        content: replyContent,
        toolActions,
        createdAt: replyTime,
      },
    };
  }

  // Real LLM mode with pi-agent-core TypeBox tools
  const tools: AgentTool<any>[] = [
    {
      name: 'get_child_overview',
      label: '获取孩子近期成长概览',
      description: '查询孩子近期的情绪摘要、各角色关系阶段、探索卡片和可用角色列表（不含未告警原始原话）。',
      parameters: Type.Object({}),
      execute: async () => {
        const overview = buildChildOverviewSnapshot(db, childId);
        toolActions.push({
          tool: 'get_child_overview',
          summary: `已查询 ${overview.childName} 的成长概览`,
        });
        return {
          content: [{ type: 'text', text: JSON.stringify(overview) }],
          details: overview,
        };
      },
    },
    {
      name: 'list_whispers',
      label: '查询悄悄话列表',
      description: '查看当前孩子所有活跃、已归档或已到期的悄悄话及其孩子反应记录。',
      parameters: Type.Object({}),
      execute: async () => {
        const list = listWhispersForChild(db, childId);
        toolActions.push({
          tool: 'list_whispers',
          summary: `已查询 ${list.length} 条悄悄话`,
        });
        return {
          content: [{ type: 'text', text: JSON.stringify(list) }],
          details: list,
        };
      },
    },
    {
      name: 'create_whisper',
      label: '创建悄悄话',
      description: '为孩子直接创建一条立即生效的全局或定向角色悄悄话。',
      parameters: Type.Object({
        scope: Type.Union([Type.Literal('global'), Type.Literal('character')]),
        characterName: Type.Optional(
          Type.String({ description: '若 scope 为 character，填入目标角色名称（如 奥特曼）' }),
        ),
        goal: Type.String({ description: '软性引导目标内容' }),
        expiresInDays: Type.Optional(
          Type.Number({ description: '可选有效期天数，例如 7 表示一周后自动结束' }),
        ),
      }),
      execute: async (_toolCallId, rawParams) => {
        const params = rawParams as {
          scope: 'global' | 'character';
          characterName?: string;
          goal: string;
          expiresInDays?: number;
        };
        let characterId: string | null = null;
        let matchedName: string | null = null;
        if (params.scope === 'character' && params.characterName) {
          const allChars = db.select().from(charactersTable).all();
          const found = allChars.find(
            (c) => c.name === params.characterName || c.name.includes(params.characterName!),
          );
          if (found) {
            characterId = found.id;
            matchedName = found.name;
          }
        }
        const expiresAt = params.expiresInDays
          ? new Date(Date.now() + params.expiresInDays * 86_400_000).toISOString()
          : null;
        const created = createWhisper(db, {
          childId,
          scope: characterId ? 'character' : 'global',
          characterId,
          goal: params.goal,
          expiresAt,
        });
        toolActions.push({
          tool: 'create_whisper',
          summary: matchedName
            ? `已创建定向悄悄话（${matchedName}）：${created.goal}`
            : `已创建全局悄悄话：${created.goal}`,
        });
        return {
          content: [{ type: 'text', text: JSON.stringify(created) }],
          details: created,
        };
      },
    },
    {
      name: 'archive_whisper',
      label: '归档悄悄话',
      description: '将指定 ID 的悄悄话标记为已完成并归档。',
      parameters: Type.Object({
        whisperId: Type.String({ description: '悄悄话 ID' }),
      }),
      execute: async (_toolCallId, rawParams) => {
        const params = rawParams as { whisperId: string };
        const updated = updateWhisper(db, params.whisperId, { status: 'completed' });
        if (!updated) {
          return {
            content: [{ type: 'text', text: JSON.stringify({ error: 'NOT_FOUND' }) }],
            details: { error: 'NOT_FOUND' },
          };
        }
        toolActions.push({
          tool: 'archive_whisper',
          summary: `已归档悄悄话：${updated.goal}`,
        });
        return {
          content: [{ type: 'text', text: JSON.stringify(updated) }],
          details: updated,
        };
      },
    },
  ];

  // Load all prior manager history (excluding the just-inserted user message)
  // and automatically compact older turns when exceeding the model's token budget.
  const allPrior = listManagerMessages(db, childId).slice(0, -1);
  const compactedCtx = await prepareManagerContext({
    db,
    childId,
    allPriorMessages: allPrior,
    contextWindow: runtime.model.contextWindow,
    maxTokens: runtime.model.maxTokens,
    systemPrompt: MANAGER_SYSTEM_PROMPT,
    toolCount: tools.length,
    compactorRuntime: compactorRuntime ?? runtime,
  });

  const effectiveSystemPrompt = compactedCtx.summaryText
    ? `${MANAGER_SYSTEM_PROMPT}\n\n【较早历史对话压缩摘要】\n${compactedCtx.summaryText}`
    : MANAGER_SYSTEM_PROMPT;

  const initialMessages = compactedCtx.keptMessages.map((m) =>
    m.role === 'parent'
      ? {
          role: 'user' as const,
          content: m.content,
          timestamp: new Date(m.createdAt).getTime(),
        }
      : {
          role: 'assistant' as const,
          content: [{ type: 'text' as const, text: m.content }],
          api: runtime.model.api,
          provider: runtime.model.provider,
          model: runtime.model.id,
          usage: {
            input: 0,
            output: 0,
            cacheRead: 0,
            cacheWrite: 0,
            totalTokens: 0,
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
          },
          stopReason: 'stop' as const,
          timestamp: new Date(m.createdAt).getTime(),
        },
  );

  let replyContent = '';
  const manager = new Agent({
    sessionId: `mgr_${childId}`,
    initialState: {
      systemPrompt: effectiveSystemPrompt,
      model: runtime.model,
      thinkingLevel: runtime.thinkingLevel,
      tools,
      messages: initialMessages,
    },
    streamFn: runtime.streamFn,
    getApiKey: runtime.getApiKey,
    transformContext: createTokenBudgetTransformContext({
      contextWindow: runtime.model.contextWindow,
      maxTokens: runtime.model.maxTokens,
      getSystemPrompt: () => effectiveSystemPrompt,
      toolCount: tools.length,
      softCapTokens: MANAGER_HISTORY_SOFT_CAP_TOKENS,
    }),
  });

  const unsub = manager.subscribe((ev) => {
    observeAgentEvent(ev);
    if (ev.type === 'message_update' && ev.assistantMessageEvent.type === 'text_delta') {
      replyContent += ev.assistantMessageEvent.delta;
    }
  });

  try {
    await runWithDebugScope({ sessionId: `mgr_${childId}`, slotHint: 'manager' }, () =>
      manager.prompt(cleaned),
    );
  } finally {
    unsub();
  }

  const finalText = replyContent.trim() || '好的，我已为您处理完成。';
  const replyId = `mmsg_${crypto.randomUUID()}`;
  const replyTime = new Date().toISOString();

  db.insert(managerMessagesTable)
    .values({
      id: replyId,
      childId,
      role: 'manager',
      content: finalText,
      toolSummaryJson: JSON.stringify(toolActions),
      createdAt: replyTime,
    })
    .run();

  return {
    userMessage: {
      id: userMsgId,
      childId,
      role: 'parent',
      content: cleaned,
      toolActions: [],
      createdAt: nowIso,
    },
    replyMessage: {
      id: replyId,
      childId,
      role: 'manager',
      content: finalText,
      toolActions,
      createdAt: replyTime,
    },
  };
}

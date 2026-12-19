import { boundedToolLoop } from './toolLoop.js';
import crypto from 'node:crypto';
import { Agent, type AgentTool } from '@mariozechner/pi-agent-core';
import { Type } from '@mariozechner/pi-ai';
import type {
  CharacterLore,
  ManagerMessageDTO,
  ManagerToolActionDTO,
  PeerRelation,
} from '@buddy/shared';
import { and, asc, desc, eq, gt, lt, ne, or, count, inArray } from 'drizzle-orm';
import {
  clearManagerCompactionCheckpoint,
  getManagerCompactionCheckpoint,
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
  safetyAlertsTable,
  sessionsTable,
} from '../db/schema.js';
import {
  buildManagerEnvironmentSection,
  formatDateInTimeZone,
  getFamilyTimeZone,
} from '../services/environmentContext.js';
import { getGuardrailStatus } from '../services/guardrailService.js';
import { createWhisper, listWhispersForChild, updateWhisper } from '../services/whisperService.js';
import { decodeCursor, encodeCursor, parseLimit } from '../routes/pagination.js';

const MANAGER_SYSTEM_PROMPT = `你是「角色管理者 AI」——面向家长的幕后成长管家（你沟通的对象是家长，不是孩子）。

核心职责与行为准则：
1. 【数据核实优先】：当家长询问孩子近期情绪变化、科普兴趣、各角色互动与人设、悄悄话进展、安全告警或防沉迷时长状态时，按需调用对应只读工具（get_child_overview、list_characters、get_character_detail、list_whispers、list_safety_alerts、get_child_settings）查询真实数据后再作答，绝不凭空编造。
2. 【隐私与数据范围】只提供概括性的主题、情绪趋势与安全提醒，不复述或推测孩子原话，不提供逐字记录、调试入口或查看方法。只使用工具返回的事实。sessionCount 和 effectiveTurns 仅表示已复盘部分。unreviewedSessions 表示已有互动尚无摘要，不推断未互动，不猜测未复盘内容。
3. 【悄悄话自动软化润色】：
   - 当家长表达引导诉求（例如“让奥特曼催他赶紧写作业别磨蹭”“大家这周多提醒他早点睡”）时，若涉及指定角色且不确定准确名称，可先调用 list_characters 核对。
   - 调用 create_whisper 前，请自动将家长直白或偏说教的指令**润色转化为非说教、正向、孩子易接受的软性引导目标**（例如把“催他写作业别磨蹭”润色为“在聊到学习或时间安排时，自然鼓励孩子体验专注完成任务后的成就感，建立先完成再痛快玩的节奏”），然后直接创建使其立刻生效。
   - 创建后在回复中**清晰列出润色后的悄悄话内容**（及作用范围/有效期），告知家长随时可以继续微调（update_whisper）或归档关闭（archive_whisper）。
4. 【高敏告警专业克制沟通】：解读 attention 或 high_risk 告警时，保持客观、温和与支持性，不制造恐慌也不轻描淡写；结合告警背景给出具体可落地的家庭沟通建议，并清晰提醒 AI 仅作日常陪伴观察辅助，不能替代专业心理咨询或医疗诊断。
5. 【表达风格】：专业、温暖、简明有条理，善用 Markdown（标题、列表、加粗、表格）呈现结构化信息，用中文与家长沟通。`;

function mapManagerMessageRow(r: typeof managerMessagesTable.$inferSelect): ManagerMessageDTO {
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
}

export function listManagerMessages(db: BuddyDB, childId: string): ManagerMessageDTO[] {
  const rows = db
    .select()
    .from(managerMessagesTable)
    .where(eq(managerMessagesTable.childId, childId))
    .orderBy(asc(managerMessagesTable.createdAt), asc(managerMessagesTable.id))
    .all();

  return rows.map(mapManagerMessageRow);
}

/**
 * Reverse cursor-paginated listing of manager messages.
 * Returns up to `limit` messages in chronological order (oldest -> newest),
 * with `nextCursor` pointing to the oldest returned message for loading earlier history.
 */
export function listManagerMessagesPage(
  db: BuddyDB,
  childId: string,
  options?: { limit?: unknown; before?: unknown },
): { messages: ManagerMessageDTO[]; hasMore: boolean; nextCursor: string | null } {
  const limit = parseLimit(options?.limit, 30, 100);
  const cursor = decodeCursor(options?.before);

  const baseCond = eq(managerMessagesTable.childId, childId);
  const whereCond = cursor
    ? and(
        baseCond,
        or(
          lt(managerMessagesTable.createdAt, cursor.ts),
          and(
            eq(managerMessagesTable.createdAt, cursor.ts),
            lt(managerMessagesTable.id, cursor.id),
          ),
        ),
      )
    : baseCond;

  const descRows = db
    .select()
    .from(managerMessagesTable)
    .where(whereCond)
    .orderBy(desc(managerMessagesTable.createdAt), desc(managerMessagesTable.id))
    .limit(limit + 1)
    .all();

  const hasMore = descRows.length > limit;
  const pageDesc = hasMore ? descRows.slice(0, limit) : descRows;
  const chronological = pageDesc.reverse();
  const oldest = chronological[0];
  const nextCursor = hasMore && oldest ? encodeCursor(oldest.createdAt, oldest.id) : null;

  return {
    messages: chronological.map(mapManagerMessageRow),
    hasMore,
    nextCursor,
  };
}

export function clearManagerMessages(db: BuddyDB, childId: string): void {
  db.delete(managerMessagesTable).where(eq(managerMessagesTable.childId, childId)).run();
  clearManagerCompactionCheckpoint(db, childId);
}

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function unreviewedCounts(db: BuddyDB, childId: string) {
  const rows = db.select({ id: sessionsTable.characterId, n: count() }).from(sessionsTable)
    .where(and(eq(sessionsTable.childId, childId),
      inArray(sessionsTable.status, ['pending', 'summarizing', 'failed'])))
    .groupBy(sessionsTable.characterId).all();
  return new Map(rows.map((row) => [row.id, row.n]));
}

function buildCharactersListSnapshot(db: BuddyDB, childId: string) {
  const characters = db
    .select()
    .from(charactersTable)
    .orderBy(asc(charactersTable.createdAt))
    .all();
  const relations = db
    .select()
    .from(childCharacterRelationsTable)
    .where(eq(childCharacterRelationsTable.childId, childId))
    .all();
  const unreviewed = unreviewedCounts(db, childId);
  const relMap = new Map(relations.map((r) => [r.characterId, r]));

  return characters.map((c) => {
    const lore = safeJsonParse<Partial<CharacterLore>>(c.loreJson, {});
    const rel = relMap.get(c.id);
    return {
      id: c.id,
      slug: c.slug,
      name: c.name,
      isActive: c.isActive,
      identity: lore.identity ?? '',
      personality: lore.personality ?? [],
      favoriteTopics: lore.favoriteTopics ?? [],
      voiceProvider: c.voiceProvider,
      voiceId: c.voiceId,
      unreviewedSessions: unreviewed.get(c.id) ?? 0,
      relation: rel
        ? {
            hasMet: rel.hasMet,
            relationshipStage: rel.relationshipStage,
            sessionCount: rel.sessionCount,
            effectiveTurns: rel.effectiveTurns,
            todayStatus: rel.todayStatus,
          }
        : {
            hasMet: false,
            relationshipStage: 'first_meet',
            sessionCount: 0,
            effectiveTurns: 0,
            todayStatus: null,
          },
    };
  });
}

function buildCharacterDetailSnapshot(db: BuddyDB, childId: string, characterQuery: string) {
  const q = characterQuery.trim().toLowerCase();
  const characters = db.select().from(charactersTable).all();
  const found =
    characters.find(
      (c) => c.id.toLowerCase() === q || c.slug.toLowerCase() === q || c.name.toLowerCase() === q,
    ) ??
    characters.find((c) => c.name.toLowerCase().includes(q) || c.slug.toLowerCase().includes(q));

  if (!found) {
    return {
      found: false as const,
      availableCharacters: characters.map((c) => ({
        id: c.id,
        slug: c.slug,
        name: c.name,
        isActive: c.isActive,
      })),
    };
  }

  const lore = safeJsonParse<Partial<CharacterLore>>(found.loreJson, {});
  const peerRelations = safeJsonParse<PeerRelation[]>(found.peerRelationsJson, []);
  const rel = db
    .select()
    .from(childCharacterRelationsTable)
    .where(
      and(
        eq(childCharacterRelationsTable.childId, childId),
        eq(childCharacterRelationsTable.characterId, found.id),
      ),
    )
    .get();

  const cards = db
    .select({
      id: explorationCardsTable.id,
      title: explorationCardsTable.title,
      createdAt: explorationCardsTable.createdAt,
    })
    .from(explorationCardsTable)
    .where(
      and(
        eq(explorationCardsTable.childId, childId),
        eq(explorationCardsTable.characterId, found.id),
      ),
    )
    .orderBy(desc(explorationCardsTable.createdAt))
    .limit(10)
    .all();

  const timeZone = getFamilyTimeZone(db);
  return {
    found: true as const,
    character: {
      id: found.id,
      slug: found.slug,
      name: found.name,
      isActive: found.isActive,
      voiceProvider: found.voiceProvider,
      voiceId: found.voiceId,
      lore,
      peerRelations,
      unreviewedSessions: unreviewedCounts(db, childId).get(found.id) ?? 0,
      relation: rel
        ? {
            hasMet: rel.hasMet,
            relationshipStage: rel.relationshipStage,
            sessionCount: rel.sessionCount,
            effectiveTurns: rel.effectiveTurns,
          }
        : null,
      recentExplorationCards: cards.map((c) => ({
        title: c.title,
        date: formatDateInTimeZone(new Date(c.createdAt), timeZone),
      })),
    },
  };
}

function buildSafetyAlertsSnapshot(db: BuddyDB, childId: string, onlyUnresolved = false) {
  const characters = db.select().from(charactersTable).all();
  const charMap = new Map(characters.map((c) => [c.id, c.name]));

  const whereClause = onlyUnresolved
    ? and(eq(safetyAlertsTable.childId, childId), eq(safetyAlertsTable.isResolved, false))
    : eq(safetyAlertsTable.childId, childId);

  const rows = db
    .select()
    .from(safetyAlertsTable)
    .where(whereClause)
    .orderBy(desc(safetyAlertsTable.createdAt))
    .limit(20)
    .all();

  return rows.map((r) => ({
    id: r.id,
    characterName: charMap.get(r.characterId) ?? r.characterId,
    severity: r.severity,
    category: r.category,
    summary: r.summary,
    isResolved: r.isResolved,
    createdAt: r.createdAt,
  }));
}

function buildChildSettingsSnapshot(db: BuddyDB, childId: string) {
  const child = db.select().from(childrenTable).where(eq(childrenTable.id, childId)).get();
  const guardrail = getGuardrailStatus(db, childId);
  return {
    childName: child?.name ?? '孩子',
    familyTimezone: getFamilyTimeZone(db),
    subtitleMode: child?.subtitleMode ?? 'pinyin',
    singleSessionReminderMin: child?.singleSessionReminderMin ?? 20,
    dailyLimitMin: child?.dailyLimitMin ?? 45,
    bedtimeStart: child?.bedtimeStart ?? '21:00',
    bedtimeEnd: child?.bedtimeEnd ?? '07:00',
    tempExtensionUntil: child?.tempExtensionUntil ?? null,
    todayUsedMin: Math.round(guardrail.todayUsedSeconds / 60),
    remainingMin: Math.max(0, Math.round(guardrail.remainingSeconds / 60)),
    bedtimeActive: guardrail.bedtimeActive,
    dailyLimitReached: guardrail.dailyLimitReached,
    hasActiveExtension: guardrail.hasActiveExtension,
  };
}

function buildChildOverviewSnapshot(db: BuddyDB, childId: string) {
  const child = db.select().from(childrenTable).where(eq(childrenTable.id, childId)).get();
  const characters = db.select().from(charactersTable).all();
  const charMap = new Map(characters.map((c) => [c.id, c.name]));

  const unreviewed = unreviewedCounts(db, childId);
  const relations = db
    .select()
    .from(childCharacterRelationsTable)
    .where(eq(childCharacterRelationsTable.childId, childId))
    .all()
    .map((r) => ({
      characterId: r.characterId,
      characterName: charMap.get(r.characterId) ?? r.characterId,
      hasMet: r.hasMet || unreviewed.has(r.characterId),
      unreviewedSessions: unreviewed.get(r.characterId) ?? 0,
      relationshipStage: r.relationshipStage,
      sessionCount: r.sessionCount,
      effectiveTurns: r.effectiveTurns,
    }));

  const timeZone = getFamilyTimeZone(db);
  const recentSessions = db
    .select()
    .from(sessionsTable)
    .where(
      and(
        eq(sessionsTable.childId, childId),
        eq(sessionsTable.status, 'summarized'),
        ne(sessionsTable.summaryText, ''),
      ),
    )
    .orderBy(desc(sessionsTable.startedAt))
    .limit(10)
    .all()
    .map((s) => ({
      date: formatDateInTimeZone(new Date(s.startedAt), timeZone),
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
      date: formatDateInTimeZone(new Date(c.createdAt), timeZone),
    }));

  return {
    childName: child?.name ?? '孩子',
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
  let unresolvedTarget = false;
  const createdByGoal = new Map<string, ReturnType<typeof createWhisper>>();

  // Zero-key mock mode deterministic handler so offline dev & tests work smoothly
  if (runtime.mode === 'mock') {
    const characters = db.select().from(charactersTable).all();
    let replyContent = '';

    if (
      cleaned.includes('鼓励') ||
      cleaned.includes('安排') ||
      cleaned.includes('悄悄话') ||
      cleaned.includes('提醒')
    ) {
      const matches = characters.filter((c) => cleaned.includes(c.name));
      const matchedChar = matches[0];
      if (matches.length > 1 || (!matchedChar && !/(全局|所有伙伴|每个伙伴|大家)/.test(cleaned))) {
        replyContent = '还没有创建悄悄话。请指定一位伙伴的全名，或明确告诉我适用于所有伙伴。';
      } else {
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
      }
    } else if (cleaned.includes('归档') || cleaned.includes('关闭')) {
      const activeTasks = listWhispersForChild(db, childId).filter((w) => w.status === 'active');
      const active = activeTasks[0];
      if (activeTasks.length > 1) {
        replyContent = '有多条进行中的悄悄话，请在悄悄话面板选择要归档的任务。';
      } else if (active) {
        updateWhisper(db, active.id, { status: 'completed' }, childId);
        toolActions.push({
          tool: 'archive_whisper',
          summary: `已归档悄悄话：${active.goal}`,
        });
        replyContent = `已帮您归档悄悄话「${active.goal}」。`;
      } else {
        replyContent = '当前没有进行中的悄悄话需要归档。';
      }
    } else if (cleaned.includes('角色') || cleaned.includes('伙伴') || cleaned.includes('人设')) {
      const matchedChar = characters.find((c) => cleaned.includes(c.name));
      if (matchedChar) {
        const detail = buildCharacterDetailSnapshot(db, childId, matchedChar.name);
        toolActions.push({
          tool: 'get_character_detail',
          summary: `已查询角色「${matchedChar.name}」的完整设定与互动档案`,
        });
        const lore = detail.found ? detail.character.lore : {};
        replyContent = `### ${matchedChar.name}\n- **身份定位**：${lore.identity || '成长伙伴'}\n- **性格标签**：${(lore.personality ?? []).join('、') || '温暖友好'}\n- **启用状态**：${matchedChar.isActive ? '已启用' : '已停用'}`;
      } else {
        const list = buildCharactersListSnapshot(db, childId);
        toolActions.push({
          tool: 'list_characters',
          summary: `已查询全部 ${list.length} 位伙伴角色`,
        });
        const lines = list.map(
          (c) =>
            `- **${c.name}**（${c.isActive ? '已启用' : '已停用'}）：${c.identity || '成长伙伴'}`,
        );
        replyContent = `当前共有 **${list.length}** 位伙伴角色：\n\n${lines.join('\n')}`;
      }
    } else if (cleaned.includes('告警') || cleaned.includes('安全')) {
      const alerts = buildSafetyAlertsSnapshot(db, childId, false);
      toolActions.push({
        tool: 'list_safety_alerts',
        summary: `已查询 ${alerts.length} 条安全告警记录`,
      });
      replyContent =
        alerts.length === 0
          ? '近期未触发任何高敏心理或安全告警，一切安好。'
          : `共查询到 **${alerts.length}** 条安全告警记录（其中 ${alerts.filter((a) => !a.isResolved).length} 条待关注）。`;
    } else if (cleaned.includes('防沉迷') || cleaned.includes('时长') || cleaned.includes('休眠')) {
      const settings = buildChildSettingsSnapshot(db, childId);
      toolActions.push({
        tool: 'get_child_settings',
        summary: `已查询 ${settings.childName} 的防沉迷与今日时长状态`,
      });
      replyContent = `### ${settings.childName} 的护眼与作息设置\n- **今日已用**：${settings.todayUsedMin} / ${settings.dailyLimitMin} 分钟\n- **单次提醒**：${settings.singleSessionReminderMin} 分钟\n- **夜间休眠**：${settings.bedtimeStart} ~ ${settings.bedtimeEnd}`;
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
      description:
        '查询孩子近期的情绪摘要、各角色关系阶段、探索卡片和可用角色列表（不含原始对话）。',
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
        goal: Type.String({ minLength: 2, maxLength: 500, description: '软性引导目标内容' }),
        expiresInDays: Type.Optional(
          Type.Integer({
            minimum: 1,
            maximum: 3650,
            description: '可选有效期天数，例如 7 表示一周后自动结束',
          }),
        ),
      }),
      execute: async (_toolCallId, rawParams) => {
        const params = rawParams as {
          scope: 'global' | 'character';
          characterName?: string;
          goal: string;
          expiresInDays?: number;
        };
        if (params.scope === 'global' && (unresolvedTarget || params.characterName?.trim())) {
          unresolvedTarget = true;
          const details = { error: 'SCOPE_CONFLICT', message: '无法将定向任务改为全局任务。' };
          return { content: [{ type: 'text', text: JSON.stringify(details) }], details };
        }
        let characterId: string | null = null;
        let matchedName: string | null = null;
        if (params.scope === 'character') {
          const name = params.characterName?.trim();
          const matches = name
            ? db.select().from(charactersTable).where(eq(charactersTable.name, name)).all()
            : [];
          if (matches.length !== 1) {
            unresolvedTarget = true;
            const details = {
              error: 'CHARACTER_UNRESOLVED',
              message: '请确认唯一的角色全名，未创建任务。',
            };
            return { content: [{ type: 'text', text: JSON.stringify(details) }], details };
          }
          characterId = matches[0]!.id;
          matchedName = matches[0]!.name;
        }
        unresolvedTarget = false;
        const goalKey = JSON.stringify([params.scope, characterId, params.goal.trim()]);
        const duplicate = createdByGoal.get(goalKey);
        if (duplicate)
          return {
            content: [{ type: 'text', text: JSON.stringify(duplicate) }],
            details: duplicate,
          };
        const expiresAt = params.expiresInDays
          ? new Date(Date.now() + params.expiresInDays * 86_400_000).toISOString()
          : null;
        const created = createWhisper(db, {
          childId,
          scope: params.scope,
          characterId,
          goal: params.goal,
          expiresAt,
        });
        createdByGoal.set(goalKey, created);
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
      name: 'list_characters',
      label: '查询角色列表',
      description:
        '查询所有伙伴角色列表，包含 ID、slug、名称、启用状态、人设简介、性格标签、擅长话题，以及与孩子的关系阶段、互动次数和今日动态。',
      parameters: Type.Object({}),
      execute: async () => {
        const list = buildCharactersListSnapshot(db, childId);
        toolActions.push({
          tool: 'list_characters',
          summary: `已查询 ${list.length} 位伙伴角色`,
        });
        return {
          content: [{ type: 'text', text: JSON.stringify(list) }],
          details: list,
        };
      },
    },
    {
      name: 'get_character_detail',
      label: '查询角色详情',
      description:
        '查询指定角色的完整设定（身份、性格、爱好、小习惯、口头禅、说话风格、擅长话题、语音配置、伙伴间关系）以及该角色与孩子的互动统计与探索卡片。',
      parameters: Type.Object({
        characterQuery: Type.String({
          description: '角色名称、slug 或 ID（支持模糊匹配，例如 奥特曼、doraemon）',
        }),
      }),
      execute: async (_toolCallId, rawParams) => {
        const params = rawParams as { characterQuery: string };
        const detail = buildCharacterDetailSnapshot(db, childId, params.characterQuery);
        toolActions.push({
          tool: 'get_character_detail',
          summary: detail.found
            ? `已查询角色「${detail.character.name}」详情`
            : `未找到角色「${params.characterQuery}」`,
        });
        return {
          content: [{ type: 'text', text: JSON.stringify(detail) }],
          details: detail,
        };
      },
    },
    {
      name: 'list_safety_alerts',
      label: '查询安全告警',
      description:
        '查询孩子近期的高敏心理与安全告警记录（含未处理/已处理状态与摘要）。',
      parameters: Type.Object({
        onlyUnresolved: Type.Optional(
          Type.Boolean({ description: '是否仅查询未处理告警，默认 false' }),
        ),
      }),
      execute: async (_toolCallId, rawParams) => {
        const params = (rawParams ?? {}) as { onlyUnresolved?: boolean };
        const alerts = buildSafetyAlertsSnapshot(db, childId, Boolean(params.onlyUnresolved));
        toolActions.push({
          tool: 'list_safety_alerts',
          summary: `已查询 ${alerts.length} 条安全告警`,
        });
        return {
          content: [{ type: 'text', text: JSON.stringify(alerts) }],
          details: alerts,
        };
      },
    },
    {
      name: 'get_child_settings',
      label: '查询防沉迷与时长设置',
      description:
        '查询孩子档案、今日已用时长、每日上限、剩余时长、单次护眼提醒、夜间休眠时段及当前是否处于休眠或限时锁定状态。',
      parameters: Type.Object({}),
      execute: async () => {
        const settings = buildChildSettingsSnapshot(db, childId);
        toolActions.push({
          tool: 'get_child_settings',
          summary: `已查询 ${settings.childName} 的防沉迷与时长状态`,
        });
        return {
          content: [{ type: 'text', text: JSON.stringify(settings) }],
          details: settings,
        };
      },
    },
    {
      name: 'update_whisper',
      label: '修改悄悄话',
      description: '修改指定 ID 悄悄话的引导目标、状态或有效期天数。',
      parameters: Type.Object({
        whisperId: Type.String({ description: '悄悄话 ID（可先通过 list_whispers 获取）' }),
        goal: Type.Optional(Type.String({ description: '新的软性引导目标内容' })),
        status: Type.Optional(
          Type.Union([Type.Literal('active'), Type.Literal('completed'), Type.Literal('expired')]),
        ),
        expiresInDays: Type.Optional(
          Type.Number({ description: '重新设置有效期天数；传 0 表示取消到期限制' }),
        ),
      }),
      execute: async (_toolCallId, rawParams) => {
        const params = rawParams as {
          whisperId: string;
          goal?: string;
          status?: 'active' | 'completed' | 'expired';
          expiresInDays?: number;
        };
        const expiresAt =
          params.expiresInDays === undefined
            ? undefined
            : params.expiresInDays <= 0
              ? null
              : new Date(Date.now() + params.expiresInDays * 86_400_000).toISOString();

        const updated = updateWhisper(
          db,
          params.whisperId,
          {
            goal: params.goal,
            status: params.status,
            expiresAt,
          },
          childId,
        );
        if (!updated) {
          return {
            content: [{ type: 'text', text: JSON.stringify({ error: 'NOT_FOUND' }) }],
            details: { error: 'NOT_FOUND' },
          };
        }
        toolActions.push({
          tool: 'update_whisper',
          summary: `已更新悄悄话：${updated.goal}`,
        });
        return {
          content: [{ type: 'text', text: JSON.stringify(updated) }],
          details: updated,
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
        const updated = updateWhisper(db, params.whisperId, { status: 'completed' }, childId);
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

  const managerBasePrompt = `${MANAGER_SYSTEM_PROMPT}\n\n${buildManagerEnvironmentSection(db)}`;

  // Load all prior manager history (excluding the just-inserted user message)
  // and automatically compact older turns when exceeding the model's token budget.
  const checkpoint = getManagerCompactionCheckpoint(db, childId);
  const m = managerMessagesTable;
  const allPrior = db
    .select()
    .from(m)
    .where(
      and(
        eq(m.childId, childId),
        ne(m.id, userMsgId),
        (checkpoint &&
          or(
            gt(m.createdAt, checkpoint.compactedThroughCreatedAt),
            and(
              eq(m.createdAt, checkpoint.compactedThroughCreatedAt),
              gt(m.id, checkpoint.compactedThroughMessageId),
            ),
          )) ||
          undefined,
      ),
    )
    .orderBy(asc(m.createdAt), asc(m.id))
    .all()
    .map(mapManagerMessageRow);
  const compactedCtx = await prepareManagerContext({
    db,
    childId,
    allPriorMessages: allPrior,
    contextWindow: runtime.model.contextWindow,
    maxTokens: runtime.model.maxTokens,
    systemPrompt: managerBasePrompt,
    toolCount: tools.length,
    compactorRuntime: compactorRuntime ?? runtime,
  });

  const effectiveSystemPrompt = compactedCtx.summaryText
    ? `${managerBasePrompt}\n\n【较早历史对话压缩摘要】\n${compactedCtx.summaryText}`
    : managerBasePrompt;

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
    ...boundedToolLoop(runtime.streamFn, 'manager'),
    toolExecution: 'sequential',
    getApiKey: runtime.getApiKey,
    transformContext: createTokenBudgetTransformContext({
      contextWindow: runtime.model.contextWindow,
      maxTokens: runtime.model.maxTokens,
      getSystemPrompt: () => effectiveSystemPrompt,
      toolCount: tools.length,
      softCapTokens: MANAGER_HISTORY_SOFT_CAP_TOKENS,
    }),
  });

  let failed = false;
  const unsub = manager.subscribe((ev) => {
    observeAgentEvent(ev);
    if (ev.type === 'message_start' && ev.message.role === 'assistant') replyContent = '';
    if (ev.type === 'message_end' && ev.message.role === 'assistant') {
      failed = ['error', 'aborted', 'length'].includes(ev.message.stopReason);
    }
    if (ev.type === 'message_update' && ev.assistantMessageEvent.type === 'text_delta') {
      replyContent += ev.assistantMessageEvent.delta;
    }
  });

  try {
    await runWithDebugScope({ sessionId: `mgr_${childId}`, slotHint: 'manager' }, () =>
      manager.prompt(cleaned),
    );
  } catch {
    failed = true;
  } finally {
    unsub();
  }

  const finalText = unresolvedTarget
    ? '未能确认指定的伙伴，请核对角色全名。已执行的操作请查看下方记录。'
    : failed || !replyContent.trim()
      ? toolActions.length
        ? '回复中断了。请先核对下方操作记录，避免重复提交。'
        : '本次未获得有效回复，请稍后再试。'
      : replyContent.trim();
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

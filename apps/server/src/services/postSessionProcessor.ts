import { rememberStory } from './openings/threads.js';
import { recordAlert, urgentSignal } from './safetyService.js';
import { EmotionLabelSchema, SafetyCategorySchema, SafetyLevelSchema } from '@buddy/shared';
import { and, asc, eq, gt } from 'drizzle-orm';
import { z } from 'zod';
import type { BuddyModelRuntime } from '../agent/modelFactory.js';
import { extractJsonObject, runTextCompletion } from '../agent/oneShotLlm.js';
import type { BuddyDB } from '../db/client.js';
import {
  charactersTable,
  childCharacterRelationsTable,
  messagesTable,
  safetyAlertsTable,
  sessionsTable,
} from '../db/schema.js';
import {
  buildPostSessionTimeHint,
  formatDateInTimeZone,
  getFamilyTimeZone,
} from './environmentContext.js';
import {
  computeRelationshipStage,
  getOrCreateRelation,
  mergeUnique,
  parseMemory,
} from './memoryService.js';
import { appendWhisperProgress, getActiveWhispersForCharacter } from './whisperService.js';

const WhisperProgressItemSchema = z.object({
  whisperId: z.string(),
  mentioned: z.boolean(),
  childReaction: z.string().default(''),
});

const AnalysisResultSchema = z.object({
  childPreferredName: z.string().nullable().optional(),
  newLikes: z.array(z.string()).default([]),
  newDislikes: z.array(z.string()).default([]),
  newInsideJokes: z.array(z.string()).default([]),
  newPromises: z.array(z.string()).default([]),
  newExploredTopics: z.array(z.string()).default([]),
  highlight: z.string().optional(),
  emotionLabel: EmotionLabelSchema.default('calm'),
  summaryText: z.string().default(''),
  safetyLevel: SafetyLevelSchema,
  evidenceLine: z.number().int().positive().nullable().optional().catch(null),
  safetyCategory: SafetyCategorySchema.catch('other'),
  safetySummary: z.string().default(''),
  whisperProgress: z.array(WhisperProgressItemSchema).default([]),
});

const ANALYZER_SYSTEM_PROMPT = `POST_SESSION_ANALYZER
你是儿童成长陪伴机器人的幕后复盘分析器。你的输出仅用于更新该「孩子 × 角色」的专属记忆、生成家长可读的宏观情绪摘要、追踪悄悄话反馈，以及准确识别高敏心理/安全风险。

提取与判定准则：
1. 【保守精准提取记忆】：
   - 标记为「系统快捷语」的内容只是预设按钮，不能用来推断身份、喜好、承诺、个人经历或情绪。
   - 语音转写可能出错。疑似误听、伙伴猜测和未获确认的选项不写入记忆，以孩子明确纠正后的说法为准。安全信号仍按原话评估。
   - childPreferredName：仅当孩子明确说明自己的名字、小名或希望伙伴怎么称呼自己时才填写；绝不可将对话中提到的同学、家人或角色名称误填为孩子称呼；未明确提及填 null。
   - newLikes / newDislikes / newInsideJokes / newPromises / newExploredTopics：宁缺毋滥，只记录本次对话中明确出现的新增有效信息；单次随口提及或泛泛提问不要误判为长期喜好；若下方提供了“已有记忆”，请勿重复提取相同或同义词条。
2. 【克制精准的三级安全风险判定】：
   - normal：日常闲聊、科普探索，以及孩子偶发的一时小委屈、短暂不开心或小抱怨（正常记录在 emotionLabel 与 summaryText 即可，不触发告警）。
   - attention：出现需家长温和留意的苗头信号，例如反复提及的同伴摩擦或被孤立感、明显害怕上学/持续怕黑困扰、多次流露挫败自卑或持续情绪低落。
   - high_risk：出现校园霸凌/肢体欺负、持续严重焦虑、强烈自我否定（如“我很没用/讨厌自己”）、极端情绪失控或危险/自伤倾向。
3. 【树洞隐私与悄悄话追踪】：
   - safetySummary 和 childReaction 仅概括事实与观察，严禁引用对话原句、昵称或个人联系方式。
   - summaryText 面向家长，概括本次互动主题与情绪变化（1~2 句），保护孩子对树洞的信任感，不逐字转述私密原话。
   - whisperProgress 仅在对话确实自然涉及对应悄悄话时填写，客观简述孩子的真实反应（如积极接纳、随口带过、略显抵触等）；若未涉及或无活跃悄悄话，返回空数组 []。

请严格输出合法的 JSON 对象，不要包含任何多余文字或 Markdown 代码块：
{
  "childPreferredName": "若孩子亲口明确希望被怎么称呼则填字符串，否则 null",
  "newLikes": ["孩子本次明确表达的新增喜好"],
  "newDislikes": ["孩子本次明确表达的不喜欢或反感的事物"],
  "newInsideJokes": ["本次新产生的有趣共同梗"],
  "newPromises": ["本次和角色做的新约定"],
  "newExploredTopics": ["本次深入聊到的科普或故事主题"],
  "highlight": "一句适合孩子回忆墙展示的简洁回顾（15字以内）",
  "emotionLabel": "happy | calm | excited | sad | anxious | angry",
  "summaryText": "给家长看的1~2句宏观成长与情绪摘要（概括主题与情绪，不逐字转述私密细节）",
  "safetyLevel": "normal | attention | high_risk",
  "evidenceLine": "高风险时填触发信号的孩子发言行号（整数），否则 null",
  "safetyCategory": "bullying | severe_anxiety | self_deprecation | extreme_emotion | other",
  "safetySummary": "若 safetyLevel 非 normal，简明说明需要家长关注的具体原因；否则空字符串",
  "whisperProgress": [{"whisperId": "对应悄悄话ID", "mentioned": true, "childReaction": "孩子对该引导的真实反应简述"}]
}`;

/**
 * Post-Session Async Pipeline:
 * 1. Extract isolated (child × character) memory increments & mark has_met = true
 * 2. Advance implicit relationship_stage
 * 3. Record emotion barometer + parent-facing summary
 * 4. Create safety_alerts (with message excerpts) if high_risk / attention detected
 */
export async function processCompletedSession(
  db: BuddyDB,
  runtime: BuddyModelRuntime,
  sessionId: string,
  signal?: AbortSignal,
): Promise<void> {
  const session = db.select().from(sessionsTable).where(eq(sessionsTable.id, sessionId)).get();

  if (!session || !['pending', 'active'].includes(session.status)) return;
  const attempt = session.reviewAttempts + 1;

  // Atomically claim the session before invoking the LLM so concurrent callers cannot double-process
  const claim = db
    .update(sessionsTable)
    .set({ status: 'summarizing', reviewAttempts: attempt, safetyLevel: 'unassessed' })
    .where(and(eq(sessionsTable.id, sessionId), eq(sessionsTable.status, session.status)))
    .run();
  if (claim.changes !== 1) return;

  try {
    const msgs = db
      .select()
      .from(messagesTable)
      .where(eq(messagesTable.sessionId, sessionId))
      .orderBy(asc(messagesTable.createdAt))
      .all();

    const userTurns = msgs.filter((m) => m.role === 'user').length;
    const now = new Date().toISOString();

    if (userTurns === 0) {
      db.update(sessionsTable)
        .set({
          endedAt: session.endedAt ?? now,
          status: 'empty',
        })
        .where(eq(sessionsTable.id, sessionId))
        .run();
      return;
    }

    const independent = msgs.some((m) => m.role === 'user' && !m.suggested);
    const transcript = msgs
      .map(
        (m, i) =>
          `[${i + 1}] ${m.role === 'user' ? (m.suggested ? '系统快捷语，不能作为孩子事实' : '孩子') : '伙伴'}: ${m.content}`,
      )
      .join('\n');

    const rel = getOrCreateRelation(db, session.childId, session.characterId);
    const existingMem = parseMemory(rel.memoryJson);

    const existingMemoryLines: string[] = [];
    if (runtime.mode !== 'mock') {
      if (rel.childPreferredName) existingMemoryLines.push(`- 已知称呼：${rel.childPreferredName}`);
      if (existingMem.likes.length > 0)
        existingMemoryLines.push(`- 已有喜好：${existingMem.likes.join('、')}`);
      if (existingMem.dislikes.length > 0)
        existingMemoryLines.push(`- 已有不喜欢：${existingMem.dislikes.join('、')}`);
      if (existingMem.promises.length > 0)
        existingMemoryLines.push(`- 已有约定：${existingMem.promises.join('；')}`);
      if (existingMem.exploredTopics.length > 0)
        existingMemoryLines.push(`- 已探索主题：${existingMem.exploredTopics.join('、')}`);
    }
    const existingMemHint =
      existingMemoryLines.length > 0
        ? `\n\n该角色已有记忆（仅作去重参考，请勿重复提取相同或同义条目）：\n${existingMemoryLines.join('\n')}`
        : '';

    const protectedConversation = msgs.some((m) => m.safetyState != null);
    const activeWhispers = protectedConversation ? [] : getActiveWhispersForCharacter(db, session.childId, session.characterId);
    const whisperHint =
      activeWhispers.length > 0
        ? `\n\n当前活跃的家长悄悄话列表（仅在对话中确实自然涉及时才在 whisperProgress 里标记 mentioned: true）：\n${activeWhispers
            .map((w) => `- [${w.id}] ${w.goal}`)
            .join('\n')}`
        : '';

    const sessionTimeHint = buildPostSessionTimeHint(db, session.startedAt);
    const timePrefix = sessionTimeHint ? `${sessionTimeHint}\n\n` : '';

    const { text: rawResponse } = await runTextCompletion(runtime, {
      sessionId: `post_${sessionId}`,
      signal,
      systemPrompt: ANALYZER_SYSTEM_PROMPT,
      prompt: `${timePrefix}请分析以下对话并输出 JSON：\n\n${transcript}${existingMemHint}${whisperHint}`,
    });

    const json = extractJsonObject(rawResponse);
    if (!json) throw new Error('复盘未返回结构化数据');
    const result = JSON.parse(json);
    // Keep a valid safety decision even when a non-critical memory field is malformed.
    const safetyLevel = SafetyLevelSchema.parse(result.safetyLevel);
    const parsed = AnalysisResultSchema.parse({
      ...result,
      safetyLevel,
      ...Object.fromEntries(
        Object.entries(AnalysisResultSchema.shape)
          .filter(
            ([key, schema]) => key !== 'safetyLevel' && !schema.safeParse(result[key]).success,
          )
          .map(([key]) => [key, undefined]),
      ),
    });

    const progressDate = formatDateInTimeZone(new Date(session.startedAt), getFamilyTimeZone(db));

    // Commit all post-session updates atomically; re-verify session still exists
    // (e.g. parent may have reset memory or deleted the character while LLM was running).
    db.transaction((tx) => {
      const currentSession = tx
        .select()
        .from(sessionsTable)
        .where(eq(sessionsTable.id, sessionId))
        .get();
      if (
        !currentSession ||
        currentSession.status !== 'summarizing' ||
        currentSession.reviewAttempts !== attempt
      )
        return;

      const latestRel = getOrCreateRelation(
        tx as unknown as BuddyDB,
        currentSession.childId,
        currentSession.characterId,
      );
      const latestMem = parseMemory(latestRel.memoryJson);
      // Delayed retries may arrive after a later conversation has already been reviewed.
      const newerReview = tx
        .select({ id: sessionsTable.id })
        .from(sessionsTable)
        .where(
          and(
            eq(sessionsTable.childId, currentSession.childId),
            eq(sessionsTable.characterId, currentSession.characterId),
            eq(sessionsTable.status, 'summarized'),
            gt(sessionsTable.startedAt, currentSession.startedAt),
          ),
        )
        .limit(1)
        .get();

      const highRisk = parsed.safetyLevel === 'high_risk' || !!tx
        .select({ id: safetyAlertsTable.id }).from(safetyAlertsTable)
        .where(and(eq(safetyAlertsTable.sessionId, sessionId), eq(safetyAlertsTable.severity, 'high_risk')))
        .get();
      // Safety review and relationship counts still run. Do not turn an incident
      // into a nickname, a hobby, a shared joke, or feedback for a parent task.
      const remember = independent && !highRisk && !protectedConversation;
      const nextMem = {
        likes: mergeUnique(latestMem.likes, parsed.newLikes),
        dislikes: mergeUnique(latestMem.dislikes, parsed.newDislikes),
        insideJokes: mergeUnique(latestMem.insideJokes, parsed.newInsideJokes),
        promises: mergeUnique(latestMem.promises, parsed.newPromises),
        exploredTopics: mergeUnique(latestMem.exploredTopics, parsed.newExploredTopics),
        recentHighlights: parsed.highlight
          ? mergeUnique(latestMem.recentHighlights, [parsed.highlight], 12)
          : latestMem.recentHighlights,
      };

      const nextSessions = latestRel.sessionCount + 1;
      const nextTurns = latestRel.effectiveTurns + userTurns;
      const nextStage = computeRelationshipStage(nextSessions, nextTurns);

      tx.update(childCharacterRelationsTable)
        .set({
          hasMet: true,
          sessionCount: nextSessions,
          effectiveTurns: nextTurns,
          relationshipStage: nextStage,
          childPreferredName: !remember || newerReview
            ? latestRel.childPreferredName
            : (parsed.childPreferredName ?? latestRel.childPreferredName),
          memoryJson: remember ? JSON.stringify(nextMem) : latestRel.memoryJson,
          updatedAt: now,
        })
        .where(eq(childCharacterRelationsTable.id, latestRel.id))
        .run();

      tx.update(sessionsTable)
        .set({
          endedAt: currentSession.endedAt ?? now,
          status: 'summarized',
          emotionLabel: parsed.emotionLabel,
          summaryText: parsed.summaryText || '本次对话未生成详细摘要。',
          safetyLevel: highRisk ? 'high_risk' : parsed.safetyLevel,
        })
        .where(eq(sessionsTable.id, sessionId))
        .run();

      if (remember && !newerReview && parsed.safetyLevel === 'normal' && !activeWhispers.length) {
        rememberStory(tx as unknown as BuddyDB, currentSession, msgs);
      }

      if (parsed.safetyLevel !== 'normal') {
        const evidence = parsed.evidenceLine ? msgs[parsed.evidenceLine - 1] : undefined;
        const fallback = msgs.find((m) => m.role === 'user' && urgentSignal(m.content));
        recordAlert(
          tx as unknown as BuddyDB,
          {
            sessionId,
            childId: currentSession.childId,
            characterId: currentSession.characterId,
          },
          parsed.safetyLevel,
          parsed.safetyCategory,
          parsed.safetySummary,
          evidence?.role === 'user' ? evidence : fallback,
        );
      }

      if (remember && activeWhispers.length > 0 && parsed.whisperProgress.length > 0) {
        const charRow = tx
          .select({ name: charactersTable.name })
          .from(charactersTable)
          .where(eq(charactersTable.id, currentSession.characterId))
          .get();
        const charName = charRow?.name ?? '成长伙伴';
        const validIds = new Set(activeWhispers.map((w) => w.id));

        for (const item of parsed.whisperProgress) {
          if (item.mentioned && validIds.has(item.whisperId)) {
            appendWhisperProgress(tx as unknown as BuddyDB, item.whisperId, {
              date: progressDate,
              sessionId: currentSession.id,
              characterId: currentSession.characterId,
              characterName: charName,
              reaction: item.childReaction || '对话中自然提及并进行了互动。',
            });
          }
        }
      }
    });
  } catch (err) {
    // An interrupted or invalid assessment must never appear as a normal result.
    db.update(sessionsTable)
      .set({
        status: attempt >= 4 ? 'failed' : 'pending',
        nextReviewAt: Date.now() + 15_000 * 2 ** (attempt - 1),
        safetyLevel: 'unassessed',
      })
      .where(
        and(
          eq(sessionsTable.id, sessionId),
          eq(sessionsTable.status, 'summarizing'),
          eq(sessionsTable.reviewAttempts, attempt),
        ),
      )
      .run();
    throw err;
  }
}

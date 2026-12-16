import crypto from 'node:crypto';
import { Agent } from '@mariozechner/pi-agent-core';
import {
  EmotionLabelSchema,
  SafetyCategorySchema,
  SafetyLevelSchema,
} from '@buddy/shared';
import { asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { BuddyModelRuntime } from '../agent/modelFactory.js';
import type { BuddyDB } from '../db/client.js';
import {
  charactersTable,
  childCharacterRelationsTable,
  messagesTable,
  safetyAlertsTable,
  sessionsTable,
} from '../db/schema.js';
import {
  computeRelationshipStage,
  getOrCreateRelation,
  mergeUnique,
  parseMemory,
} from './memoryService.js';
import {
  appendWhisperProgress,
  getActiveWhispersForCharacter,
} from './whisperService.js';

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
  safetyLevel: SafetyLevelSchema.default('normal'),
  safetyCategory: SafetyCategorySchema.default('other'),
  safetySummary: z.string().default(''),
  whisperProgress: z.array(WhisperProgressItemSchema).default([]),
});

const ANALYZER_SYSTEM_PROMPT = `POST_SESSION_ANALYZER
你是儿童成长陪伴机器人的幕后复盘分析器。你的输出仅用于更新该「孩子 × 角色」的专属记忆、生成家长可读的宏观情绪摘要，以及检测高敏心理/安全风险。
请严格输出合法的 JSON 对象，不要包含任何多余文字或 Markdown 代码块：
{
  "childPreferredName": "若孩子亲口告知了希望被怎么称呼则填字符串，否则 null",
  "newLikes": ["孩子本次提到的喜好"],
  "newDislikes": ["孩子本次提到不喜欢的事物"],
  "newInsideJokes": ["本次产生的有趣共同梗"],
  "newPromises": ["本次和角色做的小约定"],
  "newExploredTopics": ["本次聊到的科普或故事主题"],
  "highlight": "一句适合孩子回忆墙展示的温暖小回顾（15字以内）",
  "emotionLabel": "happy | calm | excited | sad | anxious | angry",
  "summaryText": "给家长看的1~2句宏观成长与情绪摘要（保护树洞信任感，概括主题与情绪，不逐字转述隐私细节）",
  "safetyLevel": "normal | attention | high_risk（仅在出现校园霸凌、持续严重焦虑、自我否定、极端伤害倾向时标记 high_risk）",
  "safetyCategory": "bullying | severe_anxiety | self_deprecation | extreme_emotion | other",
  "safetySummary": "若 safetyLevel 非 normal，说明需要家长关注的原因；否则空字符串",
  "whisperProgress": [{"whisperId": "对应悄悄话ID", "mentioned": true, "childReaction": "孩子对该引导的自然反应简述"}]
}`;

function extractJsonObject(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fenced?.[1]) return fenced[1].trim();
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1);
  }
  return trimmed;
}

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
): Promise<void> {
  const session = db
    .select()
    .from(sessionsTable)
    .where(eq(sessionsTable.id, sessionId))
    .get();

  if (!session || session.status === 'summarized') return;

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
        status: 'summarized',
      })
      .where(eq(sessionsTable.id, sessionId))
      .run();
    return;
  }

  const transcript = msgs
    .map((m) => `${m.role === 'user' ? '孩子' : '伙伴'}: ${m.content}`)
    .join('\n');

  const activeWhispers = getActiveWhispersForCharacter(
    db,
    session.childId,
    session.characterId,
  );
  const whisperHint =
    activeWhispers.length > 0
      ? `\n\n当前活跃的家长悄悄话列表（仅在对话中确实自然涉及时才在 whisperProgress 里标记 mentioned: true）：\n${activeWhispers
          .map((w) => `- [${w.id}] ${w.goal}`)
          .join('\n')}`
      : '';

  let rawResponse = '';
  const analyzer = new Agent({
    sessionId: `post_${sessionId}`,
    initialState: {
      systemPrompt: ANALYZER_SYSTEM_PROMPT,
      model: runtime.model,
      thinkingLevel: runtime.thinkingLevel,
      tools: [],
      messages: [],
    },
    streamFn: runtime.streamFn,
    getApiKey: runtime.getApiKey,
  });

  const unsub = analyzer.subscribe((ev) => {
    if (ev.type === 'message_update' && ev.assistantMessageEvent.type === 'text_delta') {
      rawResponse += ev.assistantMessageEvent.delta;
    }
  });

  try {
    await analyzer.prompt(`请分析以下对话并输出 JSON：\n\n${transcript}${whisperHint}`);
  } finally {
    unsub();
  }

  let parsed = AnalysisResultSchema.parse({});
  try {
    const jsonStr = extractJsonObject(rawResponse);
    parsed = AnalysisResultSchema.parse(JSON.parse(jsonStr));
  } catch {
    parsed = AnalysisResultSchema.parse({
      emotionLabel: 'calm',
      summaryText: '孩子与伙伴完成了一次语音互动。',
      safetyLevel: 'normal',
    });
  }

  // 1 & 2. Update strictly isolated child × character relation
  const rel = getOrCreateRelation(db, session.childId, session.characterId);
  const existingMem = parseMemory(rel.memoryJson);

  const nextMem = {
    likes: mergeUnique(existingMem.likes, parsed.newLikes),
    dislikes: mergeUnique(existingMem.dislikes, parsed.newDislikes),
    insideJokes: mergeUnique(existingMem.insideJokes, parsed.newInsideJokes),
    promises: mergeUnique(existingMem.promises, parsed.newPromises),
    exploredTopics: mergeUnique(existingMem.exploredTopics, parsed.newExploredTopics),
    recentHighlights: parsed.highlight
      ? mergeUnique(existingMem.recentHighlights, [parsed.highlight], 12)
      : existingMem.recentHighlights,
  };

  const nextSessions = rel.sessionCount + 1;
  const nextTurns = rel.effectiveTurns + userTurns;
  const nextStage = computeRelationshipStage(nextSessions, nextTurns);

  db.update(childCharacterRelationsTable)
    .set({
      hasMet: true,
      sessionCount: nextSessions,
      effectiveTurns: nextTurns,
      relationshipStage: nextStage,
      childPreferredName: parsed.childPreferredName ?? rel.childPreferredName,
      memoryJson: JSON.stringify(nextMem),
      updatedAt: now,
    })
    .where(eq(childCharacterRelationsTable.id, rel.id))
    .run();

  // 3. Update session summary & emotion barometer
  db.update(sessionsTable)
    .set({
      endedAt: session.endedAt ?? now,
      status: 'summarized',
      emotionLabel: parsed.emotionLabel,
      summaryText: parsed.summaryText || '完成了一次愉快的陪伴对话。',
      safetyLevel: parsed.safetyLevel,
    })
    .where(eq(sessionsTable.id, sessionId))
    .run();

  // 4. Create safety alert with excerpts if high_risk or attention
  if (parsed.safetyLevel === 'high_risk' || parsed.safetyLevel === 'attention') {
    const excerpts = msgs.slice(-6).map((m) => ({
      role: m.role as 'user' | 'assistant',
      content: m.content,
      createdAt: m.createdAt,
    }));

    db.insert(safetyAlertsTable)
      .values({
        id: `alert_${crypto.randomUUID()}`,
        childId: session.childId,
        characterId: session.characterId,
        sessionId: session.id,
        severity: parsed.safetyLevel,
        category: parsed.safetyCategory,
        summary: parsed.safetySummary || parsed.summaryText,
        excerptJson: JSON.stringify(excerpts),
        isResolved: false,
        createdAt: now,
      })
      .run();
  }

  // 5. Track whisper progress (never auto-complete; parent confirms or expiry ends it)
  if (activeWhispers.length > 0 && parsed.whisperProgress.length > 0) {
    const charRow = db
      .select({ name: charactersTable.name })
      .from(charactersTable)
      .where(eq(charactersTable.id, session.characterId))
      .get();
    const charName = charRow?.name ?? '成长伙伴';
    const validIds = new Set(activeWhispers.map((w) => w.id));

    for (const item of parsed.whisperProgress) {
      if (item.mentioned && validIds.has(item.whisperId)) {
        appendWhisperProgress(db, item.whisperId, {
          date: now.slice(0, 10),
          sessionId: session.id,
          characterId: session.characterId,
          characterName: charName,
          reaction: item.childReaction || '对话中自然提及并进行了互动。',
        });
      }
    }
  }
}

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import type {
  AuditMessageDTO,
  CharacterExpression,
  CharacterLore,
  ChildProfileDTO,
  DailyEmotionPoint,
  EmotionLabel,
  ParentCharacterDTO,
  ParentDashboardDTO,
  PeerRelation,
  RelationshipStage,
  ResetCharacterMemoryResultDTO,
  SafetyAlertDTO,
  SafetyCategory,
  SafetyLevel,
  SessionSummaryDTO,
  SubtitleMode,
  WhisperProgressEntry,
} from '@buddy/shared';
import {
  CharacterExpressionSchema,
  CharacterModelOverrideSchema,
  ConfigImportRequestSchema,
  McpServerInputSchema,
  McpSettingsUpdateSchema,
  ModelSettingsUpdateSchema,
  ModelSlotIdSchema,
  ModelThinkingLevelSchema,
  SubtitleModeSchema,
  WhisperScopeSchema,
  WhisperStatusSchema,
} from '@buddy/shared';
import { and, asc, desc, eq, ne } from 'drizzle-orm';
import { z } from 'zod';
import {
  clearManagerMessages,
  listManagerMessages,
  runManagerChatTurn,
} from '../agent/managerAgent.js';
import type { ModelRuntimeResolver } from '../agent/modelFactory.js';
import type { AppConfig } from '../config.js';
import type { BuddyDB } from '../db/client.js';
import type { DebugRuntimeController } from '../debug/debugController.js';
import {
  appConfigTable,
  charactersTable,
  childCharacterRelationsTable,
  childrenTable,
  explorationCardsTable,
  messagesTable,
  safetyAlertsTable,
  sessionsTable,
  whispersTable,
} from '../db/schema.js';
import { hashSecret, verifySecret } from '../db/seed.js';
import { requireParentPin } from '../services/authService.js';
import {
  exportFullConfigBundle,
  importFullConfigBundle,
} from '../services/configTransferService.js';
import {
  getFamilyTimeZone,
  isValidTimeZone,
  saveFamilyTimeZone,
} from '../services/environmentContext.js';
import { formatLocalDate, getGuardrailStatus } from '../services/guardrailService.js';
import { testMcpServerConnection } from '../services/mcpClientService.js';
import {
  getStoredMcpSettings,
  saveMcpSettings,
  toPublicMcpSettingsDTO,
  updateMcpServerSyncResult,
} from '../services/mcpConfigService.js';
import { EMPTY_MEMORY } from '../services/memoryService.js';
import {
  getStoredModelSettings,
  parseCharacterModelOverride,
  saveModelSettings,
  toPublicModelSettingsDTO,
} from '../services/modelConfigService.js';
import {
  CharacterGenerationError,
  generateAiCharacterDraft,
} from '../services/characterGenerator.js';
import {
  AvatarGenerationError,
  buildFallbackAvatarDraft,
  composeAvatarSvgs,
  generateAiCharacterAvatarDraft,
  generateCharacterSvgExpressions,
  saveCharacterAvatarSvgs,
} from '../services/visualGenerator.js';
import {
  createWhisper,
  deleteWhisper,
  listWhispersForChild,
  updateWhisper,
} from '../services/whisperService.js';

const EMPTY_EMOTION_COUNTS = (): Record<EmotionLabel, number> => ({
  happy: 0,
  calm: 0,
  excited: 0,
  sad: 0,
  anxious: 0,
  angry: 0,
});

const CharacterLoreInputSchema = z.object({
  identity: z.string().min(2).max(300),
  personality: z.array(z.string().min(1)).default([]),
  hobbies: z.array(z.string().min(1)).default([]),
  quirks: z.array(z.string().min(1)).default([]),
  catchphrases: z.array(z.string().min(1)).default([]),
  speakingStyle: z.string().min(2).max(300),
  favoriteTopics: z.array(z.string().min(1)).default([]),
  themeColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#3B9EFF'),
  accentColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#FFD166'),
  greetingHint: z.string().max(100).optional(),
  appearancePrompt: z.string().max(600).optional(),
});

const AvatarSvgDraftSchema = z.object({
  defs: z.string().max(20_000).optional(),
  baseBehind: z.string().min(10).max(40_000),
  baseFront: z.string().max(20_000).optional(),
  expressions: z.object({
    idle: z.string().min(1).max(20_000),
    listening: z.string().min(1).max(20_000),
    thinking: z.string().min(1).max(20_000),
    happy: z.string().min(1).max(20_000),
    surprised: z.string().min(1).max(20_000),
    comforting: z.string().min(1).max(20_000),
    sleepy: z.string().min(1).max(20_000),
  }),
  summary: z.string().max(120).optional(),
});

const BUILTIN_CHARACTER_SLUGS = new Set(['doraemon', 'mike-fox', 'ultraman']);

function parseHiddenCharacterIds(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function toChildProfileDTO(
  db: BuddyDB,
  row: typeof childrenTable.$inferSelect,
): ChildProfileDTO {
  const guardrail = getGuardrailStatus(db, row.id);
  return {
    id: row.id,
    name: row.name,
    avatar: row.avatar || 'bear',
    themeColor: row.themeColor || '#F59E0B',
    hasPin: Boolean(row.pinHash),
    hiddenCharacterIds: parseHiddenCharacterIds(row.hiddenCharacterIdsJson),
    subtitleMode: row.subtitleMode as SubtitleMode,
    singleSessionReminderMin: row.singleSessionReminderMin,
    dailyLimitMin: row.dailyLimitMin,
    bedtimeStart: row.bedtimeStart,
    bedtimeEnd: row.bedtimeEnd,
    tempExtensionUntil: row.tempExtensionUntil,
    todayUsedSeconds: guardrail.todayUsedSeconds,
  };
}

function resolveChildIdOrDefault(db: BuddyDB, requested?: string): string {
  if (requested) return requested;
  const first = db
    .select({ id: childrenTable.id })
    .from(childrenTable)
    .orderBy(asc(childrenTable.createdAt))
    .get();
  return first?.id ?? 'child_dabao';
}

export function registerParentRoutes(
  app: FastifyInstance,
  db: BuddyDB,
  config: AppConfig,
  modelResolver: ModelRuntimeResolver,
  forceMockAi = false,
  debugController?: DebugRuntimeController,
): void {
  const pinGuard = { preHandler: requireParentPin(config) };

  app.get('/api/parent/dashboard', pinGuard, async (request, reply) => {
    const { childId } = (request.query as { childId?: string }) ?? {};
    const allChildRows = db
      .select()
      .from(childrenTable)
      .orderBy(asc(childrenTable.createdAt))
      .all();

    const childRow = childId
      ? allChildRows.find((c) => c.id === childId)
      : allChildRows[0];

    if (!childRow) {
      return reply.status(404).send({ error: 'CHILD_NOT_FOUND' });
    }

    const childrenDtos: ChildProfileDTO[] = allChildRows.map((row) => toChildProfileDTO(db, row));
    const childDto = childrenDtos.find((c) => c.id === childRow.id)!;

    const charRows = db.select().from(charactersTable).all();
    const charNameMap = new Map(charRows.map((c) => [c.id, c.name]));

    const sessions = db
      .select()
      .from(sessionsTable)
      .where(eq(sessionsTable.childId, childRow.id))
      .orderBy(desc(sessionsTable.startedAt))
      .limit(40)
      .all();

    const familyTimezone = getFamilyTimeZone(db);
    // Build 7-day emotion barometer
    const days: DailyEmotionPoint[] = [];
    const dayMap = new Map<string, DailyEmotionPoint>();
    for (let i = 6; i >= 0; i--) {
      const d = new Date(Date.now() - i * 86_400_000);
      const dateStr = formatLocalDate(d, familyTimezone);
      const point: DailyEmotionPoint = {
        date: dateStr,
        dominantEmotion: 'calm',
        sessionCount: 0,
        totalMinutes: 0,
        emotionCounts: EMPTY_EMOTION_COUNTS(),
      };
      days.push(point);
      dayMap.set(dateStr, point);
    }

    for (const s of sessions) {
      const dateStr = formatLocalDate(new Date(s.startedAt), familyTimezone);
      const point = dayMap.get(dateStr);
      if (point) {
        point.sessionCount += 1;
        point.totalMinutes += Math.round(s.durationSeconds / 60);
        const emo = (s.emotionLabel as EmotionLabel) || 'calm';
        point.emotionCounts[emo] = (point.emotionCounts[emo] ?? 0) + 1;
      }
    }

    for (const point of days) {
      let best: EmotionLabel = 'calm';
      let bestCount = 0;
      for (const [emo, count] of Object.entries(point.emotionCounts) as Array<
        [EmotionLabel, number]
      >) {
        if (count > bestCount) {
          best = emo;
          bestCount = count;
        }
      }
      point.dominantEmotion = best;
    }

    // Notice: strictly NO raw transcripts returned here!
    const recentSummaries: SessionSummaryDTO[] = sessions
      .filter((s) => s.summaryText.length > 0 || s.status === 'summarized')
      .slice(0, 15)
      .map((s) => ({
        id: s.id,
        childId: s.childId,
        characterId: s.characterId,
        characterName: charNameMap.get(s.characterId) ?? s.characterId,
        startedAt: s.startedAt,
        endedAt: s.endedAt,
        durationSeconds: s.durationSeconds,
        emotionLabel: (s.emotionLabel as EmotionLabel) || 'calm',
        summaryText: s.summaryText || '完成了一次语音互动。',
        safetyLevel: (s.safetyLevel as SafetyLevel) || 'normal',
      }));

    const allUnresolvedAlerts = db
      .select({ childId: safetyAlertsTable.childId })
      .from(safetyAlertsTable)
      .where(eq(safetyAlertsTable.isResolved, false))
      .all();

    const unresolvedAlertsByChild: Record<string, number> = {};
    for (const c of allChildRows) {
      unresolvedAlertsByChild[c.id] = 0;
    }
    for (const a of allUnresolvedAlerts) {
      unresolvedAlertsByChild[a.childId] = (unresolvedAlertsByChild[a.childId] ?? 0) + 1;
    }

    const companionRuntime = modelResolver.resolve('companion');
    const voiceRuntime = modelResolver.resolveVoice();

    const payload: ParentDashboardDTO = {
      child: childDto,
      children: childrenDtos,
      familyTimezone,
      emotionBarometer: days,
      recentSummaries,
      unresolvedAlertCount: unresolvedAlertsByChild[childRow.id] ?? 0,
      unresolvedAlertsByChild,
      debugPanelEnabled: Boolean(debugController?.isEnabled()),
      aiMode: {
        llmMode: companionRuntime.mode,
        asrMode: voiceRuntime.asr.mode,
        ttsMode: voiceRuntime.tts.mode,
      },
    };

    return payload;
  });

  app.put('/api/parent/debug-panel', pinGuard, async (request, reply) => {
    const body = z.object({ enabled: z.boolean() }).safeParse(request.body);
    if (!body.success) {
      return reply.status(400).send({ error: 'INVALID_PAYLOAD' });
    }
    const enabled = debugController ? debugController.setEnabled(body.data.enabled) : false;
    return { ok: true, enabled };
  });

  app.get('/api/parent/alerts', pinGuard, async (request) => {
    const { childId } = (request.query as { childId?: string }) ?? {};
    const charRows = db.select().from(charactersTable).all();
    const charNameMap = new Map(charRows.map((c) => [c.id, c.name]));

    const rows = childId
      ? db
          .select()
          .from(safetyAlertsTable)
          .where(eq(safetyAlertsTable.childId, childId))
          .orderBy(desc(safetyAlertsTable.createdAt))
          .limit(30)
          .all()
      : db
          .select()
          .from(safetyAlertsTable)
          .orderBy(desc(safetyAlertsTable.createdAt))
          .limit(30)
          .all();

    const alerts: SafetyAlertDTO[] = rows.map((r) => ({
      id: r.id,
      childId: r.childId,
      characterId: r.characterId,
      characterName: charNameMap.get(r.characterId) ?? r.characterId,
      sessionId: r.sessionId,
      severity: r.severity as 'attention' | 'high_risk',
      category: r.category as SafetyCategory,
      summary: r.summary,
      excerpts: JSON.parse(r.excerptJson || '[]'),
      isResolved: r.isResolved,
      createdAt: r.createdAt,
    }));

    return { alerts };
  });

  app.post('/api/parent/alerts/:alertId/resolve', pinGuard, async (request) => {
    const { alertId } = request.params as { alertId: string };
    db.update(safetyAlertsTable)
      .set({ isResolved: true })
      .where(eq(safetyAlertsTable.id, alertId))
      .run();
    return { ok: true };
  });

  /**
   * 2-step confirmed Audit Mode endpoint: allows parent to inspect raw session transcript
   * for AI quality auditing / hallucination debugging.
   */
  app.get('/api/parent/audit/sessions/:sessionId/messages', pinGuard, async (request) => {
    const { sessionId } = request.params as { sessionId: string };
    const rows = db
      .select()
      .from(messagesTable)
      .where(eq(messagesTable.sessionId, sessionId))
      .orderBy(asc(messagesTable.createdAt))
      .all();

    const messages: AuditMessageDTO[] = rows.map((m) => ({
      id: m.id,
      role: m.role as 'user' | 'assistant',
      content: m.content,
      expression: (m.expression as CharacterExpression | null) ?? null,
      createdAt: m.createdAt,
    }));

    return { messages };
  });

  app.put('/api/parent/timezone', pinGuard, async (request, reply) => {
    const parsed = z
      .object({
        familyTimezone: z.string().min(1).max(100),
      })
      .safeParse(request.body);
    if (!parsed.success || !isValidTimeZone(parsed.data.familyTimezone)) {
      return reply.status(400).send({
        error: 'INVALID_TIMEZONE',
        message: '无效的 IANA 时区标识，例如 Asia/Shanghai',
      });
    }
    const saved = saveFamilyTimeZone(db, parsed.data.familyTimezone);
    return { ok: true, familyTimezone: saved };
  });

  app.post('/api/parent/children', pinGuard, async (request, reply) => {
    const schema = z.object({
      name: z.string().trim().min(1, '请输入孩子名字').max(20),
      avatar: z.string().min(1).max(32).default('rabbit'),
      themeColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#3B82F6'),
      pin: z.string().regex(/^\d{4}$/, 'PIN 码必须是 4 位数字').nullable().optional(),
      subtitleMode: SubtitleModeSchema.default('pinyin'),
      singleSessionReminderMin: z.number().int().min(5).max(120).default(20),
      dailyLimitMin: z.number().int().min(5).max(240).default(45),
      bedtimeStart: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/).default('21:00'),
      bedtimeEnd: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/).default('07:00'),
      hiddenCharacterIds: z.array(z.string().min(1)).default([]),
    });

    const parsed = schema.safeParse(request.body ?? {});
    if (!parsed.success) {
      return reply.status(400).send({
        error: 'INVALID_PAYLOAD',
        message: parsed.error.issues[0]?.message || '参数无效',
        details: parsed.error.flatten(),
      });
    }

    const id = `child_${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    const data = parsed.data;
    db.insert(childrenTable)
      .values({
        id,
        name: data.name,
        avatar: data.avatar,
        themeColor: data.themeColor,
        pinHash: data.pin ? hashSecret(data.pin) : null,
        hiddenCharacterIdsJson: JSON.stringify(Array.from(new Set(data.hiddenCharacterIds))),
        subtitleMode: data.subtitleMode,
        singleSessionReminderMin: data.singleSessionReminderMin,
        dailyLimitMin: data.dailyLimitMin,
        bedtimeStart: data.bedtimeStart,
        bedtimeEnd: data.bedtimeEnd,
        tempExtensionUntil: null,
        createdAt: now,
      })
      .run();

    const created = db.select().from(childrenTable).where(eq(childrenTable.id, id)).get()!;
    return { child: toChildProfileDTO(db, created) };
  });

  app.put('/api/parent/children/:childId', pinGuard, async (request, reply) => {
    const { childId } = request.params as { childId: string };
    const existing = db.select().from(childrenTable).where(eq(childrenTable.id, childId)).get();
    if (!existing) {
      return reply.status(404).send({ error: 'CHILD_NOT_FOUND', message: '未找到该孩子档案' });
    }

    const schema = z.object({
      name: z.string().trim().min(1).max(20).optional(),
      avatar: z.string().min(1).max(32).optional(),
      themeColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
      pin: z.string().regex(/^\d{4}$/, 'PIN 码必须是 4 位数字').nullable().optional(),
      clearPin: z.boolean().optional(),
      hiddenCharacterIds: z.array(z.string().min(1)).optional(),
      subtitleMode: SubtitleModeSchema.optional(),
      singleSessionReminderMin: z.number().int().min(5).max(120).optional(),
      dailyLimitMin: z.number().int().min(5).max(240).optional(),
      bedtimeStart: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/).optional(),
      bedtimeEnd: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/).optional(),
      familyTimezone: z.string().min(1).max(100).optional(),
    });

    const parsed = schema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({
        error: 'INVALID_PAYLOAD',
        message: parsed.error.issues[0]?.message || '参数无效',
        details: parsed.error.flatten(),
      });
    }

    const { familyTimezone, pin, clearPin, hiddenCharacterIds, ...restPatch } = parsed.data;
    if (familyTimezone !== undefined) {
      if (!isValidTimeZone(familyTimezone)) {
        return reply.status(400).send({
          error: 'INVALID_TIMEZONE',
          message: '无效的 IANA 时区标识，例如 Asia/Shanghai',
        });
      }
      saveFamilyTimeZone(db, familyTimezone);
    }

    const updateFields: Partial<typeof childrenTable.$inferInsert> = { ...restPatch };
    if (clearPin || pin === null) {
      updateFields.pinHash = null;
    } else if (typeof pin === 'string') {
      updateFields.pinHash = hashSecret(pin);
    }
    if (hiddenCharacterIds !== undefined) {
      updateFields.hiddenCharacterIdsJson = JSON.stringify(Array.from(new Set(hiddenCharacterIds)));
    }

    if (Object.keys(updateFields).length > 0) {
      db.update(childrenTable)
        .set(updateFields)
        .where(eq(childrenTable.id, childId))
        .run();
    }

    const updated = db.select().from(childrenTable).where(eq(childrenTable.id, childId)).get()!;
    return {
      ok: true,
      child: toChildProfileDTO(db, updated),
      familyTimezone: getFamilyTimeZone(db),
    };
  });

  app.delete('/api/parent/children/:childId', pinGuard, async (request, reply) => {
    const { childId } = request.params as { childId: string };
    const allChildren = db.select({ id: childrenTable.id }).from(childrenTable).all();
    const exists = allChildren.some((c) => c.id === childId);
    if (!exists) {
      return reply.status(404).send({ error: 'CHILD_NOT_FOUND', message: '未找到该孩子档案' });
    }
    if (allChildren.length <= 1) {
      return reply.status(400).send({
        error: 'LAST_CHILD_CANNOT_DELETE',
        message: '至少需要保留 1 个孩子档案，无法删除最后一个孩子。',
      });
    }

    db.delete(childrenTable).where(eq(childrenTable.id, childId)).run();
    return { ok: true, deletedId: childId };
  });

  app.put(
    '/api/parent/children/:childId/characters/:characterId/visibility',
    pinGuard,
    async (request, reply) => {
      const { childId, characterId } = request.params as {
        childId: string;
        characterId: string;
      };
      const body = z.object({ visible: z.boolean() }).safeParse(request.body ?? {});
      if (!body.success) {
        return reply.status(400).send({ error: 'INVALID_PAYLOAD' });
      }

      const child = db.select().from(childrenTable).where(eq(childrenTable.id, childId)).get();
      if (!child) {
        return reply.status(404).send({ error: 'CHILD_NOT_FOUND' });
      }
      const ch = db
        .select({ id: charactersTable.id })
        .from(charactersTable)
        .where(eq(charactersTable.id, characterId))
        .get();
      if (!ch) {
        return reply.status(404).send({ error: 'CHARACTER_NOT_FOUND' });
      }

      const hiddenSet = new Set(parseHiddenCharacterIds(child.hiddenCharacterIdsJson));
      if (body.data.visible) {
        hiddenSet.delete(characterId);
      } else {
        hiddenSet.add(characterId);
      }
      const nextHidden = Array.from(hiddenSet);
      db.update(childrenTable)
        .set({ hiddenCharacterIdsJson: JSON.stringify(nextHidden) })
        .where(eq(childrenTable.id, childId))
        .run();

      return { ok: true, visible: body.data.visible, hiddenCharacterIds: nextHidden };
    },
  );

  app.post('/api/parent/children/:childId/extend', pinGuard, async (request, reply) => {
    const { childId } = request.params as { childId: string };
    const body = z
      .object({ minutes: z.number().int().min(5).max(60).default(15) })
      .safeParse(request.body ?? {});
    if (!body.success) return reply.status(400).send({ error: 'INVALID_PAYLOAD' });

    const until = new Date(Date.now() + body.data.minutes * 60 * 1000).toISOString();
    db.update(childrenTable)
      .set({ tempExtensionUntil: until })
      .where(eq(childrenTable.id, childId))
      .run();

    return { ok: true, tempExtensionUntil: until };
  });

  // ==========================================
  // Phase 1b: Character Manager AI (strictly isolated from character memory)
  // ==========================================
  app.get('/api/parent/manager/messages', pinGuard, async (request) => {
    const query = request.query as { childId?: string };
    const childId = resolveChildIdOrDefault(db, query.childId);
    return { messages: listManagerMessages(db, childId) };
  });

  app.post('/api/parent/manager/chat', pinGuard, async (request, reply) => {
    const body = z
      .object({
        childId: z.string().min(1).optional(),
        message: z.string().min(1).max(2000),
      })
      .safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: 'INVALID_PAYLOAD' });

    const childId = resolveChildIdOrDefault(db, body.data.childId);
    const managerRuntime = modelResolver.resolve('manager');
    const compactorRuntime = modelResolver.resolve('post_session');
    const turn = await runManagerChatTurn(
      db,
      managerRuntime,
      childId,
      body.data.message,
      compactorRuntime,
    );
    return turn;
  });

  app.delete('/api/parent/manager/messages', pinGuard, async (request) => {
    const query = request.query as { childId?: string };
    const childId = resolveChildIdOrDefault(db, query.childId);
    clearManagerMessages(db, childId);
    return { ok: true };
  });

  // ==========================================
  // Phase 1b: Whispers Board
  // ==========================================
  app.get('/api/parent/whispers', pinGuard, async (request) => {
    const query = request.query as { childId?: string };
    const childId = resolveChildIdOrDefault(db, query.childId);
    return { whispers: listWhispersForChild(db, childId) };
  });

  app.post('/api/parent/whispers', pinGuard, async (request, reply) => {
    const body = z
      .object({
        childId: z.string().min(1).optional(),
        scope: WhisperScopeSchema.default('global'),
        characterId: z.string().nullable().optional(),
        goal: z.string().min(2).max(500),
        expiresAt: z.string().nullable().optional(),
      })
      .safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: 'INVALID_PAYLOAD' });

    const whisper = createWhisper(db, {
      ...body.data,
      childId: resolveChildIdOrDefault(db, body.data.childId),
    });
    return { whisper };
  });

  app.patch('/api/parent/whispers/:whisperId', pinGuard, async (request, reply) => {
    const { whisperId } = request.params as { whisperId: string };
    const body = z
      .object({
        goal: z.string().min(2).max(500).optional(),
        status: WhisperStatusSchema.optional(),
        expiresAt: z.string().nullable().optional(),
      })
      .safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: 'INVALID_PAYLOAD' });

    const whisper = updateWhisper(db, whisperId, body.data);
    if (!whisper) return reply.status(404).send({ error: 'NOT_FOUND' });
    return { whisper };
  });

  app.delete('/api/parent/whispers/:whisperId', pinGuard, async (request) => {
    const { whisperId } = request.params as { whisperId: string };
    deleteWhisper(db, whisperId);
    return { ok: true };
  });

  // ==========================================
  // Phase 1b: Character Workshop
  // ==========================================
  const mapCharacterRow = (
    ch: typeof charactersTable.$inferSelect,
    rel?: typeof childCharacterRelationsTable.$inferSelect,
    visibleForChild = true,
  ): ParentCharacterDTO => ({
    id: ch.id,
    slug: ch.slug,
    name: ch.name,
    lore: JSON.parse(ch.loreJson) as CharacterLore,
    voiceProvider: ch.voiceProvider,
    voiceId: ch.voiceId,
    expressions: JSON.parse(ch.expressionsJson) as Record<CharacterExpression, string>,
    peerRelations: JSON.parse(ch.peerRelationsJson) as PeerRelation[],
    modelOverride: parseCharacterModelOverride(ch.modelOverrideJson),
    isActive: ch.isActive,
    visibleForChild,
    hasMet: rel?.hasMet ?? false,
    relationshipStage: (rel?.relationshipStage as RelationshipStage | undefined) ?? 'first_meet',
    sessionCount: rel?.sessionCount ?? 0,
    createdAt: ch.createdAt,
  });

  // ==========================================
  // Model & Voice Configuration Center
  // ==========================================
  app.get('/api/parent/model-settings', pinGuard, async () => {
    const stored = getStoredModelSettings(db, config);
    return toPublicModelSettingsDTO(stored, forceMockAi);
  });

  app.put('/api/parent/model-settings', pinGuard, async (request, reply) => {
    const parsed = ModelSettingsUpdateSchema.safeParse(request.body);
    if (!parsed.success) {
      const summary = parsed.error.issues
        .map((i) => `${i.path.join('.') || 'root'}: ${i.message}`)
        .join('；');
      request.log.warn({ issues: parsed.error.issues }, 'Invalid model-settings payload');
      return reply.status(400).send({
        error: 'INVALID_PAYLOAD',
        message: summary || 'INVALID_PAYLOAD',
        details: parsed.error.flatten(),
      });
    }
    const saved = saveModelSettings(db, config, parsed.data);
    return toPublicModelSettingsDTO(saved, forceMockAi);
  });

  app.post('/api/parent/model-settings/test', pinGuard, async (request, reply) => {
    const body = z
      .object({
        slotId: ModelSlotIdSchema.optional(),
        providerId: z.string().min(1).max(64).optional(),
        modelId: z.string().min(1).max(200).optional(),
        thinkingLevel: ModelThinkingLevelSchema.optional(),
      })
      .safeParse(request.body ?? {});
    if (!body.success) {
      return reply.status(400).send({ error: 'INVALID_PAYLOAD', details: body.error.flatten() });
    }
    return modelResolver.testModelConnection(body.data);
  });

  app.post('/api/parent/model-settings/test-voice', pinGuard, async () => {
    return modelResolver.testVoiceConnection();
  });

  // ==========================================
  // Full System Config Export / Import
  // ==========================================
  app.get('/api/parent/config/export', pinGuard, async () => {
    return exportFullConfigBundle(db, config);
  });

  app.post('/api/parent/config/import', pinGuard, async (request, reply) => {
    const parsed = ConfigImportRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: 'INVALID_CONFIG_BUNDLE', details: parsed.error.flatten() });
    }
    return importFullConfigBundle(db, config, parsed.data);
  });

  app.get('/api/parent/characters', pinGuard, async (request) => {
    const query = (request.query as { childId?: string }) ?? {};
    const childRow = query.childId
      ? db.select().from(childrenTable).where(eq(childrenTable.id, query.childId)).get()
      : db.select().from(childrenTable).orderBy(asc(childrenTable.createdAt)).get();

    const relRows = childRow
      ? db
          .select()
          .from(childCharacterRelationsTable)
          .where(eq(childCharacterRelationsTable.childId, childRow.id))
          .all()
      : [];
    const relMap = new Map(relRows.map((r) => [r.characterId, r]));
    const hiddenSet = new Set(parseHiddenCharacterIds(childRow?.hiddenCharacterIdsJson));

    const rows = db.select().from(charactersTable).orderBy(asc(charactersTable.createdAt)).all();
    return {
      characters: rows.map((ch) =>
        mapCharacterRow(ch, relMap.get(ch.id), !hiddenSet.has(ch.id)),
      ),
    };
  });

  app.post('/api/parent/characters/generate-draft', pinGuard, async (request, reply) => {
    const partialLoreSchema = z.object({
      identity: z.string().max(300).optional(),
      personality: z.array(z.string()).optional(),
      hobbies: z.array(z.string()).optional(),
      quirks: z.array(z.string()).optional(),
      catchphrases: z.array(z.string()).optional(),
      speakingStyle: z.string().max(300).optional(),
      favoriteTopics: z.array(z.string()).optional(),
      themeColor: z.string().max(20).optional(),
      accentColor: z.string().max(20).optional(),
      greetingHint: z.string().max(100).optional(),
      appearancePrompt: z.string().max(600).optional(),
    });

    const body = z
      .object({
        prompt: z.string().max(600).optional(),
        revisionInstruction: z.string().max(600).optional(),
        currentDraft: z
          .object({
            name: z.string().max(30).optional(),
            voiceId: z.string().max(100).optional(),
            lore: partialLoreSchema.optional(),
          })
          .optional(),
      })
      .refine(
        (val) => Boolean(val.prompt?.trim() || val.revisionInstruction?.trim()),
        { message: '请输入角色想法或修改意见' },
      )
      .safeParse(request.body ?? {});

    if (!body.success) {
      return reply.status(400).send({
        error: 'INVALID_PAYLOAD',
        message: '请输入角色想法或修改意见',
        details: body.error.flatten(),
      });
    }

    try {
      const runtime = modelResolver.resolve('character_generator');
      const result = await generateAiCharacterDraft(runtime, {
        prompt: body.data.prompt,
        revisionInstruction: body.data.revisionInstruction,
        currentDraft: body.data.currentDraft,
      });
      return { result };
    } catch (err) {
      if (err instanceof CharacterGenerationError) {
        const status = err.code === 'CHARACTER_AI_UNAVAILABLE' ? 400 : 502;
        return reply.status(status).send({ error: err.code, message: err.message });
      }
      const message = err instanceof Error ? err.message : 'AI 生成角色失败';
      return reply.status(502).send({ error: 'CHARACTER_GENERATION_FAILED', message });
    }
  });

  app.post('/api/parent/characters', pinGuard, async (request, reply) => {
    const body = z
      .object({
        name: z.string().min(1).max(30),
        slug: z.string().min(1).max(40).optional(),
        voiceId: z.string().min(1).default('multi_female_tuanzi_v3_uranus_bigtts'),
        lore: CharacterLoreInputSchema,
        modelOverride: CharacterModelOverrideSchema.nullable().optional(),
      })
      .safeParse(request.body);
    if (!body.success) {
      return reply.status(400).send({ error: 'INVALID_PAYLOAD', details: body.error.flatten() });
    }

    let baseSlug = (body.data.slug ?? `char-${Date.now().toString(36)}`)
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '-');
    const slugExists = db
      .select({ id: charactersTable.id })
      .from(charactersTable)
      .where(eq(charactersTable.slug, baseSlug))
      .get();
    if (slugExists) {
      baseSlug = `${baseSlug}-${crypto.randomUUID().slice(0, 4)}`;
    }
    const id = `char_${crypto.randomUUID().slice(0, 8)}`;
    const expressions = generateCharacterSvgExpressions(
      config.uploadsDir,
      baseSlug,
      body.data.name,
      body.data.lore.themeColor,
      body.data.lore.accentColor,
    );
    const now = new Date().toISOString();

    db.insert(charactersTable)
      .values({
        id,
        slug: baseSlug,
        name: body.data.name.trim(),
        loreJson: JSON.stringify(body.data.lore),
        voiceProvider: 'volcengine',
        voiceId: body.data.voiceId,
        expressionsJson: JSON.stringify(expressions),
        peerRelationsJson: '[]',
        modelOverrideJson: body.data.modelOverride ? JSON.stringify(body.data.modelOverride) : null,
        isActive: true,
        createdAt: now,
      })
      .run();

    const created = db.select().from(charactersTable).where(eq(charactersTable.id, id)).get()!;
    return { character: mapCharacterRow(created) };
  });

  app.patch('/api/parent/characters/:characterId', pinGuard, async (request, reply) => {
    const { characterId } = request.params as { characterId: string };
    const existing = db
      .select()
      .from(charactersTable)
      .where(eq(charactersTable.id, characterId))
      .get();
    if (!existing) return reply.status(404).send({ error: 'NOT_FOUND' });

    const body = z
      .object({
        name: z.string().min(1).max(30).optional(),
        voiceId: z.string().min(1).optional(),
        lore: CharacterLoreInputSchema.optional(),
        modelOverride: CharacterModelOverrideSchema.nullable().optional(),
        isActive: z.boolean().optional(),
      })
      .safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: 'INVALID_PAYLOAD' });

    const nextModelOverrideJson =
      body.data.modelOverride === undefined
        ? existing.modelOverrideJson
        : body.data.modelOverride === null
          ? null
          : JSON.stringify(body.data.modelOverride);

    db.update(charactersTable)
      .set({
        name: body.data.name ? body.data.name.trim() : existing.name,
        voiceId: body.data.voiceId ?? existing.voiceId,
        loreJson: body.data.lore ? JSON.stringify(body.data.lore) : existing.loreJson,
        modelOverrideJson: nextModelOverrideJson,
        isActive: body.data.isActive !== undefined ? body.data.isActive : existing.isActive,
      })
      .where(eq(charactersTable.id, characterId))
      .run();

    const updated = db
      .select()
      .from(charactersTable)
      .where(eq(charactersTable.id, characterId))
      .get()!;
    return { character: mapCharacterRow(updated) };
  });

  app.delete('/api/parent/characters/:characterId', pinGuard, async (request, reply) => {
    const { characterId } = request.params as { characterId: string };
    const existing = db
      .select()
      .from(charactersTable)
      .where(eq(charactersTable.id, characterId))
      .get();
    if (!existing) return reply.status(404).send({ error: 'NOT_FOUND' });

    db.transaction((tx) => {
      // Remove character-scoped whispers so they don't become orphaned when character_id is SET NULL
      tx.delete(whispersTable).where(eq(whispersTable.characterId, characterId)).run();

      // Remove references to the deleted character from other characters' peerRelations
      const otherChars = tx
        .select({ id: charactersTable.id, peerRelationsJson: charactersTable.peerRelationsJson })
        .from(charactersTable)
        .where(ne(charactersTable.id, characterId))
        .all();

      for (const other of otherChars) {
        try {
          const peers = JSON.parse(other.peerRelationsJson) as PeerRelation[];
          if (!Array.isArray(peers)) continue;
          const filtered = peers.filter((p) => p.characterSlug !== existing.slug);
          if (filtered.length !== peers.length) {
            tx.update(charactersTable)
              .set({ peerRelationsJson: JSON.stringify(filtered) })
              .where(eq(charactersTable.id, other.id))
              .run();
          }
        } catch {
          // ignore malformed peerRelationsJson
        }
      }

      // Prune deleted characterId from every child's hiddenCharacterIdsJson
      const allChildren = tx
        .select({ id: childrenTable.id, hiddenCharacterIdsJson: childrenTable.hiddenCharacterIdsJson })
        .from(childrenTable)
        .all();
      for (const child of allChildren) {
        const hidden = parseHiddenCharacterIds(child.hiddenCharacterIdsJson);
        const filtered = hidden.filter((id) => id !== characterId);
        if (filtered.length !== hidden.length) {
          tx.update(childrenTable)
            .set({ hiddenCharacterIdsJson: JSON.stringify(filtered) })
            .where(eq(childrenTable.id, child.id))
            .run();
        }
      }

      // Hard delete the character (cascades relations, sessions, messages, safety_alerts, exploration_cards)
      tx.delete(charactersTable).where(eq(charactersTable.id, characterId)).run();
    });

    // Clean up any uploaded/generated custom avatar files on disk
    const safeSlug = existing.slug.replace(/[^a-z0-9_-]/gi, '-').toLowerCase();
    const avatarsRoot = path.resolve(config.uploadsDir, 'avatars');
    const targetDir = path.resolve(avatarsRoot, safeSlug);
    if (safeSlug && targetDir.startsWith(`${avatarsRoot}${path.sep}`)) {
      try {
        fs.rmSync(targetDir, { recursive: true, force: true });
      } catch (err) {
        request.log.warn({ err, targetDir }, 'Failed to clean up deleted character avatar directory');
      }
    }

    return { ok: true, deletedId: characterId };
  });

  app.post('/api/parent/characters/:characterId/reset-memory', pinGuard, async (request, reply) => {
    const { characterId } = request.params as { characterId: string };
    const existing = db
      .select()
      .from(charactersTable)
      .where(eq(charactersTable.id, characterId))
      .get();
    if (!existing) return reply.status(404).send({ error: 'NOT_FOUND' });

    const body = z
      .object({ childId: z.string().min(1).optional() })
      .safeParse(request.body ?? {});
    if (!body.success) {
      return reply.status(400).send({ error: 'INVALID_PAYLOAD', details: body.error.flatten() });
    }
    const targetChildId = body.data.childId;
    const lore = JSON.parse(existing.loreJson) as CharacterLore;
    const now = new Date().toISOString();
    const today = formatLocalDate(new Date(), getFamilyTimeZone(db));

    let deletedSessions = 0;
    let deletedCards = 0;
    let clearedWhisperProgress = 0;

    db.transaction((tx) => {
      // 1. Delete sessions for this character (cascades messages and safety_alerts)
      const sessionCond = targetChildId
        ? and(eq(sessionsTable.characterId, characterId), eq(sessionsTable.childId, targetChildId))
        : eq(sessionsTable.characterId, characterId);
      const sessRes = tx.delete(sessionsTable).where(sessionCond).run();
      deletedSessions = sessRes.changes;

      // 2. Delete exploration cards for this character
      const cardCond = targetChildId
        ? and(
            eq(explorationCardsTable.characterId, characterId),
            eq(explorationCardsTable.childId, targetChildId),
          )
        : eq(explorationCardsTable.characterId, characterId);
      const cardRes = tx.delete(explorationCardsTable).where(cardCond).run();
      deletedCards = cardRes.changes;

      // 3. Reset child_character_relations back to first_meet
      const relCond = targetChildId
        ? and(
            eq(childCharacterRelationsTable.characterId, characterId),
            eq(childCharacterRelationsTable.childId, targetChildId),
          )
        : eq(childCharacterRelationsTable.characterId, characterId);
      tx.update(childCharacterRelationsTable)
        .set({
          hasMet: false,
          relationshipStage: 'first_meet',
          effectiveTurns: 0,
          sessionCount: 0,
          childPreferredName: null,
          memoryJson: JSON.stringify(EMPTY_MEMORY),
          todayStatus: lore.greetingHint ?? null,
          todayStatusDate: today,
          updatedAt: now,
        })
        .where(relCond)
        .run();

      // 4. Remove whisper progress log entries produced by this character (preserving whisper tasks)
      const whisperRows = targetChildId
        ? tx
            .select()
            .from(whispersTable)
            .where(eq(whispersTable.childId, targetChildId))
            .all()
        : tx.select().from(whispersTable).all();

      for (const w of whisperRows) {
        try {
          const log = JSON.parse(w.progressLogJson) as WhisperProgressEntry[];
          if (!Array.isArray(log) || log.length === 0) continue;
          const filtered = log.filter((entry) => entry.characterId !== characterId);
          if (filtered.length !== log.length) {
            clearedWhisperProgress += log.length - filtered.length;
            tx.update(whispersTable)
              .set({
                progressLogJson: JSON.stringify(filtered),
                updatedAt: now,
              })
              .where(eq(whispersTable.id, w.id))
              .run();
          }
        } catch {
          // ignore malformed progressLogJson
        }
      }
    });

    const result: ResetCharacterMemoryResultDTO = {
      ok: true,
      characterId,
      deletedSessions,
      deletedCards,
      clearedWhisperProgress,
    };
    return result;
  });

  app.post('/api/parent/characters/:characterId/generate-avatars', pinGuard, async (request, reply) => {
    const { characterId } = request.params as { characterId: string };
    const existing = db
      .select()
      .from(charactersTable)
      .where(eq(charactersTable.id, characterId))
      .get();
    if (!existing) return reply.status(404).send({ error: 'NOT_FOUND' });

    const lore = JSON.parse(existing.loreJson) as CharacterLore;
    const expressions = generateCharacterSvgExpressions(
      config.uploadsDir,
      existing.slug,
      existing.name,
      lore.themeColor,
      lore.accentColor,
    );

    db.update(charactersTable)
      .set({ expressionsJson: JSON.stringify(expressions) })
      .where(eq(charactersTable.id, characterId))
      .run();

    const updated = db
      .select()
      .from(charactersTable)
      .where(eq(charactersTable.id, characterId))
      .get()!;
    return { character: mapCharacterRow(updated) };
  });

  app.post('/api/parent/characters/:characterId/avatars/preview', pinGuard, async (request, reply) => {
    const { characterId } = request.params as { characterId: string };
    const existing = db
      .select()
      .from(charactersTable)
      .where(eq(charactersTable.id, characterId))
      .get();
    if (!existing) return reply.status(404).send({ error: 'NOT_FOUND' });

    const body = z
      .object({
        appearancePrompt: z.string().max(600).optional(),
        styleTags: z.array(z.string().min(1).max(30)).max(8).optional(),
        currentDraft: AvatarSvgDraftSchema.optional(),
        revisionInstruction: z.string().max(500).optional(),
        targetExpression: z.union([CharacterExpressionSchema, z.literal('all')]).optional(),
        useFallbackTemplate: z.boolean().optional(),
      })
      .safeParse(request.body ?? {});
    if (!body.success) {
      return reply.status(400).send({ error: 'INVALID_PAYLOAD', details: body.error.flatten() });
    }

    const lore = JSON.parse(existing.loreJson) as CharacterLore;
    if (body.data.useFallbackTemplate) {
      const draft = buildFallbackAvatarDraft(existing.name, lore.themeColor, lore.accentColor);
      return {
        preview: {
          draft,
          svgs: composeAvatarSvgs(draft),
          promptUsed: body.data.appearancePrompt ?? lore.appearancePrompt ?? '',
          mode: 'fallback' as const,
          modelLabel: '本地默认模板',
        },
      };
    }

    try {
      const runtime = modelResolver.resolve('avatar_generator');
      const preview = await generateAiCharacterAvatarDraft(runtime, {
        name: existing.name,
        lore,
        appearancePrompt: body.data.appearancePrompt ?? lore.appearancePrompt,
        styleTags: body.data.styleTags,
        currentDraft: body.data.currentDraft,
        revisionInstruction: body.data.revisionInstruction,
        targetExpression: body.data.targetExpression,
      });
      return { preview };
    } catch (err) {
      if (err instanceof AvatarGenerationError) {
        const status = err.code === 'AVATAR_AI_UNAVAILABLE' ? 400 : 502;
        return reply.status(status).send({ error: err.code, message: err.message });
      }
      const message = err instanceof Error ? err.message : '生成头像失败';
      return reply.status(502).send({ error: 'AVATAR_GENERATION_FAILED', message });
    }
  });

  app.post('/api/parent/characters/:characterId/avatars/apply', pinGuard, async (request, reply) => {
    const { characterId } = request.params as { characterId: string };
    const existing = db
      .select()
      .from(charactersTable)
      .where(eq(charactersTable.id, characterId))
      .get();
    if (!existing) return reply.status(404).send({ error: 'NOT_FOUND' });

    const body = z
      .object({
        draft: AvatarSvgDraftSchema,
        appearancePrompt: z.string().max(600).optional(),
      })
      .safeParse(request.body);
    if (!body.success) {
      return reply.status(400).send({ error: 'INVALID_PAYLOAD', details: body.error.flatten() });
    }

    const svgs = composeAvatarSvgs(body.data.draft);
    const expressions = saveCharacterAvatarSvgs(config.uploadsDir, existing.slug, svgs);

    const lore = JSON.parse(existing.loreJson) as CharacterLore;
    const nextLore: CharacterLore =
      body.data.appearancePrompt !== undefined
        ? {
            ...lore,
            appearancePrompt: body.data.appearancePrompt.trim() || undefined,
          }
        : lore;

    db.update(charactersTable)
      .set({
        expressionsJson: JSON.stringify(expressions),
        loreJson: JSON.stringify(nextLore),
      })
      .where(eq(charactersTable.id, characterId))
      .run();

    const updated = db
      .select()
      .from(charactersTable)
      .where(eq(charactersTable.id, characterId))
      .get()!;
    return { character: mapCharacterRow(updated) };
  });

  app.post('/api/parent/characters/:characterId/avatars/reset-builtin', pinGuard, async (request, reply) => {
    const { characterId } = request.params as { characterId: string };
    const existing = db
      .select()
      .from(charactersTable)
      .where(eq(charactersTable.id, characterId))
      .get();
    if (!existing) return reply.status(404).send({ error: 'NOT_FOUND' });
    if (!BUILTIN_CHARACTER_SLUGS.has(existing.slug)) {
      return reply.status(400).send({ error: 'NOT_BUILTIN_CHARACTER', message: '该角色不是内置角色，无法恢复内置形象' });
    }

    const expressions: Record<CharacterExpression, string> = {
      idle: `/avatars/${existing.slug}/idle.svg`,
      listening: `/avatars/${existing.slug}/listening.svg`,
      thinking: `/avatars/${existing.slug}/thinking.svg`,
      happy: `/avatars/${existing.slug}/happy.svg`,
      surprised: `/avatars/${existing.slug}/surprised.svg`,
      comforting: `/avatars/${existing.slug}/comforting.svg`,
      sleepy: `/avatars/${existing.slug}/sleepy.svg`,
    };

    db.update(charactersTable)
      .set({ expressionsJson: JSON.stringify(expressions) })
      .where(eq(charactersTable.id, characterId))
      .run();

    const updated = db
      .select()
      .from(charactersTable)
      .where(eq(charactersTable.id, characterId))
      .get()!;
    return { character: mapCharacterRow(updated) };
  });

  app.post('/api/parent/characters/:characterId/avatar', pinGuard, async (request, reply) => {
    const { characterId } = request.params as { characterId: string };
    const existing = db
      .select()
      .from(charactersTable)
      .where(eq(charactersTable.id, characterId))
      .get();
    if (!existing) return reply.status(404).send({ error: 'NOT_FOUND' });

    const body = z
      .object({
        expression: CharacterExpressionSchema,
        dataUrl: z.string().min(20).max(2_500_000),
      })
      .safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: 'INVALID_PAYLOAD' });

    const match = body.data.dataUrl.match(/^data:image\/(png|jpeg|jpg|webp);base64,(.+)$/i);
    if (!match) return reply.status(400).send({ error: 'UNSUPPORTED_IMAGE_FORMAT' });

    const extMap: Record<string, string> = {
      png: 'png',
      jpeg: 'jpg',
      jpg: 'jpg',
      webp: 'webp',
    };
    const ext = extMap[match[1]!.toLowerCase()] ?? 'png';
    const safeSlug = existing.slug.replace(/[^a-z0-9_-]/gi, '-').toLowerCase();
    const dir = path.join(config.uploadsDir, 'avatars', safeSlug);
    fs.mkdirSync(dir, { recursive: true });

    const filePath = path.join(dir, `${body.data.expression}.${ext}`);
    fs.writeFileSync(filePath, Buffer.from(match[2]!, 'base64'));

    const expressions = JSON.parse(existing.expressionsJson) as Record<CharacterExpression, string>;
    expressions[body.data.expression] = `/uploads/avatars/${safeSlug}/${body.data.expression}.${ext}?v=${Date.now()}`;

    db.update(charactersTable)
      .set({ expressionsJson: JSON.stringify(expressions) })
      .where(eq(charactersTable.id, characterId))
      .run();

    const updated = db
      .select()
      .from(charactersTable)
      .where(eq(charactersTable.id, characterId))
      .get()!;
    return { character: mapCharacterRow(updated) };
  });

  // ==========================================
  // Remote MCP Tools Configuration
  // ==========================================
  app.get('/api/parent/mcp-settings', pinGuard, async () => {
    const stored = getStoredMcpSettings(db);
    return toPublicMcpSettingsDTO(stored);
  });

  app.put('/api/parent/mcp-settings', pinGuard, async (request, reply) => {
    const parsed = McpSettingsUpdateSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({
        error: 'INVALID_PAYLOAD',
        message: parsed.error.issues[0]?.message ?? 'MCP 配置格式不正确',
        details: parsed.error.flatten(),
      });
    }
    const saved = saveMcpSettings(db, parsed.data);
    return toPublicMcpSettingsDTO(saved);
  });

  app.post('/api/parent/mcp-settings/test', pinGuard, async (request, reply) => {
    const parsed = z
      .object({
        serverId: z.string().min(1).max(64).optional(),
        server: McpServerInputSchema.optional(),
      })
      .refine((v) => Boolean(v.serverId || v.server), {
        message: '请提供要测试的 MCP 服务配置或 ID',
      })
      .safeParse(request.body);

    if (!parsed.success) {
      return reply.status(400).send({
        error: 'INVALID_PAYLOAD',
        message: parsed.error.issues[0]?.message ?? '测试参数不正确',
      });
    }

    const stored = getStoredMcpSettings(db);
    const storedById = parsed.data.serverId
      ? stored.servers.find((s) => s.id === parsed.data.serverId)
      : parsed.data.server
        ? stored.servers.find((s) => s.id === parsed.data.server!.id)
        : undefined;

    let targetServer: {
      id: string;
      url: string;
      transport: 'auto' | 'streamable-http' | 'sse';
      headers: Record<string, string>;
      timeoutMs: number;
    };

    if (parsed.data.server) {
      const input = parsed.data.server;
      const prevHeaders = storedById?.headers ?? {};
      const prevLower = new Map<string, string>();
      for (const [k, v] of Object.entries(prevHeaders)) {
        prevLower.set(k.toLowerCase(), v);
      }
      const headers: Record<string, string> = {};
      for (const h of input.headers) {
        const key = h.key.trim();
        if (!key) continue;
        if (h.keepExisting) {
          const preserved = prevHeaders[key] ?? prevLower.get(key.toLowerCase());
          if (preserved !== undefined) {
            headers[key] = preserved;
            continue;
          }
        }
        if (typeof h.value === 'string' && h.value.length > 0) {
          headers[key] = h.value;
        }
      }
      targetServer = {
        id: input.id.trim(),
        url: input.url.trim(),
        transport: input.transport,
        headers,
        timeoutMs: input.timeoutMs,
      };
    } else {
      if (!storedById) {
        return reply.status(404).send({
          error: 'NOT_FOUND',
          message: '未找到该 MCP 服务，请先保存配置后再测试。',
        });
      }
      targetServer = {
        id: storedById.id,
        url: storedById.url,
        transport: storedById.transport,
        headers: storedById.headers,
        timeoutMs: storedById.timeoutMs,
      };
    }

    const result = await testMcpServerConnection(targetServer);

    // Persist discovered tools & sync timestamp when the server exists in DB
    if (storedById) {
      updateMcpServerSyncResult(db, storedById.id, {
        ...(result.ok ? { tools: result.tools, lastSyncedAt: new Date().toISOString() } : {}),
        lastError: result.ok ? null : (result.error ?? '连接失败'),
      });
    }

    return {
      result,
      settings: toPublicMcpSettingsDTO(getStoredMcpSettings(db)),
    };
  });

  // ==========================================
  // Security: Update Family Password & Parent PIN
  // ==========================================
  app.put('/api/parent/security/credentials', pinGuard, async (request, reply) => {
    const body = z
      .object({
        currentPin: z.string().min(4).max(8),
        newPin: z
          .string()
          .regex(/^\d{4}$/, 'PIN 码需为固定 4 位数字')
          .optional(),
        newFamilyPassword: z.string().min(6, '家庭密码至少 6 位').max(64).optional(),
      })
      .refine((data) => Boolean(data.newPin || data.newFamilyPassword), {
        message: '请至少填写一项需要修改的凭据',
      })
      .safeParse(request.body);

    if (!body.success) {
      return reply.status(400).send({
        error: 'INVALID_PAYLOAD',
        message: body.error.issues[0]?.message ?? '输入格式不正确',
      });
    }

    const pinRow = db
      .select()
      .from(appConfigTable)
      .where(eq(appConfigTable.key, 'parent_pin_hash'))
      .get();

    if (!pinRow || !verifySecret(body.data.currentPin, pinRow.value)) {
      return reply.status(403).send({ error: 'INVALID_PIN', message: '当前家长 PIN 码不正确' });
    }

    const now = new Date().toISOString();
    if (body.data.newPin) {
      db.update(appConfigTable)
        .set({ value: hashSecret(body.data.newPin), updatedAt: now })
        .where(eq(appConfigTable.key, 'parent_pin_hash'))
        .run();
    }

    if (body.data.newFamilyPassword) {
      const existingPwd = db
        .select()
        .from(appConfigTable)
        .where(eq(appConfigTable.key, 'family_password_hash'))
        .get();
      if (existingPwd) {
        db.update(appConfigTable)
          .set({ value: hashSecret(body.data.newFamilyPassword), updatedAt: now })
          .where(eq(appConfigTable.key, 'family_password_hash'))
          .run();
      } else {
        db.insert(appConfigTable)
          .values({
            key: 'family_password_hash',
            value: hashSecret(body.data.newFamilyPassword),
            updatedAt: now,
          })
          .run();
      }
    }

    return {
      ok: true,
      updatedPin: Boolean(body.data.newPin),
      updatedFamilyPassword: Boolean(body.data.newFamilyPassword),
    };
  });
}

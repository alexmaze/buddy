import type { FastifyInstance } from 'fastify';
import type {
  AuditMessageDTO,
  CharacterExpression,
  ChildProfileDTO,
  DailyEmotionPoint,
  EmotionLabel,
  ParentDashboardDTO,
  SafetyAlertDTO,
  SafetyCategory,
  SafetyLevel,
  SessionSummaryDTO,
  SubtitleMode,
} from '@buddy/shared';
import { SubtitleModeSchema } from '@buddy/shared';
import { and, asc, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { BuddyModelRuntime } from '../agent/modelFactory.js';
import type { AppConfig } from '../config.js';
import type { BuddyDB } from '../db/client.js';
import {
  charactersTable,
  childrenTable,
  messagesTable,
  safetyAlertsTable,
  sessionsTable,
} from '../db/schema.js';
import { requireParentPin } from '../services/authService.js';
import { formatLocalDate, getGuardrailStatus } from '../services/guardrailService.js';
import type { ASRProvider, TTSProvider } from '../voice/interfaces.js';

const EMPTY_EMOTION_COUNTS = (): Record<EmotionLabel, number> => ({
  happy: 0,
  calm: 0,
  excited: 0,
  sad: 0,
  anxious: 0,
  angry: 0,
});

export function registerParentRoutes(
  app: FastifyInstance,
  db: BuddyDB,
  config: AppConfig,
  aiRuntime: BuddyModelRuntime,
  voiceProviders: { asr: ASRProvider; tts: TTSProvider },
): void {
  const pinGuard = { preHandler: requireParentPin(config) };

  app.get('/api/parent/dashboard', pinGuard, async (request, reply) => {
    const { childId } = (request.query as { childId?: string }) ?? {};
    const childRow = childId
      ? db.select().from(childrenTable).where(eq(childrenTable.id, childId)).get()
      : db.select().from(childrenTable).get();

    if (!childRow) {
      return reply.status(404).send({ error: 'CHILD_NOT_FOUND' });
    }

    const guardrail = getGuardrailStatus(db, childRow.id);
    const childDto: ChildProfileDTO = {
      id: childRow.id,
      name: childRow.name,
      ageGroup: childRow.ageGroup as '7yo' | '2yo',
      subtitleMode: childRow.subtitleMode as SubtitleMode,
      singleSessionReminderMin: childRow.singleSessionReminderMin,
      dailyLimitMin: childRow.dailyLimitMin,
      bedtimeStart: childRow.bedtimeStart,
      bedtimeEnd: childRow.bedtimeEnd,
      tempExtensionUntil: childRow.tempExtensionUntil,
      todayUsedSeconds: guardrail.todayUsedSeconds,
    };

    const charRows = db.select().from(charactersTable).all();
    const charNameMap = new Map(charRows.map((c) => [c.id, c.name]));

    const sessions = db
      .select()
      .from(sessionsTable)
      .where(eq(sessionsTable.childId, childRow.id))
      .orderBy(desc(sessionsTable.startedAt))
      .limit(40)
      .all();

    // Build 7-day emotion barometer
    const days: DailyEmotionPoint[] = [];
    const dayMap = new Map<string, DailyEmotionPoint>();
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const dateStr = formatLocalDate(d);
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
      const dateStr = s.startedAt.slice(0, 10);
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

    const unresolvedAlerts = db
      .select()
      .from(safetyAlertsTable)
      .where(
        and(
          eq(safetyAlertsTable.childId, childRow.id),
          eq(safetyAlertsTable.isResolved, false),
        ),
      )
      .all();

    const payload: ParentDashboardDTO = {
      child: childDto,
      emotionBarometer: days,
      recentSummaries,
      unresolvedAlertCount: unresolvedAlerts.length,
      aiMode: {
        llmMode: aiRuntime.mode,
        asrMode: voiceProviders.asr.mode,
        ttsMode: voiceProviders.tts.mode,
      },
    };

    return payload;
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

  app.put('/api/parent/children/:childId', pinGuard, async (request, reply) => {
    const { childId } = request.params as { childId: string };
    const schema = z.object({
      name: z.string().min(1).max(20).optional(),
      subtitleMode: SubtitleModeSchema.optional(),
      singleSessionReminderMin: z.number().int().min(5).max(120).optional(),
      dailyLimitMin: z.number().int().min(5).max(240).optional(),
      bedtimeStart: z.string().regex(/^\d{2}:\d{2}$/).optional(),
      bedtimeEnd: z.string().regex(/^\d{2}:\d{2}$/).optional(),
    });

    const parsed = schema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: 'INVALID_PAYLOAD', details: parsed.error.flatten() });
    }

    db.update(childrenTable)
      .set(parsed.data)
      .where(eq(childrenTable.id, childId))
      .run();

    return { ok: true };
  });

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
}

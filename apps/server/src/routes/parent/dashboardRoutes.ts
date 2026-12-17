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
} from '@buddy/shared';
import { asc, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { safeJsonParse } from '../../agent/oneShotLlm.js';
import {
  charactersTable,
  childrenTable,
  messagesTable,
  safetyAlertsTable,
  sessionsTable,
} from '../../db/schema.js';
import { getFamilyTimeZone } from '../../services/environmentContext.js';
import { formatLocalDate } from '../../services/guardrailService.js';
import { type ParentRouteContext, toChildProfileDTO } from './shared.js';

const EMPTY_EMOTION_COUNTS = (): Record<EmotionLabel, number> => ({
  happy: 0,
  calm: 0,
  excited: 0,
  sad: 0,
  anxious: 0,
  angry: 0,
});

export function registerParentDashboardRoutes(ctx: ParentRouteContext): void {
  const { app, db, modelResolver, debugController, pinGuard } = ctx;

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
      excerpts: safeJsonParse(r.excerptJson, []),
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
}

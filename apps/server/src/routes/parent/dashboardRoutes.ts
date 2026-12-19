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
import { and, asc, count, inArray, desc, eq, gt, gte, lt, ne, or } from 'drizzle-orm';
import { z } from 'zod';
import type { BuddyDB } from '../../db/client.js';
import {
  charactersTable,
  childrenTable,
  messagesTable,
  safetyAlertsTable,
  sessionsTable,
} from '../../db/schema.js';
import { getFamilyTimeZone } from '../../services/environmentContext.js';
import { formatLocalDate } from '../../services/guardrailService.js';
import { decodeCursor, encodeCursor, parseLimit } from '../pagination.js';
import { type ParentRouteContext, resolveChildIdOrDefault, toChildProfileDTO } from './shared.js';

const EMPTY_EMOTION_COUNTS = (): Record<EmotionLabel, number> => ({
  happy: 0,
  calm: 0,
  excited: 0,
  sad: 0,
  anxious: 0,
  angry: 0,
});

function querySessionSummariesPage(
  db: BuddyDB,
  childId: string,
  charNameMap: Map<string, string>,
  limit: number,
  cursorRaw?: unknown,
): { sessions: SessionSummaryDTO[]; hasMore: boolean; nextCursor: string | null } {
  const cursor = decodeCursor(cursorRaw);
  const summarizedCond = and(ne(sessionsTable.summaryText, ''), eq(sessionsTable.status, 'summarized'));
  const baseCond = and(eq(sessionsTable.childId, childId), summarizedCond);
  const whereCond = cursor
    ? and(
        baseCond,
        or(
          lt(sessionsTable.startedAt, cursor.ts),
          and(eq(sessionsTable.startedAt, cursor.ts), lt(sessionsTable.id, cursor.id)),
        ),
      )
    : baseCond;

  const rows = db
    .select()
    .from(sessionsTable)
    .where(whereCond)
    .orderBy(desc(sessionsTable.startedAt), desc(sessionsTable.id))
    .limit(limit + 1)
    .all();

  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;
  const lastRow = pageRows[pageRows.length - 1];
  const nextCursor = hasMore && lastRow ? encodeCursor(lastRow.startedAt, lastRow.id) : null;

  // Notice: strictly NO raw transcripts returned here!
  const sessions: SessionSummaryDTO[] = pageRows.map((s) => ({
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

  return { sessions, hasMore, nextCursor };
}

export function registerParentDashboardRoutes(ctx: ParentRouteContext): void {
  const { app, db, modelResolver, debugController, pinGuard } = ctx;

  const debugPanelAvailable = ctx.config.nodeEnv !== 'production' || ctx.config.allowParentDebug === true;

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

    // Query all sessions within the past 8 UTC days so 7 local calendar days are never truncated
    const barometerCutoffIso = new Date(Date.now() - 8 * 86_400_000).toISOString();
    const recentWeekSessions = db
      .select({
        startedAt: sessionsTable.startedAt,
        durationSeconds: sessionsTable.durationSeconds,
        emotionLabel: sessionsTable.emotionLabel,
      })
      .from(sessionsTable)
      .where(
        and(
          eq(sessionsTable.childId, childRow.id),
          eq(sessionsTable.status, 'summarized'),
          ne(sessionsTable.summaryText, ''),
          gte(sessionsTable.startedAt, barometerCutoffIso),
        ),
      )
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

    for (const s of recentWeekSessions) {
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

    const firstSummaryPage = querySessionSummariesPage(db, childRow.id, charNameMap, 15);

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

    const reviewQueue = { pending: 0, failed: 0 };
    const groups = db.select({ status: sessionsTable.status, n: count() }).from(sessionsTable)
      .where(and(eq(sessionsTable.childId, childRow.id),
        inArray(sessionsTable.status, ['pending', 'summarizing', 'failed'])))
      .groupBy(sessionsTable.status).all();
    for (const group of groups) {
      if (group.status === 'failed') reviewQueue.failed += group.n;
      else reviewQueue.pending += group.n;
    }
    const payload: ParentDashboardDTO = {
      reviewQueue,
      child: childDto,
      children: childrenDtos,
      familyTimezone,
      emotionBarometer: days,
      recentSummaries: firstSummaryPage.sessions,
      recentSummariesHasMore: firstSummaryPage.hasMore,
      recentSummariesNextCursor: firstSummaryPage.nextCursor,
      unresolvedAlertCount: unresolvedAlertsByChild[childRow.id] ?? 0,
      unresolvedAlertsByChild,
      debugPanelAvailable,
      debugPanelEnabled: debugPanelAvailable && Boolean(debugController?.isEnabled()),
      aiMode: {
        llmMode: companionRuntime.mode,
        asrMode: voiceRuntime.asr.mode,
        ttsMode: voiceRuntime.tts.mode,
      },
    };

    return payload;
  });

  app.post('/api/parent/children/:childId/retry-reviews', pinGuard, async (request) => {
    const { childId } = request.params as { childId: string };
    const result = db.update(sessionsTable).set({ status: 'pending', reviewAttempts: 0, nextReviewAt: 0 })
      .where(and(eq(sessionsTable.childId, childId), eq(sessionsTable.status, 'failed'))).run();
    if (result.changes) ctx.wakeReviews?.();
    return { queued: result.changes };
  });

  app.get('/api/parent/sessions', pinGuard, async (request) => {
    const query = (request.query as { childId?: string; limit?: string; cursor?: string }) ?? {};
    const childId = resolveChildIdOrDefault(db, query.childId);
    const limit = parseLimit(query.limit, 15, 50);
    const charRows = db.select().from(charactersTable).all();
    const charNameMap = new Map(charRows.map((c) => [c.id, c.name]));

    return querySessionSummariesPage(db, childId, charNameMap, limit, query.cursor);
  });

  app.put('/api/parent/debug-panel', pinGuard, async (request, reply) => {
    if (!debugPanelAvailable) return reply.status(404).send({ error: 'NOT_FOUND' });
    const body = z.object({ enabled: z.boolean() }).safeParse(request.body);
    if (!body.success) {
      return reply.status(400).send({ error: 'INVALID_PAYLOAD' });
    }
    const enabled = debugController ? debugController.setEnabled(body.data.enabled) : false;
    return { ok: true, enabled };
  });

  app.get('/api/parent/alerts', pinGuard, async (request) => {
    const query =
      (request.query as {
        childId?: string;
        status?: string;
        limit?: string;
        cursor?: string;
      }) ?? {};
    const limit = parseLimit(query.limit, 20, 50);
    const cursor = decodeCursor(query.cursor);
    const charRows = db.select().from(charactersTable).all();
    const charNameMap = new Map(charRows.map((c) => [c.id, c.name]));

    const conds = [];
    if (query.childId) {
      conds.push(eq(safetyAlertsTable.childId, query.childId));
    }
    if (query.status === 'unresolved') {
      conds.push(eq(safetyAlertsTable.isResolved, false));
    } else if (query.status === 'resolved') {
      conds.push(eq(safetyAlertsTable.isResolved, true));
    }
    if (cursor) {
      conds.push(
        or(
          lt(safetyAlertsTable.createdAt, cursor.ts),
          and(eq(safetyAlertsTable.createdAt, cursor.ts), lt(safetyAlertsTable.id, cursor.id)),
        ),
      );
    }

    const baseQuery = db.select().from(safetyAlertsTable);
    const filteredQuery = conds.length > 0 ? baseQuery.where(and(...conds)) : baseQuery;
    const rows = filteredQuery
      .orderBy(desc(safetyAlertsTable.createdAt), desc(safetyAlertsTable.id))
      .limit(limit + 1)
      .all();

    const hasMore = rows.length > limit;
    const pageRows = hasMore ? rows.slice(0, limit) : rows;
    const lastRow = pageRows[pageRows.length - 1];
    const nextCursor = hasMore && lastRow ? encodeCursor(lastRow.createdAt, lastRow.id) : null;

    const alerts: SafetyAlertDTO[] = pageRows.map((r) => ({
      id: r.id,
      childId: r.childId,
      characterId: r.characterId,
      characterName: charNameMap.get(r.characterId) ?? r.characterId,
      sessionId: r.sessionId,
      severity: r.severity as 'attention' | 'high_risk',
      category: r.category as SafetyCategory,
      summary: r.summary,
      excerpts: [],
      isResolved: r.isResolved,
      createdAt: r.createdAt,
    }));

    return { alerts, hasMore, nextCursor };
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
  app.get('/api/parent/audit/sessions/:sessionId/messages', pinGuard, async (request, reply) => {
    if (!debugPanelAvailable || !debugController?.isEnabled()) {
      return reply.status(404).send({ error: 'NOT_FOUND' });
    }
    reply.header('Cache-Control', 'no-store');
    const { sessionId } = request.params as { sessionId: string };
    const query = (request.query as { limit?: string; cursor?: string }) ?? {};
    const limit = parseLimit(query.limit, 50, 200);
    const cursor = decodeCursor(query.cursor);

    const baseCond = eq(messagesTable.sessionId, sessionId);
    const whereCond = cursor
      ? and(
          baseCond,
          or(
            gt(messagesTable.createdAt, cursor.ts),
            and(eq(messagesTable.createdAt, cursor.ts), gt(messagesTable.id, cursor.id)),
          ),
        )
      : baseCond;

    const rows = db
      .select()
      .from(messagesTable)
      .where(whereCond)
      .orderBy(asc(messagesTable.createdAt), asc(messagesTable.id))
      .limit(limit + 1)
      .all();

    const hasMore = rows.length > limit;
    const pageRows = hasMore ? rows.slice(0, limit) : rows;
    const lastRow = pageRows[pageRows.length - 1];
    const nextCursor = hasMore && lastRow ? encodeCursor(lastRow.createdAt, lastRow.id) : null;

    const messages: AuditMessageDTO[] = pageRows.map((m) => ({
      id: m.id,
      role: m.role as 'user' | 'assistant',
      content: m.content,
      expression: (m.expression as CharacterExpression | null) ?? null,
      createdAt: m.createdAt,
    }));

    return { messages, hasMore, nextCursor };
  });
}

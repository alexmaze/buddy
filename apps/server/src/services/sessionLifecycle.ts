import { and, eq } from 'drizzle-orm';
import type { BuddyDB } from '../db/client.js';
import { messagesTable, sessionsTable } from '../db/schema.js';
import { getFamilyTimeZone } from './environmentContext.js';
import { addDailyUsageSeconds, formatLocalDate } from './guardrailService.js';

type SessionClock = { sessionId: string; childId: string; startedAtMs: number };

// Divide elapsed whole seconds at local midnight, including DST transitions.
export function accountInterval(db: BuddyDB, childId: string, from: number, until: number) {
  const tz = getFamilyTimeZone(db);
  while (from < until) {
    const day = formatLocalDate(new Date(from), tz);
    let next = until;
    if (formatLocalDate(new Date(until - 1000), tz) !== day) {
      let left = from;
      while (next - left > 1000) {
        const mid = left + Math.floor((next - left) / 2000) * 1000;
        if (formatLocalDate(new Date(mid), tz) === day) left = mid;
        else next = mid;
      }
    }
    addDailyUsageSeconds(db, childId, (next - from) / 1000, new Date(from));
    from = next;
  }
}

// durationSeconds is also the accounting checkpoint. Closing and enqueueing are
// one compare-and-set operation, so repeated closes and deleted sessions are safe.
export function checkpointSession(db: BuddyDB, session: SessionClock, now: number, close = false) {
  return db.transaction((tx) => {
    const active = and(eq(sessionsTable.id, session.sessionId), eq(sessionsTable.status, 'active'));
    const row = tx
      .select({ seconds: sessionsTable.durationSeconds })
      .from(sessionsTable)
      .where(active)
      .get();
    if (!row) return false;
    const hasInput = !!tx
      .select({ id: messagesTable.id })
      .from(messagesTable)
      .where(and(eq(messagesTable.sessionId, session.sessionId), eq(messagesTable.role, 'user')))
      .limit(1)
      .get();
    const seconds = hasInput
      ? Math.max(row.seconds, close ? 1 : 0, Math.floor((now - session.startedAtMs) / 1000))
      : 0;
    if (seconds > row.seconds) {
      accountInterval(
        tx as unknown as BuddyDB,
        session.childId,
        session.startedAtMs + row.seconds * 1000,
        session.startedAtMs + seconds * 1000,
      );
    }
    if (close || seconds !== row.seconds) {
      tx.update(sessionsTable)
        .set({
          durationSeconds: seconds,
          ...(close
            ? {
                status: hasInput ? 'pending' : 'empty',
                endedAt: new Date(now).toISOString(),
                safetyLevel: 'unassessed',
              }
            : {}),
        })
        .where(active)
        .run();
    }
    return true;
  });
}

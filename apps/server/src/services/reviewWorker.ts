import { and, asc, eq, inArray, lte, sql } from 'drizzle-orm';
import type { BuddyDB } from '../db/client.js';
import { sessionsTable as sessions } from '../db/schema.js';
import type { BuddyModelRuntime } from '../agent/modelFactory.js';
import { processCompletedSession } from './postSessionProcessor.js';

// The session row itself is the durable job. Only one process owns this SQLite file.
// No network request runs inside a transaction.
export function startReviewWorker(
  db: BuddyDB,
  runtime: () => BuddyModelRuntime,
  onError: (id?: string) => void,
) {
  // A process restart terminates all live sockets and any outstanding claim.
  db.update(sessions)
    .set({
      status: 'pending',
      nextReviewAt: 0,
      endedAt: sql`coalesce(ended_at, (select max(created_at) from messages where session_id = sessions.id), started_at)`,
      safetyLevel: 'unassessed',
    })
    .where(inArray(sessions.status, ['active', 'summarizing']))
    .run();

  let stopped = false;
  let running: Promise<void> | undefined;
  const shutdown = new AbortController();

  async function drain() {
    while (!stopped) {
      const job = db
        .select({ id: sessions.id })
        .from(sessions)
        .where(and(eq(sessions.status, 'pending'), lte(sessions.nextReviewAt, Date.now())))
        .orderBy(asc(sessions.startedAt), asc(sessions.id))
        .limit(1)
        .get();
      if (!job) break;
      try {
        await processCompletedSession(
          db,
          runtime(),
          job.id,
          AbortSignal.any([shutdown.signal, AbortSignal.timeout(120_000)]),
        );
      } catch {
        if (!stopped) onError(job.id);
        // A later tick handles retries, including errors before the claim.
        break;
      }
    }
  }
  function wake() {
    if (!stopped && !running) {
      running = Promise.resolve()
        .then(drain)
        .catch(() => onError())
        .finally(() => {
          running = undefined;
        });
    }
    return running;
  }
  const timer = setInterval(wake, 5_000);
  timer.unref();
  void wake();
  return {
    wake,
    async stop() {
      stopped = true;
      clearInterval(timer);
      shutdown.abort();
      await running;
    },
  };
}

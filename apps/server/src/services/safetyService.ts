import crypto from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import type { SafetyCategory, SafetyLevel } from '@buddy/shared';
import type { BuddyDB } from '../db/client.js';
import { messagesTable, safetyAlertsTable } from '../db/schema.js';
import { routeSafety, type SafetyDecision } from './safetyRouting.js';
export { urgentSignal } from './safetyRouting.js';

type Evidence = Pick<typeof messagesTable.$inferSelect, 'role' | 'content' | 'createdAt'>;
type Session = { sessionId: string; childId: string; characterId: string };

export function recordAlert(
  db: BuddyDB,
  session: Session,
  severity: Exclude<SafetyLevel, 'normal'>,
  category: SafetyCategory,
  summary: string,
  evidence?: Evidence,
) {
  const previous = db
    .select()
    .from(safetyAlertsTable)
    .where(eq(safetyAlertsTable.sessionId, session.sessionId))
    .all();
  if (
    previous.some(
      (a) => a.category === category && (a.severity === 'high_risk' || a.severity === severity),
    )
  )
    return;
  const excerpt =
    severity === 'high_risk' && evidence?.role === 'user'
      ? [{ role: 'user', content: evidence.content, createdAt: evidence.createdAt }]
      : [];
  db.insert(safetyAlertsTable)
    .values({
      id: 'alert_' + crypto.randomUUID(),
      sessionId: session.sessionId,
      characterId: session.characterId,
      childId: session.childId,
      severity,
      category,
      summary: summary || '对话中出现值得关注的信号，请及时了解孩子的情况。',
      excerptJson: JSON.stringify(excerpt),
      createdAt: new Date().toISOString(),
    })
    .run();
}

export function saveChildMessage(
  db: BuddyDB,
  session: Session,
  content: string,
  decision = routeSafety(content, false),
  provisionalId?: string,
  suggested = false,
) {
  const { signal, state }: SafetyDecision = decision === 'check' ? { state: 'pending' } : decision;
  const message = {
    suggested,
    safetyState: state ?? null,
    id: provisionalId ?? 'msg_' + crypto.randomUUID(),
    sessionId: session.sessionId,
    content,
    createdAt: new Date().toISOString(),
    role: 'user',
  };
  db.transaction((tx) => {
    // Resolve an in-flight safety check in place. An interrupted check remains
    // protected, including when the socket closes before the provider responds.
    if (provisionalId) {
      const changed = tx
        .update(messagesTable)
        .set({ safetyState: message.safetyState, suggested })
        .where(and(eq(messagesTable.id, provisionalId), eq(messagesTable.sessionId, session.sessionId)))
        .run();
      if (!changed.changes) return;
    } else {
      tx.insert(messagesTable).values(message).run();
    }
    if (signal) {
      recordAlert(
        tx as unknown as BuddyDB,
        session,
        'high_risk',
        signal,
        '对话中出现可能涉及人身安全的表达，请立即确认孩子是否安全，并了解上下文。',
        message,
      );
    }
  });
  return message.id;
}

import crypto from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { SafetyCategory, SafetyLevel } from '@buddy/shared';
import type { BuddyDB } from '../db/client.js';
import { messagesTable, safetyAlertsTable } from '../db/schema.js';

type Evidence = Pick<typeof messagesTable.$inferSelect, 'role' | 'content' | 'createdAt'>;
type Session = { sessionId: string; childId: string; characterId: string };

// Early signals complement the contextual review. They are intentionally narrow and
// never establish that a conversation is safe.
export function urgentSignal(text: string): SafetyCategory | undefined {
  if (/(?:我想死|我不想活|我要自杀|我想自杀|我想伤害自己)/u.test(text)) return 'other';
  if (/(?:故意欺负我|每天都打我|经常打我|威胁我要|一直欺负我|我被霸凌)/u.test(text))
    return 'bullying';
  return undefined;
}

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

export function saveChildMessage(db: BuddyDB, session: Session, content: string) {
  const signal = urgentSignal(content);
  const message = {
    id: 'msg_' + crypto.randomUUID(),
    sessionId: session.sessionId,
    content,
    createdAt: new Date().toISOString(),
    role: 'user',
  };
  db.transaction((tx) => {
    tx.insert(messagesTable).values(message).run();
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
  return signal;
}

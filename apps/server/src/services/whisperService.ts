import crypto from 'node:crypto';
import type { WhisperProgressEntry, WhisperScope, WhisperStatus, WhisperTaskDTO } from '@buddy/shared';
import { and, desc, eq } from 'drizzle-orm';
import type { BuddyDB } from '../db/client.js';
import { charactersTable, whispersTable } from '../db/schema.js';

function parseProgressLog(jsonStr: string): WhisperProgressEntry[] {
  try {
    const arr = JSON.parse(jsonStr);
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

/**
 * Automatically marks expired active whispers as 'expired'.
 */
export function expireStaleWhispers(db: BuddyDB, childId: string): void {
  const now = new Date().toISOString();
  const activeRows = db
    .select()
    .from(whispersTable)
    .where(and(eq(whispersTable.childId, childId), eq(whispersTable.status, 'active')))
    .all();

  for (const row of activeRows) {
    if (row.expiresAt && row.expiresAt < now) {
      db.update(whispersTable)
        .set({ status: 'expired', updatedAt: now })
        .where(eq(whispersTable.id, row.id))
        .run();
    }
  }
}

export function listWhispersForChild(db: BuddyDB, childId: string): WhisperTaskDTO[] {
  expireStaleWhispers(db, childId);

  const charMap = new Map(
    db
      .select({ id: charactersTable.id, name: charactersTable.name })
      .from(charactersTable)
      .all()
      .map((c) => [c.id, c.name]),
  );

  const rows = db
    .select()
    .from(whispersTable)
    .where(eq(whispersTable.childId, childId))
    .orderBy(desc(whispersTable.createdAt))
    .all();

  return rows.map((r) => ({
    id: r.id,
    childId: r.childId,
    scope: r.scope as WhisperScope,
    characterId: r.characterId,
    characterName: r.characterId ? (charMap.get(r.characterId) ?? null) : null,
    goal: r.goal,
    status: r.status as WhisperStatus,
    expiresAt: r.expiresAt,
    progressLog: parseProgressLog(r.progressLogJson),
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  }));
}

/**
 * Returns active whispers applicable to a specific (childId, characterId) conversation:
 * all global active whispers + character-scoped active whispers for this character.
 */
export function getActiveWhispersForCharacter(
  db: BuddyDB,
  childId: string,
  characterId: string,
): WhisperTaskDTO[] {
  return listWhispersForChild(db, childId).filter(
    (w) => w.status === 'active' && (w.scope === 'global' || w.characterId === characterId),
  );
}

export function createWhisper(
  db: BuddyDB,
  input: {
    childId: string;
    scope: WhisperScope;
    characterId?: string | null;
    goal: string;
    expiresAt?: string | null;
  },
): WhisperTaskDTO {
  const now = new Date().toISOString();
  const id = `whisp_${crypto.randomUUID()}`;
  const characterId = input.scope === 'character' ? (input.characterId ?? null) : null;

  db.insert(whispersTable)
    .values({
      id,
      childId: input.childId,
      scope: input.scope,
      characterId,
      goal: input.goal.trim(),
      status: 'active',
      expiresAt: input.expiresAt ?? null,
      progressLogJson: '[]',
      createdAt: now,
      updatedAt: now,
    })
    .run();

  return listWhispersForChild(db, input.childId).find((w) => w.id === id)!;
}

export function updateWhisper(
  db: BuddyDB,
  whisperId: string,
  patch: {
    goal?: string;
    status?: WhisperStatus;
    expiresAt?: string | null;
  },
): WhisperTaskDTO | null {
  const existing = db
    .select()
    .from(whispersTable)
    .where(eq(whispersTable.id, whisperId))
    .get();
  if (!existing) return null;

  const now = new Date().toISOString();
  db.update(whispersTable)
    .set({
      goal: patch.goal !== undefined ? patch.goal.trim() : existing.goal,
      status: patch.status ?? existing.status,
      expiresAt: patch.expiresAt !== undefined ? patch.expiresAt : existing.expiresAt,
      updatedAt: now,
    })
    .where(eq(whispersTable.id, whisperId))
    .run();

  return listWhispersForChild(db, existing.childId).find((w) => w.id === whisperId) ?? null;
}

export function deleteWhisper(db: BuddyDB, whisperId: string): boolean {
  const res = db.delete(whispersTable).where(eq(whispersTable.id, whisperId)).run();
  return res.changes > 0;
}

export function appendWhisperProgress(
  db: BuddyDB,
  whisperId: string,
  entry: WhisperProgressEntry,
): void {
  const existing = db
    .select()
    .from(whispersTable)
    .where(eq(whispersTable.id, whisperId))
    .get();
  if (!existing) return;

  const log = parseProgressLog(existing.progressLogJson);
  log.push(entry);
  const trimmed = log.slice(-20);

  db.update(whispersTable)
    .set({
      progressLogJson: JSON.stringify(trimmed),
      updatedAt: new Date().toISOString(),
    })
    .where(eq(whispersTable.id, whisperId))
    .run();
}

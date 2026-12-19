import crypto from 'node:crypto';
import type {
  WhisperProgressEntry,
  WhisperScope,
  WhisperStatus,
  WhisperTaskDTO,
} from '@buddy/shared';
import { and, desc, eq, lt, ne, or } from 'drizzle-orm';
import type { BuddyDB } from '../db/client.js';
import { charactersTable, whispersTable } from '../db/schema.js';
import { decodeCursor, encodeCursor, parseLimit } from '../routes/pagination.js';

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
  db.update(whispersTable)
    .set({ status: 'expired', updatedAt: now })
    .where(
      and(
        eq(whispersTable.childId, childId),
        eq(whispersTable.status, 'active'),
        lt(whispersTable.expiresAt, now),
      ),
    )
    .run();
}

function mapWhisperRow(
  r: typeof whispersTable.$inferSelect,
  charMap: Map<string, string>,
): WhisperTaskDTO {
  return {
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
  };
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
    .orderBy(desc(whispersTable.createdAt), desc(whispersTable.id))
    .all();

  return rows.map((r) => mapWhisperRow(r, charMap));
}

export function listWhispersPageForChild(
  db: BuddyDB,
  childId: string,
  options?: { status?: string; limit?: unknown; cursor?: unknown },
): { whispers: WhisperTaskDTO[]; hasMore: boolean; nextCursor: string | null } {
  expireStaleWhispers(db, childId);

  const limit = parseLimit(options?.limit, 20, 100);
  const cursor = decodeCursor(options?.cursor);

  const charMap = new Map(
    db
      .select({ id: charactersTable.id, name: charactersTable.name })
      .from(charactersTable)
      .all()
      .map((c) => [c.id, c.name]),
  );

  const conds = [eq(whispersTable.childId, childId)];
  if (options?.status === 'active') {
    conds.push(eq(whispersTable.status, 'active'));
  } else if (options?.status === 'archived') {
    conds.push(ne(whispersTable.status, 'active'));
  }
  if (cursor) {
    conds.push(
      or(
        lt(whispersTable.createdAt, cursor.ts),
        and(eq(whispersTable.createdAt, cursor.ts), lt(whispersTable.id, cursor.id)),
      )!,
    );
  }

  const rows = db
    .select()
    .from(whispersTable)
    .where(and(...conds))
    .orderBy(desc(whispersTable.createdAt), desc(whispersTable.id))
    .limit(limit + 1)
    .all();

  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;
  const lastRow = pageRows[pageRows.length - 1];
  const nextCursor = hasMore && lastRow ? encodeCursor(lastRow.createdAt, lastRow.id) : null;

  return {
    whispers: pageRows.map((r) => mapWhisperRow(r, charMap)),
    hasMore,
    nextCursor,
  };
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
  expireStaleWhispers(db, childId);
  const w = whispersTable;
  const rows = db
    .select()
    .from(w)
    .where(
      and(
        eq(w.childId, childId),
        eq(w.status, 'active'),
        or(eq(w.scope, 'global'), and(eq(w.scope, 'character'), eq(w.characterId, characterId))),
      ),
    )
    .orderBy(desc(w.createdAt), desc(w.id))
    .all();
  const character = db
    .select({ name: charactersTable.name })
    .from(charactersTable)
    .where(eq(charactersTable.id, characterId))
    .get();
  const names = new Map([[characterId, character?.name ?? characterId]]);
  return rows.map((row) => mapWhisperRow(row, names));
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

  if (input.scope === 'character' && !characterId) throw new Error('CHARACTER_REQUIRED');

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
  childId?: string,
): WhisperTaskDTO | null {
  const existing = db.select().from(whispersTable).where(eq(whispersTable.id, whisperId)).get();
  if (!existing || (childId !== undefined && existing.childId !== childId)) return null;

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
  const existing = db.select().from(whispersTable).where(eq(whispersTable.id, whisperId)).get();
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

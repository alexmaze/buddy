import type { FastifyRequest } from 'fastify';
import { eq } from 'drizzle-orm';
import type { AppConfig } from '../config.js';
import type { BuddyDB } from '../db/client.js';
import { charactersTable, childrenTable, familySessionsTable } from '../db/schema.js';
import { CHILD_TTL_MS, familySession } from './authService.js';

export function hiddenCharacterIds(raw?: string): string[] {
  if (!raw) return [];
  try {
    const ids: unknown = JSON.parse(raw);
    if (Array.isArray(ids)) return ids.filter((id): id is string => typeof id === 'string');
  } catch {
    /* legacy data */
  }
  return [];
}

export function selectProfile(db: BuddyDB, sessionId: string, childId: string) {
  db.update(familySessionsTable)
    .set({ childId, childUntil: Date.now() + CHILD_TTL_MS })
    .where(eq(familySessionsTable.id, sessionId))
    .run();
}

export function childAccess(
  db: BuddyDB,
  config: AppConfig,
  request: FastifyRequest,
  childId: string,
  characterId?: string,
) {
  const session = familySession(db, config, request);
  if (!session) return 'FAMILY_AUTH_REQUIRED';
  const child = db.select().from(childrenTable).where(eq(childrenTable.id, childId)).get();
  if (!child) return 'CHILD_NOT_FOUND';
  if (child.pinHash && (session.childId !== childId || (session.childUntil ?? 0) <= Date.now())) {
    return 'CHILD_PIN_REQUIRED';
  }
  if (characterId !== undefined) {
    const character = db
      .select({ active: charactersTable.isActive })
      .from(charactersTable)
      .where(eq(charactersTable.id, characterId))
      .get();
    if (
      !character?.active ||
      hiddenCharacterIds(child.hiddenCharacterIdsJson).includes(characterId)
    ) {
      return 'CHARACTER_NOT_FOUND';
    }
  }
  return null;
}

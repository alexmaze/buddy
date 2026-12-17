import crypto from 'node:crypto';
import type { CharacterMemory, RelationshipStage } from '@buddy/shared';
import { and, desc, eq } from 'drizzle-orm';
import type { BuddyDB } from '../db/client.js';
import {
  childCharacterRelationsTable,
  messagesTable,
  sessionsTable,
} from '../db/schema.js';
import { formatDateInTimeZone, getFamilyTimeZone } from './environmentContext.js';

export const EMPTY_MEMORY: CharacterMemory = {
  likes: [],
  dislikes: [],
  insideJokes: [],
  promises: [],
  exploredTopics: [],
  recentHighlights: [],
};

export function parseMemory(raw: string | null | undefined): CharacterMemory {
  if (!raw) return { ...EMPTY_MEMORY };
  try {
    const parsed = JSON.parse(raw) as Partial<CharacterMemory>;
    return {
      likes: Array.isArray(parsed.likes) ? parsed.likes : [],
      dislikes: Array.isArray(parsed.dislikes) ? parsed.dislikes : [],
      insideJokes: Array.isArray(parsed.insideJokes) ? parsed.insideJokes : [],
      promises: Array.isArray(parsed.promises) ? parsed.promises : [],
      exploredTopics: Array.isArray(parsed.exploredTopics) ? parsed.exploredTopics : [],
      recentHighlights: Array.isArray(parsed.recentHighlights) ? parsed.recentHighlights : [],
    };
  } catch {
    return { ...EMPTY_MEMORY };
  }
}

export function getOrCreateRelation(
  db: BuddyDB,
  childId: string,
  characterId: string,
  defaultDailyStatus?: string,
) {
  const existing = db
    .select()
    .from(childCharacterRelationsTable)
    .where(
      and(
        eq(childCharacterRelationsTable.childId, childId),
        eq(childCharacterRelationsTable.characterId, characterId),
      ),
    )
    .get();

  const today = formatDateInTimeZone(new Date(), getFamilyTimeZone(db));
  if (existing) {
    if (existing.todayStatusDate !== today && defaultDailyStatus) {
      db.update(childCharacterRelationsTable)
        .set({
          todayStatus: defaultDailyStatus,
          todayStatusDate: today,
          updatedAt: new Date().toISOString(),
        })
        .where(eq(childCharacterRelationsTable.id, existing.id))
        .run();
      return { ...existing, todayStatus: defaultDailyStatus, todayStatusDate: today };
    }
    return existing;
  }

  const now = new Date().toISOString();
  const created = {
    id: `rel_${crypto.randomUUID()}`,
    childId,
    characterId,
    hasMet: false,
    relationshipStage: 'first_meet',
    effectiveTurns: 0,
    sessionCount: 0,
    childPreferredName: null,
    memoryJson: JSON.stringify(EMPTY_MEMORY),
    todayStatus: defaultDailyStatus ?? null,
    todayStatusDate: today,
    updatedAt: now,
  };

  const inserted = db
    .insert(childCharacterRelationsTable)
    .values(created)
    .onConflictDoNothing()
    .run();
  if (inserted.changes === 0) {
    const concurrent = db
      .select()
      .from(childCharacterRelationsTable)
      .where(
        and(
          eq(childCharacterRelationsTable.childId, childId),
          eq(childCharacterRelationsTable.characterId, characterId),
        ),
      )
      .get();
    if (concurrent) return concurrent;
  }
  return created;
}

/**
 * Fetches recent messages strictly scoped to (childId, characterId).
 * Never leaks any message from another character.
 */
export function getRecentIsolatedHistory(
  db: BuddyDB,
  childId: string,
  characterId: string,
  limit = 10,
): Array<{ role: 'user' | 'assistant'; content: string; timestamp: number }> {
  const recentSessions = db
    .select({ id: sessionsTable.id })
    .from(sessionsTable)
    .where(
      and(
        eq(sessionsTable.childId, childId),
        eq(sessionsTable.characterId, characterId),
      ),
    )
    .orderBy(desc(sessionsTable.startedAt))
    .limit(3)
    .all();

  if (recentSessions.length === 0) return [];

  const collected: Array<{ role: 'user' | 'assistant'; content: string; timestamp: number }> = [];
  for (const sess of recentSessions) {
    const msgs = db
      .select()
      .from(messagesTable)
      .where(eq(messagesTable.sessionId, sess.id))
      .orderBy(desc(messagesTable.createdAt))
      .limit(limit)
      .all();

    for (const m of msgs) {
      if (m.role === 'user' || m.role === 'assistant') {
        collected.push({
          role: m.role,
          content: m.content,
          timestamp: new Date(m.createdAt).getTime(),
        });
      }
      if (collected.length >= limit) break;
    }
    if (collected.length >= limit) break;
  }

  return collected.reverse();
}

export function computeRelationshipStage(
  sessionCount: number,
  effectiveTurns: number,
): RelationshipStage {
  if (sessionCount >= 10 || effectiveTurns >= 40) return 'best_friend';
  if (sessionCount >= 3 || effectiveTurns >= 12) return 'familiar';
  return 'first_meet';
}

export function mergeUnique(existing: string[], incoming: string[], maxItems = 20): string[] {
  const seen = new Set(existing.map((s) => s.trim()).filter(Boolean));
  for (const item of incoming) {
    const cleaned = item.trim();
    if (cleaned) seen.add(cleaned);
  }
  return Array.from(seen).slice(-maxItems);
}

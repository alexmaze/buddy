import crypto from 'node:crypto';
import type { CharacterMemory, RelationshipStage } from '@buddy/shared';
import { and, desc, eq, ne, notExists, isNotNull, sql } from 'drizzle-orm';
import type { BuddyDB } from '../db/client.js';
import {
  childCharacterRelationsTable,
  messagesTable,
  sessionsTable,
  safetyAlertsTable,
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

/**
 * Merges the legacy single `greetingHint` with the newer `greetingHints` pool into a
 * de-duplicated, ordered list of candidate "today status" lines.
 */
export function collectGreetingHints(lore: {
  greetingHint?: string;
  greetingHints?: string[];
}): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of [lore.greetingHint, ...(lore.greetingHints ?? [])]) {
    const cleaned = typeof raw === 'string' ? raw.trim() : '';
    if (cleaned && !seen.has(cleaned)) {
      seen.add(cleaned);
      out.push(cleaned);
    }
  }
  return out;
}

/**
 * Deterministically picks one greeting hint for a session so the companion does not
 * repeat the same "today status" line every time the child says hello.
 *
 * The index is derived from (characterId, localDate, sessionSeed) so that:
 * - re-opening the same session (e.g. auto-resume with the same seed) stays stable
 * - different sessions on the same day pick different lines when the pool has variety
 * - no new table or column is required; existing single-hint lore keeps working
 */
export function pickGreetingHint(
  hints: string[],
  characterId: string,
  localDate: string,
  sessionSeed: string,
): string | null {
  if (hints.length === 0) return null;
  if (hints.length === 1) return hints[0]!;
  let hash = 0x811c9dc5;
  for (const ch of `${characterId}|${localDate}|${sessionSeed}`) {
    hash ^= ch.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  // Final avalanche (murmur3-style) so short session ids spread evenly across the pool.
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 0x85ebca6b) >>> 0;
  hash ^= hash >>> 13;
  hash = Math.imul(hash, 0xc2b2ae35) >>> 0;
  hash = (hash ^ (hash >>> 16)) >>> 0;
  return hints[hash % hints.length]!;
}

/**
 * Picks a hint while guaranteeing it differs from `previous`, so two consecutive
 * sessions never open with the same line even when the hash lands on the same slot.
 */
export function pickGreetingHintAvoidingPrevious(
  hints: string[],
  characterId: string,
  localDate: string,
  sessionSeed: string,
  previous: string | null | undefined,
): string | null {
  if (hints.length === 0) return null;
  if (hints.length === 1) return hints[0]!;
  const hashed = pickGreetingHint(hints, characterId, localDate, sessionSeed);
  if (hashed !== previous) return hashed;
  const previousIndex = hints.indexOf(previous ?? '');
  const nextIndex = (previousIndex + 1) % hints.length;
  return hints[nextIndex]!;
}

export function getOrCreateRelation(
  db: BuddyDB,
  childId: string,
  characterId: string,
  defaultDailyStatus?: string,
  greetingHintPool?: string[],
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

  const effectivePool = collectGreetingHints({
    greetingHint: defaultDailyStatus,
    greetingHints: greetingHintPool,
  });
  const today = formatDateInTimeZone(new Date(), getFamilyTimeZone(db));
  if (existing) {
    if (existing.todayStatusDate !== today && effectivePool.length > 0) {
      const rotated = pickGreetingHintAvoidingPrevious(
        effectivePool,
        characterId,
        today,
        `${existing.sessionCount}`,
        existing.todayStatus,
      );
      db.update(childCharacterRelationsTable)
        .set({
          todayStatus: rotated,
          todayStatusDate: today,
          updatedAt: new Date().toISOString(),
        })
        .where(eq(childCharacterRelationsTable.id, existing.id))
        .run();
      return { ...existing, todayStatus: rotated, todayStatusDate: today };
    }
    return existing;
  }

  const now = new Date().toISOString();
  const initialStatus = pickGreetingHint(effectivePool, characterId, today, '0');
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
    todayStatus: initialStatus ?? defaultDailyStatus ?? null,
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
 * Rotates the stored `todayStatus` for a brand-new session. The hub card shows the
 * last stored value, so rotating per session (rather than per day) is what actually
 * stops the companion from opening with the identical line on every visit.
 */
export function rotateTodayStatusForSession(
  db: BuddyDB,
  childId: string,
  characterId: string,
  greetingHintPool: string[],
  sessionSeed: string,
): string | null {
  const pool = greetingHintPool.filter((hint) => hint.trim().length > 0);
  if (pool.length === 0) return null;
  const row = getOrCreateRelation(db, childId, characterId);

  const today = formatDateInTimeZone(new Date(), getFamilyTimeZone(db));
  const rotated = pickGreetingHintAvoidingPrevious(
    pool,
    characterId,
    today,
    sessionSeed,
    row.todayStatus,
  );
  if (rotated && rotated !== row.todayStatus) {
    db.update(childCharacterRelationsTable)
      .set({
        todayStatus: rotated,
        todayStatusDate: today,
        updatedAt: new Date().toISOString(),
      })
      .where(eq(childCharacterRelationsTable.id, row.id))
      .run();
  }
  return rotated;
}

interface HistoryMessage {
  role: 'user' | 'assistant';
  content: string;
  timestamp: number;
  expression?: string | null;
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
): HistoryMessage[] {
  const recentSessions = db
    .select({ id: sessionsTable.id })
    .from(sessionsTable)
    .where(
      and(
        eq(sessionsTable.childId, childId),
        eq(sessionsTable.characterId, characterId),
        ne(sessionsTable.status, 'empty'),
        ne(sessionsTable.safetyLevel, 'high_risk'),
        // Immediate protection must apply before asynchronous review completes.
        notExists(db.select({ id: messagesTable.id }).from(messagesTable).where(and(
          eq(messagesTable.sessionId, sessionsTable.id), isNotNull(messagesTable.safetyState),
        ))),
        notExists(db.select({ id: safetyAlertsTable.id }).from(safetyAlertsTable).where(and(
          eq(safetyAlertsTable.sessionId, sessionsTable.id), eq(safetyAlertsTable.severity, 'high_risk'),
        ))),
      ),
    )
    .orderBy(desc(sessionsTable.startedAt), sql`rowid desc`)
    .limit(3)
    .all();

  if (recentSessions.length === 0) return [];

  const collected: HistoryMessage[] = [];
  for (const sess of recentSessions) {
    const msgs = db
      .select()
      .from(messagesTable)
      .where(eq(messagesTable.sessionId, sess.id))
      .orderBy(desc(messagesTable.createdAt), sql`rowid desc`)
      .limit(limit)
      .all();

    // Walk backwards in pairs within this session. An interrupted input is still
    // kept for review, but must not become an unanswered request on reconnect.
    for (let i = 0; i + 1 < msgs.length && collected.length + 2 <= limit; i++) {
      const reply = msgs[i]!;
      const question = msgs[i + 1]!;
      if (reply.role !== 'assistant' || question.role !== 'user') continue;
      collected.push(
        { role: 'assistant', content: reply.content, timestamp: Date.parse(reply.createdAt), expression: reply.expression },
        { role: 'user', content: question.content, timestamp: Date.parse(question.createdAt) },
      );
      i++;
    }
    if (collected.length + 2 > limit) break;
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

import { randomUUID } from 'node:crypto';
import type { CharacterMemory } from '@buddy/shared';
import { sql } from 'drizzle-orm';
import type { BuddyDB } from '../../db/client.js';
import { chooseInvitation, invitationClock, recentInvitations } from '../companionInvitations.js';
import { pickGreetingHint } from '../memoryService.js';
import {
  builtins,
  catalog,
  DAY,
  fingerprint,
  settings,
  version,
  type Offer,
  type Partner,
} from './catalog.js';
import { storyOffer } from './threads.js';

type Context = {
  owner: string;
  child: string;
  partner: Partner;
  memory: CharacterMemory;
  hasMet: boolean;
  status: string | null;
};
type History = {
  candidate: string;
  topic: string;
  angle: string;
  activity: string;
  fingerprint: string;
  at: number;
  feedback: string | null;
};
type Request = {
  previewToken?: string;
  requestedId?: string;
  skips?: number;
  resume?: boolean;
  exposureId?: string;
};
type Selection = { item: Offer; skips?: number; exposureId?: string; previewToken?: string };
const wait: Offer = {
  id: 'listen',
  topic: 'listen',
  angle: 'listen',
  activity: '倾听',
  opening: '我在听呢，今天你来选。',
  reply: '你先说吧。',
  title: '随心画',
  question: '今天想聊点什么？',
  action: '聊一会儿',
  match: /(?!)/,
  scene: 'custom',
};

function recent(db: BuddyDB, c: Context, now: number) {
  return db.all<History>(sql`SELECT candidate,topic,angle,activity,fingerprint,coalesce(shown_at,created_at) AS at,feedback
    FROM opening_exposures WHERE child_id=${c.child} AND character_id=${c.partner.id}
    AND session_id IS NOT NULL AND valid_until>${now} AND (shown_at IS NOT NULL OR feedback IS NULL)
    ORDER BY at DESC,rowid DESC`);
}
function premise(item: { candidate: string }) {
  return item.candidate.startsWith('local-') ? item.candidate.split('-').slice(-2).join('-') : undefined;
}
function pick(
  db: BuddyDB,
  c: Context,
  all: Offer[],
  history: History[],
  request: Request,
  now: number,
): Offer {
  if (request.skips === 2) return wait;
  const { child, partner, memory, hasMet, status } = c;
  const clock = invitationClock(db);
  const base = { childId: child, characterId: partner.id, hasMet, memory, status, now: clock };
  const flags = settings(db);
  if (!flags.rotation) {
    return chooseInvitation(builtins(partner), {
      ...base,
      recent: recentInvitations(db, child, partner.id),
      requestedId: request.requestedId,
    }) as Offer;
  }
  const last = history.filter((h) => h.candidate !== 'listen');
  const fingerprints = new Set(last.map((h) => h.fingerprint));
  const angles = new Set(last.filter((h) => h.at > now - 30 * DAY).map((h) => h.angle));
  const legacy = history.length < 6 ? recentInvitations(db, child, partner.id) : [];
  const blocked = new Set(last.filter((h) => h.feedback === 'declined').map((h) => h.topic));
  const eligible = all.filter(
    (o) =>
      !o.id.startsWith('free-') &&
      !angles.has(o.angle) &&
      !legacy.includes(o.id) &&
      !blocked.has(o.topic) &&
      !memory.dislikes.some((t) => o.match.test(t)) &&
      (o.threadId || !fingerprints.has(fingerprint(o.opening))) &&
      !(o.id === 'intro' && hasMet && history.length < 6),
  );
  const previous = last.slice(0, 5);
  const recentPremises = new Set(last.slice(0, 30).map(premise).filter(Boolean));
  const skipRecent = eligible.filter(
    (o) =>
      !previous.slice(0, 3).some((h) => h.topic === o.topic) &&
      previous.filter((h) => h.topic === o.topic).length < 2 &&
      !recentPremises.has(premise({ candidate: o.id })),
  );
  const choices = skipRecent.length ? skipRecent : eligible;
  if (!choices.length) return wait;
  const specified = eligible.find((o) => o.id === request.requestedId);
  if (specified) return specified;
  if (!hasMet && !history.length && !legacy.length && choices[0]?.id === 'intro') return choices[0];
  const thread = choices.find((o) => o.threadId);
  if (thread && !request.skips) return thread;
  const period = clock.hour < 5 || clock.hour >= 18 ? 'evening' : clock.hour < 12 ? 'morning' : 'day';
  const match = [memory.recentHighlights.at(-1), memory.exploredTopics.at(-1)].join(' ');
  const favorites: Record<string, string[]> = {
    doraemon: ['想象一下', '编个故事'],
    'mike-fox': ['找找线索', '起个名字'],
    ultraman: ['来做选择', '一起设计'],
  };
  const preferred = Object.hasOwn(favorites, partner.slug) ? favorites[partner.slug] : undefined;
  const rank = (o: Offer) => {
    const recentActivity = previous.findIndex((h) => h.activity === o.activity);
    return (
      (o.match.test(match) ? 5 : 0) +
      (memory.likes.some((t) => o.match.test(t)) ? 3 : 0) +
      (o.match.test(status ?? '') ? 2 : 0) +
      (o.period === period ? 2 : o.period ? -1 : 0) +
      (preferred?.includes(o.activity) ? 1 : 0) +
      (o.id.startsWith('gen-') ? 6 : o.id.startsWith('local-') ? -2 : o.id.startsWith('scene-') ? 0 : 4) -
      (recentActivity === -1 ? 0 : 6 - recentActivity) -
      (previous.slice(0, 2).length === 2 &&
      previous.slice(0, 2).every((h) => h.activity === '找找线索') &&
      o.activity === '找找线索'
        ? 15
        : 0)
    );
  };
  const scored = choices.map((item) => ({ item, score: rank(item) }));
  const best = Math.max(...scored.map((x) => x.score));
  const ties = scored.filter((x) => x.score === best).map((x) => x.item);
  const key = pickGreetingHint(
    ties.map((o) => o.id),
    partner.id,
    clock.dateStr,
    [child, ...previous.map((h) => h.candidate)].join('|'),
  );
  return ties.find((o) => o.id === key)!;
}

// All calls are synchronous on the app's one SQLite connection. Selection and
// reservation share a transaction. Previews never count as impressions.
export function selectOpening(
  db: BuddyDB,
  c: Context,
  request: Request = {},
  sessionId?: string,
): Selection | undefined {
  const now = Date.now();
  const { partner: ch, child, owner } = c;
  try {
    return db.transaction((tx) => {
      const conn = tx as unknown as BuddyDB;
      const flags = settings(conn);
      const rev = version(ch);
      const all = flags.rotation ? catalog(conn, ch, now) : builtins(ch);
      const story =
        flags.continuation && flags.rotation && !request.skips
          ? storyOffer(conn, child, ch.id, request.resume ? request.exposureId : undefined)
          : undefined;
      if (story) all.push(story);
      if (request.resume) {
        const row = tx.get<{
          candidate: string;
          skips: number;
        }>(sql`SELECT candidate,skips FROM opening_exposures WHERE id=${request.exposureId ?? ''}
          AND owner=${owner} AND child_id=${child} AND character_id=${ch.id} AND version=${rev}
          AND session_id IS NOT NULL AND valid_until>${now} AND feedback IS NULL`);
        // Older controllers did not exchange exposure tokens. Only static cues
        // may be restored without one, never a thread or model-supplied text.
        const item = row
          ? [...all, wait].find((o) => o.id === row.candidate)
          : !request.exposureId
            ? builtins(ch).find((o) => o.id === request.requestedId)
            : undefined;
        return item
          ? { item, skips: row?.skips, exposureId: row ? request.exposureId : undefined }
          : undefined;
      }
      const preview = tx.get<{ id: string; candidate: string }>(sql`SELECT id,candidate FROM opening_exposures
        WHERE owner=${owner} AND child_id=${child} AND character_id=${ch.id} AND version=${rev}
        AND session_id IS NULL AND valid_until>${now}
        AND (${sessionId ? 1 : 0}=0 OR id=${request.previewToken ?? ''}) ORDER BY created_at DESC LIMIT 1`);
      const legacyChoice =
        !request.previewToken && builtins(ch).some((item) => item.id === request.requestedId)
          ? request.requestedId
          : undefined;
      const requestedId = preview?.candidate ?? legacyChoice;
      const item = pick(conn, c, all, recent(conn, c, now), { ...request, requestedId }, now);
      if (!sessionId && preview?.candidate === item.id) return { item, previewToken: preview.id };
      tx.run(sql`DELETE FROM opening_exposures WHERE owner=${owner} AND child_id=${child}
        AND character_id=${ch.id} AND session_id IS NULL`);
      const id = randomUUID();
      tx.run(sql`INSERT INTO opening_exposures(id,owner,child_id,character_id,session_id,version,candidate,topic,
        angle,activity,fingerprint,skips,created_at,valid_until) VALUES(${id},${owner},${child},${ch.id},${sessionId ?? null},
        ${rev},${item.id},${item.topic},${item.angle},${item.activity},${fingerprint(item.opening)},${request.skips ?? 0},${now},${now + (sessionId ? 15000 : 600000)})`);
      return sessionId ? { item, exposureId: id } : { item, previewToken: id };
    });
  } catch {
    if (request.resume) return;
    console.warn('动态选题失败，改用内置开场');
    try {
      const fallback = chooseInvitation(builtins(ch), {
        childId: child,
        characterId: ch.id,
        hasMet: c.hasMet,
        memory: c.memory,
        status: c.status,
        recent: recentInvitations(db, child, ch.id),
        now: invitationClock(db),
      });
      return { item: fallback as Offer };
    } catch {
      return { item: wait };
    }
  }
}

export function markShown(db: BuddyDB, id: string, offer: Offer) {
  const now = Date.now();
  db.transaction((tx) => {
    const result = tx.run(sql`UPDATE opening_exposures SET shown_at=${now},valid_until=${now + 90 * DAY}
      WHERE id=${id} AND candidate=${offer.id} AND session_id IS NOT NULL AND shown_at IS NULL AND valid_until>${now}`);
    if (result.changes)
      tx.run(sql`UPDATE sessions SET invitation_id=${offer.id}
      WHERE id=(SELECT session_id FROM opening_exposures WHERE id=${id})`);
    if (result.changes && offer.threadId)
      tx.run(sql`UPDATE opening_threads SET offered_to=${id}
      WHERE id=${offer.threadId} AND offered_to IS NULL`);
  });
}
export function feedback(db: BuddyDB, id: string, kind: 'skipped' | 'suggested' | 'own' | 'declined') {
  db.run(
    sql`UPDATE opening_exposures SET feedback=${kind} WHERE id=${id} AND feedback IS NULL AND shown_at IS NOT NULL`,
  );
  db.run(sql`UPDATE opening_threads SET closed=1 WHERE offered_to=${id}`);
}

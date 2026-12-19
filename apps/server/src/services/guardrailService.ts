import crypto from 'node:crypto';
import { and, eq, lt, sql } from 'drizzle-orm';
import type { BuddyDB } from '../db/client.js';
import { childrenTable, restWindowsTable, dailyUsageTable } from '../db/schema.js';
import {
  formatDateInTimeZone,
  getFamilyTimeZone,
  getZonedDateParts,
} from './environmentContext.js';

export interface GuardrailStatus {
  bedtimeActive: boolean;
  dailyLimitReached: boolean;
  todayUsedSeconds: number;
  dailyLimitSeconds: number;
  remainingSeconds: number;
  hasActiveExtension: boolean;
}

export function formatLocalDate(date = new Date(), timeZone?: string): string {
  if (timeZone) {
    return formatDateInTimeZone(date, timeZone);
  }
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function parseHhMmToMinutes(hhmm: string): number {
  const [hStr, mStr] = hhmm.split(':');
  const h = Number(hStr ?? 0);
  const m = Number(mStr ?? 0);
  return h * 60 + m;
}

export function isWithinBedtimeWindow(
  now: Date,
  bedtimeStart: string,
  bedtimeEnd: string,
  timeZone?: string,
): boolean {
  let cur: number;
  if (timeZone) {
    const parts = getZonedDateParts(now, timeZone);
    cur = parts.hour * 60 + parts.minute;
  } else {
    cur = now.getHours() * 60 + now.getMinutes();
  }
  const start = parseHhMmToMinutes(bedtimeStart);
  const end = parseHhMmToMinutes(bedtimeEnd);

  if (start === end) return false;
  if (start > end) {
    // Overnight window, e.g. 21:00 -> 07:00
    return cur >= start || cur < end;
  }
  return cur >= start && cur < end;
}

export function getGuardrailStatus(
  db: BuddyDB,
  childId: string,
  now = new Date(),
  extraUsedSeconds = 0,
): GuardrailStatus {
  const child = db.select().from(childrenTable).where(eq(childrenTable.id, childId)).get();
  if (!child) {
    return {
      bedtimeActive: false,
      dailyLimitReached: false,
      todayUsedSeconds: 0,
      dailyLimitSeconds: 45 * 60,
      remainingSeconds: 45 * 60,
      hasActiveExtension: false,
    };
  }

  const timeZone = getFamilyTimeZone(db);
  const today = formatLocalDate(now, timeZone);
  const usageRow = db
    .select()
    .from(dailyUsageTable)
    .where(and(eq(dailyUsageTable.childId, childId), eq(dailyUsageTable.date, today)))
    .get();

  const todayUsedSeconds = (usageRow?.totalSeconds ?? 0) + Math.max(0, Math.floor(extraUsedSeconds));
  const dailyLimitSeconds = child.dailyLimitMin * 60;

  const hasActiveExtension = Boolean(
    child.tempExtensionUntil && new Date(child.tempExtensionUntil).getTime() > now.getTime(),
  );

  const rawBedtime = isWithinBedtimeWindow(now, child.bedtimeStart, child.bedtimeEnd, timeZone);
  const bedtimeActive = rawBedtime && !hasActiveExtension;
  const dailyLimitReached = todayUsedSeconds >= dailyLimitSeconds && !hasActiveExtension;
  const remainingSeconds = hasActiveExtension
    ? Math.max(
        60,
        Math.floor((new Date(child.tempExtensionUntil!).getTime() - now.getTime()) / 1000),
      )
    : Math.max(0, dailyLimitSeconds - todayUsedSeconds);

  return {
    bedtimeActive,
    dailyLimitReached,
    todayUsedSeconds,
    dailyLimitSeconds,
    remainingSeconds,
    hasActiveExtension,
  };
}

export function addDailyUsageSeconds(
  db: BuddyDB,
  childId: string,
  deltaSeconds: number,
  now = new Date(),
): void {
  if (deltaSeconds <= 0) return;
  const timeZone = getFamilyTimeZone(db);
  const today = formatLocalDate(now, timeZone);
  const iso = now.toISOString();
  const added = Math.round(deltaSeconds);

  db.insert(dailyUsageTable)
    .values({
      id: `usage_${crypto.randomUUID()}`,
      childId,
      date: today,
      totalSeconds: added,
      updatedAt: iso,
    })
    .onConflictDoUpdate({
      target: [dailyUsageTable.childId, dailyUsageTable.date],
      set: {
        totalSeconds: sql`${dailyUsageTable.totalSeconds} + ${added}`,
        updatedAt: iso,
      },
    })
    .run();
}

export const MAX_WRAPUP_TURNS = 2;

// All devices and characters share the same goodbye allowance. The early-morning
// half of an overnight window belongs to the preceding calendar date.
export function restWindow(db: BuddyDB, childId: string, now = new Date(), reserve = false) {
  const guard = getGuardrailStatus(db, childId, now);
  if (!guard.bedtimeActive && !guard.dailyLimitReached) {
    return { ...guard, turns: 0, locked: false };
  }
  const child = db.select().from(childrenTable).where(eq(childrenTable.id, childId)).get()!;
  const parts = getZonedDateParts(now, getFamilyTimeZone(db));
  const start = parseHhMmToMinutes(child.bedtimeStart);
  const end = parseHhMmToMinutes(child.bedtimeEnd);
  const previous = guard.bedtimeActive && start > end && parts.hour * 60 + parts.minute < end;
  const date = previous
    ? new Date(Date.UTC(parts.year, parts.month - 1, parts.day - 1)).toISOString().slice(0, 10)
    : parts.dateStr;
  const windowId = (guard.bedtimeActive ? 'night:' : 'day:') + date;
  const where = and(eq(restWindowsTable.childId, childId), eq(restWindowsTable.windowId, windowId));
  if (reserve) {
    const accepted = db.insert(restWindowsTable).values({ childId, windowId, turns: 1 })
      .onConflictDoUpdate({
        target: [restWindowsTable.childId, restWindowsTable.windowId],
        set: { turns: sql`${restWindowsTable.turns} + 1` },
        setWhere: lt(restWindowsTable.turns, MAX_WRAPUP_TURNS),
      }).returning().get();
    if (accepted) return { ...guard, turns: accepted.turns, locked: false };
  }
  const turns = db.select().from(restWindowsTable).where(where).get()?.turns ?? 0;
  return { ...guard, turns, locked: turns >= MAX_WRAPUP_TURNS };
}

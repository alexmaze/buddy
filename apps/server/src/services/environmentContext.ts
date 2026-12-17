import type { ClientCapability } from '@buddy/shared';
import { and, desc, eq, ne } from 'drizzle-orm';
import type { BuddyDB } from '../db/client.js';
import { appConfigTable, sessionsTable } from '../db/schema.js';

export const FAMILY_TIMEZONE_CONFIG_KEY = 'family_timezone';
export const DEFAULT_FAMILY_TIMEZONE = 'Asia/Shanghai';

const WEEKDAY_LABELS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'] as const;
const WEEKDAY_SHORT_MAP: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

const GREGORIAN_HOLIDAYS: Record<string, string> = {
  '1-1': '元旦',
  '3-12': '植树节',
  '5-1': '劳动节',
  '6-1': '六一儿童节',
  '9-10': '教师节',
  '10-1': '国庆节',
  '12-25': '圣诞节',
};

const LUNAR_HOLIDAYS: Record<string, string> = {
  '1-1': '春节',
  '1-15': '元宵节',
  '5-5': '端午节',
  '8-15': '中秋节',
  '9-9': '重阳节',
};

export interface ZonedDateParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  weekdayIndex: number;
  weekdayLabel: string;
  isWeekend: boolean;
  dateStr: string;
  timeStr: string;
  offsetLabel: string;
}

export interface CompanionEnvironmentContext {
  timeZone: string;
  offsetLabel: string;
  dateStr: string;
  weekdayLabel: string;
  isWeekend: boolean;
  periodOfDay: string;
  timeStr: string;
  season: string;
  holidayHint: string | null;
  lastInteractionSummary: string | null;
  deviceSummary: string;
}

export function isValidTimeZone(timeZone: string): boolean {
  const trimmed = timeZone.trim();
  if (!trimmed) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: trimmed });
    return true;
  } catch {
    return false;
  }
}

export function resolveDefaultTimeZone(): string {
  const envCandidate = (process.env.APP_TIMEZONE || process.env.TZ || '').trim();
  if (envCandidate && isValidTimeZone(envCandidate)) {
    return envCandidate;
  }
  return DEFAULT_FAMILY_TIMEZONE;
}

export function getFamilyTimeZone(db: BuddyDB): string {
  try {
    const row = db
      .select()
      .from(appConfigTable)
      .where(eq(appConfigTable.key, FAMILY_TIMEZONE_CONFIG_KEY))
      .get();
    if (row?.value && isValidTimeZone(row.value)) {
      return row.value.trim();
    }
  } catch {
    // Fallback gracefully if table unavailable
  }
  return resolveDefaultTimeZone();
}

export function saveFamilyTimeZone(db: BuddyDB, timeZone: string): string {
  const trimmed = timeZone.trim();
  if (!isValidTimeZone(trimmed)) {
    throw new Error(`Invalid IANA timeZone: ${timeZone}`);
  }
  const now = new Date().toISOString();
  db.insert(appConfigTable)
    .values({
      key: FAMILY_TIMEZONE_CONFIG_KEY,
      value: trimmed,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: appConfigTable.key,
      set: {
        value: trimmed,
        updatedAt: now,
      },
    })
    .run();
  return trimmed;
}

function resolveOffsetLabel(date: Date, timeZone: string): string {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      timeZoneName: 'shortOffset',
    }).formatToParts(date);
    const raw = parts.find((p) => p.type === 'timeZoneName')?.value ?? '';
    if (raw === 'GMT' || raw === 'UTC') return 'UTC+0';
    if (raw.startsWith('GMT')) return `UTC${raw.slice(3)}`;
    return raw || 'UTC';
  } catch {
    return 'UTC';
  }
}

export function getZonedDateParts(
  date = new Date(),
  timeZone = resolveDefaultTimeZone(),
): ZonedDateParts {
  const safeTz = isValidTimeZone(timeZone) ? timeZone : DEFAULT_FAMILY_TIMEZONE;
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: safeTz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    weekday: 'short',
    hourCycle: 'h23',
  });
  const parts = formatter.formatToParts(date);
  const pick = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value ?? '';

  const year = Number(pick('year'));
  const month = Number(pick('month'));
  const day = Number(pick('day'));
  const hour = Number(pick('hour')) % 24;
  const minute = Number(pick('minute'));
  const weekdayShort = pick('weekday');
  const weekdayIndex = WEEKDAY_SHORT_MAP[weekdayShort] ?? 0;
  const weekdayLabel = WEEKDAY_LABELS[weekdayIndex] ?? '周一';
  const isWeekend = weekdayIndex === 0 || weekdayIndex === 6;

  const dateStr = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const timeStr = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
  const offsetLabel = resolveOffsetLabel(date, safeTz);

  return {
    year,
    month,
    day,
    hour,
    minute,
    weekdayIndex,
    weekdayLabel,
    isWeekend,
    dateStr,
    timeStr,
    offsetLabel,
  };
}

export function formatDateInTimeZone(
  date = new Date(),
  timeZone = resolveDefaultTimeZone(),
): string {
  return getZonedDateParts(date, timeZone).dateStr;
}

export function getPeriodOfDay(hour: number): string {
  if (hour >= 5 && hour < 8) return '清晨';
  if (hour >= 8 && hour < 12) return '上午';
  if (hour >= 12 && hour < 14) return '中午';
  if (hour >= 14 && hour < 18) return '下午';
  if (hour >= 18 && hour < 20) return '傍晚';
  if (hour >= 20 && hour < 23) return '晚上';
  return '深夜';
}

export function getSeasonLabel(month: number): string {
  if (month >= 3 && month <= 5) return '春季';
  if (month >= 6 && month <= 8) return '夏季';
  if (month >= 9 && month <= 11) return '秋季';
  return '冬季';
}

function getChineseLunarMonthDay(
  date: Date,
  timeZone: string,
): { month: number; day: number; isLeap: boolean } | null {
  try {
    const parts = new Intl.DateTimeFormat('en-US-u-ca-chinese', {
      timeZone,
      month: 'numeric',
      day: 'numeric',
    }).formatToParts(date);
    const monthRaw = parts.find((p) => p.type === 'month')?.value ?? '';
    const dayRaw = parts.find((p) => p.type === 'day')?.value ?? '';
    const isLeap = /bis/i.test(monthRaw);
    const month = Number.parseInt(monthRaw, 10);
    const day = Number.parseInt(dayRaw, 10);
    if (!Number.isFinite(month) || !Number.isFinite(day)) return null;
    return { month, day, isLeap };
  } catch {
    return null;
  }
}

export function getHolidayHint(
  date: Date,
  month: number,
  day: number,
  timeZone: string,
): string | null {
  const hints: string[] = [];
  const gregorian = GREGORIAN_HOLIDAYS[`${month}-${day}`];
  if (gregorian) hints.push(gregorian);

  const lunar = getChineseLunarMonthDay(date, timeZone);
  if (lunar && !lunar.isLeap) {
    const lunarName = LUNAR_HOLIDAYS[`${lunar.month}-${lunar.day}`];
    if (lunarName) hints.push(lunarName);
  }

  // Check Chinese New Year's Eve (除夕): tomorrow is lunar 1-1
  const tomorrow = new Date(date.getTime() + 24 * 60 * 60 * 1000);
  const tomorrowLunar = getChineseLunarMonthDay(tomorrow, timeZone);
  if (tomorrowLunar && !tomorrowLunar.isLeap && tomorrowLunar.month === 1 && tomorrowLunar.day === 1) {
    hints.push('除夕');
  }

  return hints.length > 0 ? hints.join(' / ') : null;
}

function calendarDayDiff(
  nowParts: Pick<ZonedDateParts, 'year' | 'month' | 'day'>,
  prevParts: Pick<ZonedDateParts, 'year' | 'month' | 'day'>,
): number {
  const nowUtc = Date.UTC(nowParts.year, nowParts.month - 1, nowParts.day);
  const prevUtc = Date.UTC(prevParts.year, prevParts.month - 1, prevParts.day);
  return Math.round((nowUtc - prevUtc) / 86_400_000);
}

export function formatLastInteractionSummary(
  lastInteractionIso: string | null | undefined,
  now = new Date(),
  timeZone = resolveDefaultTimeZone(),
): string | null {
  if (!lastInteractionIso) return null;
  const lastDate = new Date(lastInteractionIso);
  if (Number.isNaN(lastDate.getTime())) return null;

  const diffMs = now.getTime() - lastDate.getTime();
  if (diffMs < 0) return null;

  const nowParts = getZonedDateParts(now, timeZone);
  const lastParts = getZonedDateParts(lastDate, timeZone);
  const dayDiff = calendarDayDiff(nowParts, lastParts);
  const lastPeriod = getPeriodOfDay(lastParts.hour);

  if (dayDiff <= 0) {
    const diffMin = Math.floor(diffMs / 60_000);
    if (diffMin < 10) return '刚刚聊过';
    if (diffMin < 60) return `今天早些时候（约 ${diffMin} 分钟前）`;
    const diffHours = Math.max(1, Math.round(diffMin / 60));
    return `今天早些时候（约 ${diffHours} 小时前，${lastPeriod}）`;
  }

  if (dayDiff === 1) {
    return `昨天${lastPeriod}`;
  }

  if (dayDiff < 7) {
    return `${dayDiff} 天前（${lastParts.month}月${lastParts.day}日${lastPeriod}）`;
  }

  if (dayDiff < 30) {
    return `${dayDiff} 天前（${lastParts.month}月${lastParts.day}日）`;
  }

  return `很久没见了（上次是 ${lastParts.year}年${lastParts.month}月${lastParts.day}日）`;
}

export function formatClientDeviceSummary(
  clientType: 'web' | 'esp32',
  capabilities?: Iterable<ClientCapability>,
): string {
  const capSet = new Set(capabilities ?? []);
  if (clientType === 'esp32') {
    return 'ESP32 智能硬件端（纯语音交互，无大屏画布）';
  }
  if (capSet.has('svg_canvas')) {
    return '网页/平板端（支持语音、字幕与互动科普画布）';
  }
  return '网页端（支持语音与文字交互）';
}

/**
 * Fetches the timestamp of the most recent prior session strictly scoped to (childId, characterId).
 * Never reads across characters to preserve strict privacy isolation.
 */
export function getLastIsolatedInteractionIso(
  db: BuddyDB,
  childId: string,
  characterId: string,
  excludeSessionId?: string,
): string | null {
  const conditions = [
    eq(sessionsTable.childId, childId),
    eq(sessionsTable.characterId, characterId),
  ];
  if (excludeSessionId) {
    conditions.push(ne(sessionsTable.id, excludeSessionId));
  }

  const prev = db
    .select({
      startedAt: sessionsTable.startedAt,
      endedAt: sessionsTable.endedAt,
    })
    .from(sessionsTable)
    .where(and(...conditions))
    .orderBy(desc(sessionsTable.startedAt))
    .limit(1)
    .get();

  if (!prev) return null;
  return prev.endedAt ?? prev.startedAt;
}

export function buildCompanionEnvironmentContext(options: {
  timeZone: string;
  now?: Date;
  lastInteractionIso?: string | null;
  clientType: 'web' | 'esp32';
  capabilities?: Iterable<ClientCapability>;
}): CompanionEnvironmentContext {
  const now = options.now ?? new Date();
  const safeTz = isValidTimeZone(options.timeZone) ? options.timeZone : DEFAULT_FAMILY_TIMEZONE;
  const parts = getZonedDateParts(now, safeTz);
  const periodOfDay = getPeriodOfDay(parts.hour);
  const season = getSeasonLabel(parts.month);
  const holidayHint = getHolidayHint(now, parts.month, parts.day, safeTz);
  const lastInteractionSummary = formatLastInteractionSummary(
    options.lastInteractionIso,
    now,
    safeTz,
  );
  const deviceSummary = formatClientDeviceSummary(options.clientType, options.capabilities);

  return {
    timeZone: safeTz,
    offsetLabel: parts.offsetLabel,
    dateStr: parts.dateStr,
    weekdayLabel: parts.weekdayLabel,
    isWeekend: parts.isWeekend,
    periodOfDay,
    timeStr: parts.timeStr,
    season,
    holidayHint,
    lastInteractionSummary,
    deviceSummary,
  };
}

export function formatCompanionEnvironmentSection(env: CompanionEnvironmentContext): string[] {
  const dayType = env.isWeekend ? '周末' : '工作日';
  const seasonPart = env.holidayHint ? `${env.season}，今日是${env.holidayHint}` : env.season;

  const lines: string[] = [
    '=== 当前会话环境参考 ===',
    `- 当前日期与季节：${env.dateStr}（${env.weekdayLabel}，${dayType}，${seasonPart}）`,
    `- 会话开始时间：${env.periodOfDay} ${env.timeStr}（家庭时区 ${env.timeZone}，${env.offsetLabel}）`,
  ];

  if (env.lastInteractionSummary) {
    lines.push(`- 上次与 TA 互动：${env.lastInteractionSummary}`);
  }

  lines.push(`- 当前互动设备：${env.deviceSummary}`);
  lines.push(
    '- 使用提示：以上仅为自然陪伴的背景参考（如按早中晚打招呼、聊周末/季节或自然接续上次聊天），切勿生硬报时或机械复述日期与时区。',
  );

  return lines;
}

export function buildManagerEnvironmentSection(db: BuddyDB, now = new Date()): string {
  const timeZone = getFamilyTimeZone(db);
  const parts = getZonedDateParts(now, timeZone);
  const periodOfDay = getPeriodOfDay(parts.hour);
  const season = getSeasonLabel(parts.month);
  const holidayHint = getHolidayHint(now, parts.month, parts.day, timeZone);
  const dayType = parts.isWeekend ? '周末' : '工作日';
  const seasonPart = holidayHint ? `${season}，今日是${holidayHint}` : season;

  return [
    '【当前家庭时间环境】',
    `- 当前时间：${parts.dateStr}（${parts.weekdayLabel}，${dayType}，${seasonPart}）${periodOfDay} ${parts.timeStr}`,
    `- 家庭时区：${timeZone}（${parts.offsetLabel}）`,
    '- 请以该家庭当地时间解读“今天/昨天/本周”的成长记录、今日已用时长及悄悄话有效期。',
  ].join('\n');
}

export function buildPostSessionTimeHint(
  db: BuddyDB,
  startedAtIso: string,
): string {
  const timeZone = getFamilyTimeZone(db);
  const date = new Date(startedAtIso);
  if (Number.isNaN(date.getTime())) return '';
  const parts = getZonedDateParts(date, timeZone);
  const periodOfDay = getPeriodOfDay(parts.hour);
  const dayType = parts.isWeekend ? '周末' : '工作日';
  return `本次会话发生时间：${parts.dateStr}（${parts.weekdayLabel}，${dayType}）${periodOfDay} ${parts.timeStr}（${timeZone}）`;
}

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { BuddyConfigBundle, ParentDashboardDTO } from '@buddy/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp, type BuddyAppContext } from '../app.js';
import type { AppConfig } from '../config.js';
import { charactersTable, sessionsTable } from '../db/schema.js';
import {
  buildCompanionEnvironmentContext,
  buildManagerEnvironmentSection,
  buildPostSessionTimeHint,
  formatLastInteractionSummary,
  getFamilyTimeZone,
  getHolidayHint,
  getLastIsolatedInteractionIso,
  getZonedDateParts,
  saveFamilyTimeZone,
} from '../services/environmentContext.js';
import { getGuardrailStatus } from '../services/guardrailService.js';
import { EMPTY_MEMORY } from '../services/memoryService.js';
import { buildCompanionSystemPrompt } from '../services/promptBuilder.js';

function makeTestConfig(uploadsDir: string): AppConfig {
  return {
    port: 0,
    host: '127.0.0.1',
    nodeEnv: 'test',
    databasePath: ':memory:',
    uploadsDir,
    familyAccessPassword: 'test-family-pass',
    parentPin: '1234',
    sessionSecret: 'test-session-secret-key',
    volcArkApiKey: '',
    volcArkBaseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    volcArkModelId: 'doubao-seed-1-6-250615',
    volcSpeechApiKey: '',
    volcAsrResourceId: 'volc.seedasr.sauc.duration',
    volcTtsBaseUrl: 'https://voice.cn-beijing.volces.com/api/v3',
    volcTtsModelId: 'doubao-seed-tts-3.0',
  };
}

describe('Environment Context & Family Timezone', () => {
  const contexts: BuddyAppContext[] = [];
  const tempDirs: string[] = [];

  afterEach(async () => {
    while (contexts.length > 0) {
      const ctx = contexts.pop();
      if (ctx) await ctx.app.close();
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  function createTempUploads(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'buddy-env-'));
    tempDirs.push(dir);
    return dir;
  }

  async function authAsParent(ctx: BuddyAppContext, config: AppConfig) {
    const loginRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { password: config.familyAccessPassword },
    });
    const cookie = loginRes.headers['set-cookie'] as string;
    const pinRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/parent-pin',
      headers: { cookie },
      payload: { pin: config.parentPin },
    });
    const { pinToken } = pinRes.json() as { pinToken: string };
    return { cookie, pinToken };
  }

  it('formats zoned date parts, seasons, Gregorian and Chinese lunar holidays accurately', () => {
    // 2026-06-01 09:30 Asia/Shanghai (UTC+8) = 2026-06-01T01:30:00Z -> Monday, Children's Day
    const childrenDay = new Date('2026-06-01T01:30:00Z');
    const parts = getZonedDateParts(childrenDay, 'Asia/Shanghai');
    expect(parts.dateStr).toBe('2026-06-01');
    expect(parts.timeStr).toBe('09:30');
    expect(parts.weekdayLabel).toBe('周一');
    expect(parts.isWeekend).toBe(false);
    expect(getHolidayHint(childrenDay, parts.month, parts.day, 'Asia/Shanghai')).toBe('六一儿童节');

    // 2026 Chinese New Year: 2026-02-17 is 春节, 2026-02-16 is 除夕
    const cny = new Date('2026-02-17T04:00:00Z');
    const cnyParts = getZonedDateParts(cny, 'Asia/Shanghai');
    expect(getHolidayHint(cny, cnyParts.month, cnyParts.day, 'Asia/Shanghai')).toBe('春节');

    const cnyEve = new Date('2026-02-16T12:00:00Z');
    const eveParts = getZonedDateParts(cnyEve, 'Asia/Shanghai');
    expect(getHolidayHint(cnyEve, eveParts.month, eveParts.day, 'Asia/Shanghai')).toBe('除夕');
  });

  it('summarizes last interaction gap naturally without requiring LLM date arithmetic', () => {
    const now = new Date('2026-12-17T07:00:00Z'); // 15:00 Asia/Shanghai
    expect(
      formatLastInteractionSummary('2026-12-17T06:55:00Z', now, 'Asia/Shanghai'),
    ).toBe('刚刚聊过');
    expect(
      formatLastInteractionSummary('2026-12-17T06:30:00Z', now, 'Asia/Shanghai'),
    ).toBe('今天早些时候（约 30 分钟前）');
    expect(
      formatLastInteractionSummary('2026-12-17T02:00:00Z', now, 'Asia/Shanghai'),
    ).toContain('今天早些时候（约 5 小时前，上午）');
    expect(
      formatLastInteractionSummary('2026-12-16T12:30:00Z', now, 'Asia/Shanghai'),
    ).toBe('昨天晚上');
    expect(
      formatLastInteractionSummary('2026-12-14T12:00:00Z', now, 'Asia/Shanghai'),
    ).toBe('3 天前（12月14日晚上）');
    expect(
      formatLastInteractionSummary('2026-10-01T04:00:00Z', now, 'Asia/Shanghai'),
    ).toBe('很久没见了（上次是 2026年10月1日）');
  });

  it('injects companion environment context into system prompt and preserves strict character isolation', async () => {
    const config = makeTestConfig(createTempUploads());
    const ctx = await createApp({ config, forceMockAi: true });
    contexts.push(ctx);

    saveFamilyTimeZone(ctx.dbHandle.db, 'Asia/Shanghai');
    const chars = ctx.dbHandle.db.select().from(charactersTable).all();
    const charA = chars[0]!;
    const charB = chars[1]!;

    // Insert a prior session ONLY for charB
    ctx.dbHandle.db
      .insert(sessionsTable)
      .values({
        id: 'sess_char_b_prev',
        childId: 'child_dabao',
        characterId: charB.id,
        clientType: 'web',
        startedAt: '2026-12-15T12:00:00Z',
        endedAt: '2026-12-15T12:15:00Z',
        durationSeconds: 900,
        status: 'summarized',
      })
      .run();

    // charA must NOT see charB's session
    expect(getLastIsolatedInteractionIso(ctx.dbHandle.db, 'child_dabao', charA.id)).toBeNull();
    expect(getLastIsolatedInteractionIso(ctx.dbHandle.db, 'child_dabao', charB.id)).toBe(
      '2026-12-15T12:15:00Z',
    );

    const env = buildCompanionEnvironmentContext({
      timeZone: 'Asia/Shanghai',
      now: new Date('2026-12-17T07:00:00Z'), // 2026-12-17 15:00 Thu
      lastInteractionIso: getLastIsolatedInteractionIso(ctx.dbHandle.db, 'child_dabao', charB.id),
      clientType: 'esp32',
      capabilities: ['audio_pcm16'],
    });

    const prompt = buildCompanionSystemPrompt({
      characterName: charB.name,
      lore: JSON.parse(charB.loreJson),
      peerRelations: [],
      hasMet: true,
      relationshipStage: 'familiar',
      childPreferredName: '大宝',
      memory: EMPTY_MEMORY,
      todayStatus: null,
      environment: env,
      bedtimeWrapup: false,
      dailyLimitWrapup: false,
    });

    expect(prompt).toContain('=== 当前会话环境参考 ===');
    expect(prompt).toContain('2026-12-17（周四，工作日，冬季）');
    expect(prompt).toContain('下午 15:00（家庭时区 Asia/Shanghai，UTC+8）');
    expect(prompt).toContain('上次与 TA 互动：2 天前（12月15日晚上）');
    expect(prompt).toContain('ESP32 智能硬件端（纯语音交互，无大屏画布）');
    expect(prompt).toContain('切勿生硬报时或机械复述日期与时区');

    // Manager & Post-Session context helpers
    const mgrEnv = buildManagerEnvironmentSection(ctx.dbHandle.db, new Date('2026-12-17T07:00:00Z'));
    expect(mgrEnv).toContain('当前家庭时间环境');
    expect(mgrEnv).toContain('2026-12-17');

    const postHint = buildPostSessionTimeHint(ctx.dbHandle.db, '2026-12-17T07:00:00Z');
    expect(postHint).toContain('2026-12-17');
    expect(postHint).toContain('下午 15:00');
  });

  it('persists familyTimezone via parent API, unifies guardrails, and round-trips in config transfer', async () => {
    const config = makeTestConfig(createTempUploads());
    const ctx = await createApp({ config, forceMockAi: true });
    contexts.push(ctx);
    const auth = await authAsParent(ctx, config);

    // Invalid timezone must be rejected
    const badRes = await ctx.app.inject({
      method: 'PUT',
      url: '/api/parent/timezone',
      headers: { cookie: auth.cookie, 'x-parent-pin-token': auth.pinToken },
      payload: { familyTimezone: 'Mars/Olympus' },
    });
    expect(badRes.statusCode).toBe(400);

    // Update timezone via child settings endpoint
    const updateRes = await ctx.app.inject({
      method: 'PUT',
      url: '/api/parent/children/child_dabao',
      headers: { cookie: auth.cookie, 'x-parent-pin-token': auth.pinToken },
      payload: { familyTimezone: 'America/Los_Angeles' },
    });
    expect(updateRes.statusCode).toBe(200);
    expect(getFamilyTimeZone(ctx.dbHandle.db)).toBe('America/Los_Angeles');

    // Dashboard exposes familyTimezone
    const dashRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/parent/dashboard',
      headers: { cookie: auth.cookie, 'x-parent-pin-token': auth.pinToken },
    });
    expect(dashRes.statusCode).toBe(200);
    const dash = dashRes.json() as ParentDashboardDTO;
    expect(dash.familyTimezone).toBe('America/Los_Angeles');

    // Guardrail bedtime window uses persisted familyTimezone!
    // Default bedtime is 21:00 ~ 07:00.
    // Instant: 2026-12-17T14:00:00Z -> 22:00 in Asia/Shanghai (bedtime!), 06:00 in America/Los_Angeles (bedtime!), 14:00 in UTC (not bedtime!)
    const instant = new Date('2026-12-17T14:00:00Z');
    saveFamilyTimeZone(ctx.dbHandle.db, 'Asia/Shanghai');
    expect(getGuardrailStatus(ctx.dbHandle.db, 'child_dabao', instant).bedtimeActive).toBe(true);

    saveFamilyTimeZone(ctx.dbHandle.db, 'UTC');
    expect(getGuardrailStatus(ctx.dbHandle.db, 'child_dabao', instant).bedtimeActive).toBe(false);

    // Export & import preserves familyTimezone
    saveFamilyTimeZone(ctx.dbHandle.db, 'Asia/Tokyo');
    const expRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/parent/config/export',
      headers: { cookie: auth.cookie, 'x-parent-pin-token': auth.pinToken },
    });
    expect(expRes.statusCode).toBe(200);
    const bundle = expRes.json() as BuddyConfigBundle;
    expect(bundle.familyTimezone).toBe('Asia/Tokyo');

    // Import into a fresh instance
    const dstConfig = makeTestConfig(createTempUploads());
    const dstCtx = await createApp({ config: dstConfig, forceMockAi: true });
    contexts.push(dstCtx);
    const dstAuth = await authAsParent(dstCtx, dstConfig);

    const impRes = await dstCtx.app.inject({
      method: 'POST',
      url: '/api/parent/config/import',
      headers: { cookie: dstAuth.cookie, 'x-parent-pin-token': dstAuth.pinToken },
      payload: { bundle },
    });
    expect(impRes.statusCode).toBe(200);
    expect(getFamilyTimeZone(dstCtx.dbHandle.db)).toBe('Asia/Tokyo');
  });
});

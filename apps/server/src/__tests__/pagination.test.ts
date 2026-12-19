import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp, type BuddyAppContext } from '../app.js';
import type { AppConfig } from '../config.js';
import {
  explorationCardsTable,
  managerMessagesTable,
  messagesTable,
  safetyAlertsTable,
  sessionsTable,
  whispersTable,
} from '../db/schema.js';

function makeTestConfig(uploadsDir: string): AppConfig {
  return {
    port: 0,
    host: '127.0.0.1',
    nodeEnv: 'test',
    databasePath: ':memory:',
    uploadsDir,
    familyAccessPassword: 'test-family-pass',
    parentPin: '4321',
    sessionSecret: 'test-session-secret-key',
    volcArkApiKey: '',
    volcArkBaseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    volcArkModelId: 'doubao-seed-test',
    volcSpeechApiKey: '',
    volcAsrResourceId: 'volc.seedasr.sauc.duration',
    volcTtsBaseUrl: 'https://voice.cn-beijing.volces.com/api/v3',
    volcTtsModelId: 'doubao-seed-tts-3.0',
  };
}

describe('Cursor Pagination across Child & Parent APIs', () => {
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
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'buddy-pagination-test-'));
    tempDirs.push(dir);
    return dir;
  }

  async function loginAndGetPin(ctx: BuddyAppContext, config: AppConfig) {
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
    const pinToken = pinRes.json().pinToken as string;
    return { cookie, pinToken };
  }

  it('paginates exploration archive cards without htmlContent and serves full card detail on demand', async () => {
    const config = makeTestConfig(createTempUploads());
    const ctx = await createApp({ config, forceMockAi: true });
    contexts.push(ctx);
    const { db } = ctx.dbHandle;
    const { cookie } = await loginAndGetPin(ctx, config);

    const baseMs = Date.parse('2026-06-01T10:00:00.000Z');
    for (let i = 0; i < 15; i++) {
      db.insert(explorationCardsTable)
        .values({
          id: `card_${String(i).padStart(2, '0')}`,
          childId: 'child_dabao',
          characterId: 'char_mike_fox',
          sessionId: null,
          title: `卡片 ${i}`,
          summary: `摘要 ${i}`,
          quizQuestion: `问题 ${i}`,
          htmlContent: `<html><body>Card HTML ${i}</body></html>`,
          createdAt: new Date(baseMs + i * 1000).toISOString(),
        })
        .run();
    }

    const page1Res = await ctx.app.inject({
      method: 'GET',
      url: '/api/children/child_dabao/characters/char_mike_fox/archive?limit=6',
      headers: { cookie },
    });
    expect(page1Res.statusCode).toBe(200);
    const page1 = page1Res.json().archive;
    expect(page1.cardsTotal).toBe(15);
    expect(page1.cards).toHaveLength(6);
    expect(page1.hasMoreCards).toBe(true);
    expect(page1.nextCardsCursor).toBeTruthy();
    expect(page1.cards[0].id).toBe('card_14');
    expect('htmlContent' in page1.cards[0]).toBe(false);

    const collectedIds = page1.cards.map((c: { id: string }) => c.id);
    let cursor = page1.nextCardsCursor as string | null;
    while (cursor) {
      const nextRes = await ctx.app.inject({
        method: 'GET',
        url: `/api/children/child_dabao/characters/char_mike_fox/archive?limit=6&cursor=${encodeURIComponent(cursor)}`,
        headers: { cookie },
      });
      expect(nextRes.statusCode).toBe(200);
      const next = nextRes.json().archive;
      collectedIds.push(...next.cards.map((c: { id: string }) => c.id));
      cursor = next.nextCardsCursor;
    }

    expect(collectedIds).toHaveLength(15);
    expect(new Set(collectedIds).size).toBe(15);
    expect(collectedIds[14]).toBe('card_00');

    // Detail endpoint returns full htmlContent
    const detailRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/children/child_dabao/cards/card_14',
      headers: { cookie },
    });
    expect(detailRes.statusCode).toBe(200);
    expect(detailRes.json().card.htmlContent).toContain('Card HTML 14');

    // Cross-child isolation
    const wrongChildRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/children/child_other/cards/card_14',
      headers: { cookie },
    });
    expect(wrongChildRes.statusCode).toBe(404);
  });

  it('aggregates >40 recent sessions accurately in 7-day barometer and paginates session summaries', async () => {
    const config = makeTestConfig(createTempUploads());
    const ctx = await createApp({ config, forceMockAi: true });
    contexts.push(ctx);
    const { db } = ctx.dbHandle;
    const { cookie, pinToken } = await loginAndGetPin(ctx, config);

    const nowMs = Date.now();
    for (let i = 0; i < 45; i++) {
      db.insert(sessionsTable)
        .values({
          id: `sess_${String(i).padStart(2, '0')}`,
          childId: 'child_dabao',
          characterId: 'char_mike_fox',
          clientType: 'web',
          startedAt: new Date(nowMs - (45 - i) * 60_000).toISOString(),
          endedAt: new Date(nowMs - (45 - i) * 60_000 + 30_000).toISOString(),
          durationSeconds: 60,
          status: 'summarized',
          emotionLabel: 'happy',
          summaryText: `互动摘要 ${i}`,
          safetyLevel: 'normal',
        })
        .run();
    }

    const dashRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/parent/dashboard?childId=child_dabao',
      headers: { cookie, 'x-parent-pin-token': pinToken },
    });
    expect(dashRes.statusCode).toBe(200);
    const dash = dashRes.json();
    const totalCount = dash.emotionBarometer.reduce(
      (sum: number, p: { sessionCount: number }) => sum + p.sessionCount,
      0,
    );
    // All 45 sessions today must be counted (not truncated at 40)
    expect(totalCount).toBe(45);
    expect(dash.recentSummaries).toHaveLength(15);
    expect(dash.recentSummariesHasMore).toBe(true);
    expect(dash.recentSummariesNextCursor).toBeTruthy();

    // Paginate through remaining sessions via /api/parent/sessions
    const allIds: string[] = dash.recentSummaries.map((s: { id: string }) => s.id);
    let cursor = dash.recentSummariesNextCursor as string | null;
    while (cursor) {
      const res = await ctx.app.inject({
        method: 'GET',
        url: `/api/parent/sessions?childId=child_dabao&limit=15&cursor=${encodeURIComponent(cursor)}`,
        headers: { cookie, 'x-parent-pin-token': pinToken },
      });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      allIds.push(...body.sessions.map((s: { id: string }) => s.id));
      cursor = body.nextCursor;
    }

    expect(allIds).toHaveLength(45);
    expect(new Set(allIds).size).toBe(45);
    expect(allIds[0]).toBe('sess_44');
    expect(allIds[44]).toBe('sess_00');
  });

  it('paginates and filters safety alerts and audit session messages', async () => {
    const config = makeTestConfig(createTempUploads());
    const ctx = await createApp({ config, forceMockAi: true });
    contexts.push(ctx);
    const { db } = ctx.dbHandle;
    const { cookie, pinToken } = await loginAndGetPin(ctx, config);

    const baseMs = Date.parse('2026-06-02T10:00:00.000Z');
    db.insert(sessionsTable)
      .values({
        id: 'sess_audit',
        childId: 'child_dabao',
        characterId: 'char_mike_fox',
        clientType: 'web',
        startedAt: new Date(baseMs).toISOString(),
        endedAt: new Date(baseMs + 60_000).toISOString(),
        durationSeconds: 60,
        status: 'summarized',
        emotionLabel: 'calm',
        summaryText: '测试会话',
        safetyLevel: 'normal',
      })
      .run();

    for (let i = 0; i < 7; i++) {
      db.insert(safetyAlertsTable)
        .values({
          id: `alert_${i}`,
          childId: 'child_dabao',
          characterId: 'char_mike_fox',
          sessionId: 'sess_audit',
          severity: 'attention',
          category: 'other',
          summary: `告警 ${i}`,
          excerptJson: '[]',
          isResolved: i % 2 === 0,
          createdAt: new Date(baseMs + i * 1000).toISOString(),
        })
        .run();
    }

    const unresolvedRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/parent/alerts?childId=child_dabao&status=unresolved&limit=2',
      headers: { cookie, 'x-parent-pin-token': pinToken },
    });
    expect(unresolvedRes.statusCode).toBe(200);
    const u1 = unresolvedRes.json();
    expect(u1.alerts).toHaveLength(2);
    expect(u1.hasMore).toBe(true);
    expect(u1.alerts.every((a: { isResolved: boolean }) => !a.isResolved)).toBe(true);

    const u2Res = await ctx.app.inject({
      method: 'GET',
      url: `/api/parent/alerts?childId=child_dabao&status=unresolved&limit=2&cursor=${encodeURIComponent(u1.nextCursor)}`,
      headers: { cookie, 'x-parent-pin-token': pinToken },
    });
    expect(u2Res.statusCode).toBe(200);
    const u2 = u2Res.json();
    expect(u2.alerts).toHaveLength(1);
    expect(u2.hasMore).toBe(false);

    // Audit messages pagination (ascending order)
    for (let i = 0; i < 8; i++) {
      db.insert(messagesTable)
        .values({
          id: `msg_${i}`,
          sessionId: 'sess_audit',
          role: i % 2 === 0 ? 'user' : 'assistant',
          content: `内容 ${i}`,
          expression: null,
          createdAt: new Date(baseMs + i * 1000).toISOString(),
        })
        .run();
    }

    await ctx.app.inject({
      method: 'PUT', url: '/api/parent/debug-panel', payload: { enabled: true },
      headers: { cookie, 'x-parent-pin-token': pinToken },
    });
    const m1Res = await ctx.app.inject({
      method: 'GET',
      url: '/api/parent/audit/sessions/sess_audit/messages?limit=5',
      headers: { cookie, 'x-parent-pin-token': pinToken },
    });
    const m1 = m1Res.json();
    expect(m1.messages).toHaveLength(5);
    expect(m1.messages[0].id).toBe('msg_0');
    expect(m1.hasMore).toBe(true);

    const m2Res = await ctx.app.inject({
      method: 'GET',
      url: `/api/parent/audit/sessions/sess_audit/messages?limit=5&cursor=${encodeURIComponent(m1.nextCursor)}`,
      headers: { cookie, 'x-parent-pin-token': pinToken },
    });
    const m2 = m2Res.json();
    expect(m2.messages).toHaveLength(3);
    expect(m2.messages[0].id).toBe('msg_5');
    expect(m2.messages[2].id).toBe('msg_7');
    expect(m2.hasMore).toBe(false);
  });

  it('supports reverse cursor pagination for manager messages and status-filtered pagination for whispers', async () => {
    const config = makeTestConfig(createTempUploads());
    const ctx = await createApp({ config, forceMockAi: true });
    contexts.push(ctx);
    const { db } = ctx.dbHandle;
    const { cookie, pinToken } = await loginAndGetPin(ctx, config);

    const baseMs = Date.parse('2026-06-03T10:00:00.000Z');
    for (let i = 0; i < 10; i++) {
      db.insert(managerMessagesTable)
        .values({
          id: `mm_${String(i).padStart(2, '0')}`,
          childId: 'child_dabao',
          role: i % 2 === 0 ? 'parent' : 'manager',
          content: `管家消息 ${i}`,
          toolSummaryJson: '[]',
          createdAt: new Date(baseMs + i * 1000).toISOString(),
        })
        .run();
    }

    // Latest 4 messages in chronological order: mm_06 .. mm_09
    const latestRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/parent/manager/messages?childId=child_dabao&limit=4',
      headers: { cookie, 'x-parent-pin-token': pinToken },
    });
    expect(latestRes.statusCode).toBe(200);
    const latest = latestRes.json();
    expect(latest.messages.map((m: { id: string }) => m.id)).toEqual([
      'mm_06',
      'mm_07',
      'mm_08',
      'mm_09',
    ]);
    expect(latest.hasMore).toBe(true);

    // Load earlier 4: mm_02 .. mm_05
    const olderRes = await ctx.app.inject({
      method: 'GET',
      url: `/api/parent/manager/messages?childId=child_dabao&limit=4&before=${encodeURIComponent(latest.nextCursor)}`,
      headers: { cookie, 'x-parent-pin-token': pinToken },
    });
    const older = olderRes.json();
    expect(older.messages.map((m: { id: string }) => m.id)).toEqual([
      'mm_02',
      'mm_03',
      'mm_04',
      'mm_05',
    ]);
    expect(older.hasMore).toBe(true);

    // Load earliest 2: mm_00 .. mm_01
    const oldestRes = await ctx.app.inject({
      method: 'GET',
      url: `/api/parent/manager/messages?childId=child_dabao&limit=4&before=${encodeURIComponent(older.nextCursor)}`,
      headers: { cookie, 'x-parent-pin-token': pinToken },
    });
    const oldest = oldestRes.json();
    expect(oldest.messages.map((m: { id: string }) => m.id)).toEqual(['mm_00', 'mm_01']);
    expect(oldest.hasMore).toBe(false);
    expect(oldest.nextCursor).toBeNull();

    // Whispers pagination with status filter
    for (let i = 0; i < 6; i++) {
      db.insert(whispersTable)
        .values({
          id: `w_${i}`,
          childId: 'child_dabao',
          scope: 'global',
          characterId: null,
          goal: `目标 ${i}`,
          status: i < 2 ? 'active' : 'completed',
          expiresAt: null,
          progressLogJson: '[]',
          createdAt: new Date(baseMs + i * 1000).toISOString(),
          updatedAt: new Date(baseMs + i * 1000).toISOString(),
        })
        .run();
    }

    const activeRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/parent/whispers?childId=child_dabao&status=active&limit=10',
      headers: { cookie, 'x-parent-pin-token': pinToken },
    });
    expect(activeRes.json().whispers).toHaveLength(2);
    expect(activeRes.json().hasMore).toBe(false);

    const archived1 = (
      await ctx.app.inject({
        method: 'GET',
        url: '/api/parent/whispers?childId=child_dabao&status=archived&limit=3',
        headers: { cookie, 'x-parent-pin-token': pinToken },
      })
    ).json();
    expect(archived1.whispers).toHaveLength(3);
    expect(archived1.hasMore).toBe(true);

    const archived2 = (
      await ctx.app.inject({
        method: 'GET',
        url: `/api/parent/whispers?childId=child_dabao&status=archived&limit=3&cursor=${encodeURIComponent(archived1.nextCursor)}`,
        headers: { cookie, 'x-parent-pin-token': pinToken },
      })
    ).json();
    expect(archived2.whispers).toHaveLength(1);
    expect(archived2.hasMore).toBe(false);
  });
});

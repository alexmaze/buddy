import { catalog, version } from '../services/openings/catalog.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  CharacterPublicDTO,
  ParentCharacterDTO,
  ResetCharacterMemoryResultDTO,
  WhisperProgressEntry,
} from '@buddy/shared';
import { and, eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp, type BuddyAppContext } from '../app.js';
import type { AppConfig } from '../config.js';
import {
  charactersTable,
  childCharacterRelationsTable,
  dailyUsageTable,
  explorationCardsTable,
  managerMessagesTable,
  messagesTable,
  safetyAlertsTable,
  sessionsTable,
  whispersTable,
} from '../db/schema.js';
import { EMPTY_MEMORY, parseMemory } from '../services/memoryService.js';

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
    volcArkModelId: 'doubao-seed-1-6-250615',
    volcSpeechApiKey: '',
    volcAsrResourceId: 'volc.seedasr.sauc.duration',
    volcTtsBaseUrl: 'https://voice.cn-beijing.volces.com/api/v3',
    volcTtsModelId: 'doubao-seed-tts-3.0',
  };
}

describe('Character Memory Reset (First-Meet Mode)', () => {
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

  async function bootApp(): Promise<{
    ctx: BuddyAppContext;
    headers: { cookie: string; 'x-parent-pin-token': string };
  }> {
    const uploadsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'buddy-char-reset-test-'));
    tempDirs.push(uploadsDir);
    const config = makeTestConfig(uploadsDir);
    const ctx = await createApp({ config, forceMockAi: true });
    contexts.push(ctx);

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
    expect(pinRes.statusCode).toBe(200);
    const { pinToken } = pinRes.json<{ pinToken: string }>();

    return {
      ctx,
      headers: { cookie, 'x-parent-pin-token': pinToken },
    };
  }

  it('keeps generated questions private until PIN review, supports withdrawal and independent switches', async () => {
    const { ctx, headers } = await bootApp();
    const { db, sqlite } = ctx.dbHandle;
    const ch = db.select().from(charactersTable).get()!;
    const url = '/api/parent/openings';
    const update = (payload: object) => ctx.app.inject({ method: 'POST', url, headers, payload });
    const visible = () => catalog(db, ch, Date.now()).some(item => item.id === 'gen-trial');
    sqlite.prepare(`INSERT INTO opening_candidates(id,character_id,version,direction,topic,activity,question,
      opening,reply,fingerprint,created_at,expires_at) VALUES('gen-trial',?,?,'book/idea-4','book','接一句',
      '月亮图书馆','一本书里藏着一轮小月亮。','打开看看！','test',?,?)`)
      .run(ch.id, version(ch), Date.now(), Date.now() + 60_000);
    expect((await ctx.app.inject({ url, headers: { cookie: headers.cookie } })).statusCode).toBe(403);
    expect(visible()).toBe(false);
    const initial = (await ctx.app.inject({ url, headers })).json();
    expect(initial.settings.generation).toBe(false);
    expect(initial.drafts[0].status).toBe('pending');
    expect((await update({ id: 'gen-trial', status: 'approved', opening: 'new' })).statusCode).toBe(400);
    expect((await update({ id: 'gen-trial', status: 'approved' })).statusCode).toBe(200);
    expect(visible()).toBe(true);
    expect((await update({ id: 'gen-trial', status: 'rejected' })).statusCode).toBe(200);
    expect(visible()).toBe(false);
    expect((await update({ id: 'gen-trial', status: 'approved' })).statusCode).toBe(409);
    const settings = { generation: false, rotation: true, continuation: false };
    expect((await update({ settings })).json().settings).toEqual(settings);
  });

  it('rejects unauthenticated reset and returns 404 for unknown character', async () => {
    const { ctx, headers } = await bootApp();

    const noPinRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/parent/characters/char_doraemon/reset-memory',
      headers: { cookie: headers.cookie },
      payload: {},
    });
    expect(noPinRes.statusCode).toBe(403);

    const missingRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/parent/characters/char_nonexistent/reset-memory',
      headers,
      payload: {},
    });
    expect(missingRes.statusCode).toBe(404);
  });

  it('clears all chat history, memory, alerts, cards, and whisper progress for the target character while isolating other characters and preserving config', async () => {
    const { ctx, headers } = await bootApp();
    const { db } = ctx.dbHandle;
    const now = new Date().toISOString();

    // Seed rich interaction data for Doraemon (target) and Mike Fox (control)
    db.insert(childCharacterRelationsTable)
      .values([
        {
          id: 'rel_dora_1',
          childId: 'child_dabao',
          characterId: 'char_doraemon',
          hasMet: true,
          relationshipStage: 'best_friend',
          effectiveTurns: 45,
          sessionCount: 12,
          childPreferredName: '小宝',
          memoryJson: JSON.stringify({
            likes: ['恐龙', '乐高'],
            dislikes: ['苦瓜'],
            insideJokes: ['铜锣烧大冒险'],
            promises: ['周末一起画飞船'],
            exploredTopics: ['黑洞'],
            recentHighlights: ['今天搭了超级火箭'],
          }),
          todayStatus: '聊了黑洞和飞船',
          todayStatusDate: '2026-12-16',
          updatedAt: now,
        },
        {
          id: 'rel_mike_1',
          childId: 'child_dabao',
          characterId: 'char_mike_fox',
          hasMet: true,
          relationshipStage: 'familiar',
          effectiveTurns: 15,
          sessionCount: 4,
          childPreferredName: '大侦探助手',
          memoryJson: JSON.stringify({
            likes: ['放大镜'],
            dislikes: [],
            insideJokes: [],
            promises: [],
            exploredTopics: ['火山'],
            recentHighlights: ['解开了火山谜题'],
          }),
          todayStatus: '正在研究火山岩',
          todayStatusDate: '2026-12-16',
          updatedAt: now,
        },
      ])
      .run();

    db.insert(sessionsTable)
      .values([
        {
          id: 'sess_dora_1',
          childId: 'child_dabao',
          characterId: 'char_doraemon',
          startedAt: now,
          durationSeconds: 300,
          status: 'summarized',
          summaryText: '和哆啦A梦聊了黑洞',
        },
        {
          id: 'sess_dora_2',
          childId: 'child_dabao',
          characterId: 'char_doraemon',
          startedAt: now,
          durationSeconds: 180,
          status: 'summarized',
          summaryText: '和哆啦A梦聊了乐高',
        },
        {
          id: 'sess_mike_1',
          childId: 'child_dabao',
          characterId: 'char_mike_fox',
          startedAt: now,
          durationSeconds: 240,
          status: 'summarized',
          summaryText: '和迈克狐聊了火山',
        },
      ])
      .run();

    db.insert(messagesTable)
      .values([
        {
          id: 'msg_dora_1',
          sessionId: 'sess_dora_1',
          role: 'user',
          content: '黑洞是什么？',
          createdAt: now,
        },
        {
          id: 'msg_mike_1',
          sessionId: 'sess_mike_1',
          role: 'user',
          content: '火山为什么会喷发？',
          createdAt: now,
        },
      ])
      .run();

    db.insert(safetyAlertsTable)
      .values([
        {
          id: 'alert_dora_1',
          childId: 'child_dabao',
          characterId: 'char_doraemon',
          sessionId: 'sess_dora_1',
          severity: 'attention',
          category: 'other',
          summary: '哆啦A梦会话告警',
          createdAt: now,
        },
        {
          id: 'alert_mike_1',
          childId: 'child_dabao',
          characterId: 'char_mike_fox',
          sessionId: 'sess_mike_1',
          severity: 'attention',
          category: 'other',
          summary: '迈克狐会话告警',
          createdAt: now,
        },
      ])
      .run();

    db.insert(explorationCardsTable)
      .values([
        {
          id: 'card_dora_1',
          childId: 'child_dabao',
          characterId: 'char_doraemon',
          sessionId: 'sess_dora_1',
          title: '黑洞科普卡片',
          htmlContent: '<div>black hole</div>',
          createdAt: now,
        },
        {
          id: 'card_mike_1',
          childId: 'child_dabao',
          characterId: 'char_mike_fox',
          sessionId: 'sess_mike_1',
          title: '火山科普卡片',
          htmlContent: '<div>volcano</div>',
          createdAt: now,
        },
      ])
      .run();

    const doraProgress: WhisperProgressEntry = {
      date: '2026-12-16',
      sessionId: 'sess_dora_1',
      characterId: 'char_doraemon',
      characterName: '哆啦A梦',
      reaction: '自然聊到了睡前刷牙',
    };
    const mikeProgress: WhisperProgressEntry = {
      date: '2026-12-16',
      sessionId: 'sess_mike_1',
      characterId: 'char_mike_fox',
      characterName: '神探迈克狐',
      reaction: '顺带提了早睡好处',
    };

    db.insert(whispersTable)
      .values([
        {
          id: 'whisp_dora_only',
          childId: 'child_dabao',
          scope: 'character',
          characterId: 'char_doraemon',
          goal: '多鼓励自己刷牙',
          status: 'active',
          progressLogJson: JSON.stringify([doraProgress]),
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'whisp_global_mixed',
          childId: 'child_dabao',
          scope: 'global',
          characterId: null,
          goal: '提醒按时睡觉',
          status: 'active',
          progressLogJson: JSON.stringify([doraProgress, mikeProgress]),
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    db.insert(dailyUsageTable)
      .values({
        id: 'usage_1',
        childId: 'child_dabao',
        date: '2026-12-16',
        totalSeconds: 600,
        updatedAt: now,
      })
      .run();

    db.insert(managerMessagesTable)
      .values({
        id: 'mgr_msg_1',
        childId: 'child_dabao',
        role: 'parent',
        content: '最近大宝状态怎么样？',
        createdAt: now,
      })
      .run();

    // Verify pre-reset relationship stage is visible in GET /api/parent/characters
    const beforeCharsRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/parent/characters',
      headers,
    });
    expect(beforeCharsRes.statusCode).toBe(200);
    const beforeDora = beforeCharsRes
      .json<{ characters: ParentCharacterDTO[] }>()
      .characters.find((c) => c.id === 'char_doraemon');
    expect(beforeDora?.relationshipStage).toBe('best_friend');
    expect(beforeDora?.hasMet).toBe(true);
    expect(beforeDora?.sessionCount).toBe(12);

    // Execute reset-memory for Doraemon
    const resetRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/parent/characters/char_doraemon/reset-memory',
      headers,
      payload: {},
    });
    expect(resetRes.statusCode).toBe(200);
    const resetBody = resetRes.json<ResetCharacterMemoryResultDTO>();
    expect(resetBody).toEqual({
      ok: true,
      characterId: 'char_doraemon',
      deletedSessions: 2,
      deletedCards: 1,
      clearedWhisperProgress: 2,
    });

    // 1. Target character still exists with intact lore/voice/expressions
    const doraChar = db
      .select()
      .from(charactersTable)
      .where(eq(charactersTable.id, 'char_doraemon'))
      .get();
    expect(doraChar).toBeDefined();
    expect(doraChar!.name).toBe('哆啦A梦');

    // 2. Target relation reset to first_meet
    const doraRel = db
      .select()
      .from(childCharacterRelationsTable)
      .where(
        and(
          eq(childCharacterRelationsTable.childId, 'child_dabao'),
          eq(childCharacterRelationsTable.characterId, 'char_doraemon'),
        ),
      )
      .get()!;
    expect(doraRel.hasMet).toBe(false);
    expect(doraRel.relationshipStage).toBe('first_meet');
    expect(doraRel.effectiveTurns).toBe(0);
    expect(doraRel.sessionCount).toBe(0);
    expect(doraRel.childPreferredName).toBeNull();
    expect(parseMemory(doraRel.memoryJson)).toEqual(EMPTY_MEMORY);
    expect(doraRel.todayStatus).toContain('四维口袋');

    // 3. Target sessions, messages, alerts, cards are gone
    expect(
      db.select().from(sessionsTable).where(eq(sessionsTable.characterId, 'char_doraemon')).all(),
    ).toHaveLength(0);
    expect(
      db.select().from(messagesTable).where(eq(messagesTable.id, 'msg_dora_1')).get(),
    ).toBeUndefined();
    expect(
      db.select().from(safetyAlertsTable).where(eq(safetyAlertsTable.id, 'alert_dora_1')).get(),
    ).toBeUndefined();
    expect(
      db
        .select()
        .from(explorationCardsTable)
        .where(eq(explorationCardsTable.characterId, 'char_doraemon'))
        .all(),
    ).toHaveLength(0);

    // 4. Whispers tasks preserved, but Doraemon progress entries removed
    const doraWhisper = db
      .select()
      .from(whispersTable)
      .where(eq(whispersTable.id, 'whisp_dora_only'))
      .get()!;
    expect(doraWhisper.goal).toBe('多鼓励自己刷牙');
    expect(JSON.parse(doraWhisper.progressLogJson)).toEqual([]);

    const globalWhisper = db
      .select()
      .from(whispersTable)
      .where(eq(whispersTable.id, 'whisp_global_mixed'))
      .get()!;
    const remainingGlobalLog = JSON.parse(globalWhisper.progressLogJson) as WhisperProgressEntry[];
    expect(remainingGlobalLog).toHaveLength(1);
    expect(remainingGlobalLog[0]?.characterId).toBe('char_mike_fox');

    // 5. Control character (Mike Fox) completely untouched
    const mikeRel = db
      .select()
      .from(childCharacterRelationsTable)
      .where(eq(childCharacterRelationsTable.characterId, 'char_mike_fox'))
      .get()!;
    expect(mikeRel.hasMet).toBe(true);
    expect(mikeRel.relationshipStage).toBe('familiar');
    expect(mikeRel.sessionCount).toBe(4);
    expect(mikeRel.childPreferredName).toBe('大侦探助手');
    expect(
      db.select().from(sessionsTable).where(eq(sessionsTable.id, 'sess_mike_1')).get(),
    ).toBeDefined();
    expect(
      db.select().from(messagesTable).where(eq(messagesTable.id, 'msg_mike_1')).get(),
    ).toBeDefined();
    expect(
      db.select().from(safetyAlertsTable).where(eq(safetyAlertsTable.id, 'alert_mike_1')).get(),
    ).toBeDefined();
    expect(
      db.select().from(explorationCardsTable).where(eq(explorationCardsTable.id, 'card_mike_1')).get(),
    ).toBeDefined();

    // 6. Daily usage & manager messages preserved
    expect(
      db.select().from(dailyUsageTable).where(eq(dailyUsageTable.id, 'usage_1')).get()?.totalSeconds,
    ).toBe(600);
    expect(
      db.select().from(managerMessagesTable).where(eq(managerMessagesTable.id, 'mgr_msg_1')).get(),
    ).toBeDefined();

    // 7. Parent & child character APIs reflect first_meet immediately
    const afterParentCharsRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/parent/characters',
      headers,
    });
    const afterParentDora = afterParentCharsRes
      .json<{ characters: ParentCharacterDTO[] }>()
      .characters.find((c) => c.id === 'char_doraemon');
    expect(afterParentDora?.relationshipStage).toBe('first_meet');
    expect(afterParentDora?.hasMet).toBe(false);
    expect(afterParentDora?.sessionCount).toBe(0);

    const childCharsRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/children/child_dabao/characters',
      headers: { cookie: headers.cookie },
    });
    expect(childCharsRes.statusCode).toBe(200);
    const childDora = childCharsRes
      .json<{ characters: CharacterPublicDTO[] }>()
      .characters.find((c) => c.id === 'char_doraemon');
    expect(childDora?.hasMet).toBe(false);
    expect(childDora?.recentHighlights).toEqual([]);
    expect(childDora?.exploredTopics).toEqual([]);
  });
});

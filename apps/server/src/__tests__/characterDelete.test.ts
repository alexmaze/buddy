import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { PeerRelation } from '@buddy/shared';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp, type BuddyAppContext } from '../app.js';
import type { AppConfig } from '../config.js';
import {
  charactersTable,
  childCharacterRelationsTable,
  explorationCardsTable,
  messagesTable,
  safetyAlertsTable,
  sessionsTable,
  whispersTable,
} from '../db/schema.js';
import { seedDatabase } from '../db/seed.js';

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

describe('Character Deletion', () => {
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
    config: AppConfig;
    headers: { cookie: string; 'x-parent-pin-token': string };
  }> {
    const uploadsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'buddy-char-del-test-'));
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
      config,
      headers: { cookie, 'x-parent-pin-token': pinToken },
    };
  }

  it('rejects unauthenticated delete and returns 404 for missing character', async () => {
    const { ctx, headers } = await bootApp();

    const noPinRes = await ctx.app.inject({
      method: 'DELETE',
      url: '/api/parent/characters/char_doraemon',
      headers: { cookie: headers.cookie },
    });
    expect(noPinRes.statusCode).toBe(403);

    const missingRes = await ctx.app.inject({
      method: 'DELETE',
      url: '/api/parent/characters/char_nonexistent',
      headers,
    });
    expect(missingRes.statusCode).toBe(404);
  });

  it('hard-deletes a custom character, cascades related rows, removes character whispers, and cleans up uploaded avatars', async () => {
    const { ctx, config, headers } = await bootApp();
    const { db } = ctx.dbHandle;

    // 1. Create custom character (also creates SVG files under uploadsDir/avatars/<slug>)
    const createRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/parent/characters',
      headers,
      payload: {
        name: '恐龙博士',
        slug: 'dino-doc',
        voiceId: 'multi_male_shaonianzixin_v3_uranus_bigtts',
        lore: {
          identity: '热爱古生物学的恐龙博物馆馆长',
          personality: ['博学', '耐心'],
          hobbies: ['研究化石'],
          quirks: ['喜欢推眼镜'],
          catchphrases: ['看看这块化石！'],
          speakingStyle: '生动有趣',
          favoriteTopics: ['恐龙'],
          themeColor: '#10B981',
          accentColor: '#FDE047',
        },
      },
    });
    expect(createRes.statusCode).toBe(200);
    const { character } = createRes.json() as { character: { id: string; slug: string } };

    const avatarDir = path.join(config.uploadsDir, 'avatars', character.slug);
    expect(fs.existsSync(avatarDir)).toBe(true);

    // 2. Seed related rows across all dependent tables
    const now = new Date().toISOString();
    db.insert(childCharacterRelationsTable)
      .values({
        id: 'rel_dino_1',
        childId: 'child_dabao',
        characterId: character.id,
        hasMet: true,
        relationshipStage: 'familiar',
        effectiveTurns: 10,
        sessionCount: 2,
        memoryJson: '{}',
        updatedAt: now,
      })
      .run();

    db.insert(sessionsTable)
      .values({
        id: 'sess_dino_1',
        childId: 'child_dabao',
        characterId: character.id,
        startedAt: now,
        durationSeconds: 120,
        status: 'summarized',
        summaryText: '聊了霸王龙',
      })
      .run();

    db.insert(messagesTable)
      .values({
        id: 'msg_dino_1',
        sessionId: 'sess_dino_1',
        role: 'user',
        content: '霸王龙吃什么？',
        createdAt: now,
      })
      .run();

    db.insert(safetyAlertsTable)
      .values({
        id: 'alert_dino_1',
        childId: 'child_dabao',
        characterId: character.id,
        sessionId: 'sess_dino_1',
        severity: 'attention',
        category: 'other',
        summary: '测试告警',
        createdAt: now,
      })
      .run();

    db.insert(explorationCardsTable)
      .values({
        id: 'card_dino_1',
        childId: 'child_dabao',
        characterId: character.id,
        sessionId: 'sess_dino_1',
        title: '霸王龙档案',
        htmlContent: '<div>card</div>',
        createdAt: now,
      })
      .run();

    db.insert(whispersTable)
      .values([
        {
          id: 'whisp_dino_scoped',
          childId: 'child_dabao',
          scope: 'character',
          characterId: character.id,
          goal: '多讲讲恐龙科普',
          status: 'active',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'whisp_global_keep',
          childId: 'child_dabao',
          scope: 'global',
          characterId: null,
          goal: '提醒按时睡觉',
          status: 'active',
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    // 3. Delete character
    const delRes = await ctx.app.inject({
      method: 'DELETE',
      url: `/api/parent/characters/${character.id}`,
      headers,
    });
    expect(delRes.statusCode).toBe(200);
    expect(delRes.json()).toEqual({ ok: true, deletedId: character.id });

    // 4. Verify database cleanup
    expect(
      db.select().from(charactersTable).where(eq(charactersTable.id, character.id)).get(),
    ).toBeUndefined();
    expect(
      db
        .select()
        .from(childCharacterRelationsTable)
        .where(eq(childCharacterRelationsTable.characterId, character.id))
        .all(),
    ).toHaveLength(0);
    expect(
      db.select().from(sessionsTable).where(eq(sessionsTable.id, 'sess_dino_1')).get(),
    ).toBeUndefined();
    expect(
      db.select().from(messagesTable).where(eq(messagesTable.id, 'msg_dino_1')).get(),
    ).toBeUndefined();
    expect(
      db.select().from(safetyAlertsTable).where(eq(safetyAlertsTable.id, 'alert_dino_1')).get(),
    ).toBeUndefined();
    expect(
      db
        .select()
        .from(explorationCardsTable)
        .where(eq(explorationCardsTable.id, 'card_dino_1'))
        .get(),
    ).toBeUndefined();
    expect(
      db.select().from(whispersTable).where(eq(whispersTable.id, 'whisp_dino_scoped')).get(),
    ).toBeUndefined();
    expect(
      db.select().from(whispersTable).where(eq(whispersTable.id, 'whisp_global_keep')).get(),
    ).toBeDefined();

    // 5. Verify uploaded avatar directory cleanup
    expect(fs.existsSync(avatarDir)).toBe(false);
  });

  it('allows deleting built-in characters, cleans peerRelations, and does not resurrect them on re-seed', async () => {
    const { ctx, config, headers } = await bootApp();
    const { db } = ctx.dbHandle;

    // Delete built-in Doraemon
    const delRes = await ctx.app.inject({
      method: 'DELETE',
      url: '/api/parent/characters/char_doraemon',
      headers,
    });
    expect(delRes.statusCode).toBe(200);

    // Other built-in characters should no longer reference doraemon in peerRelationsJson
    const mikeFox = db
      .select()
      .from(charactersTable)
      .where(eq(charactersTable.id, 'char_mike_fox'))
      .get()!;
    const mikePeers = JSON.parse(mikeFox.peerRelationsJson) as PeerRelation[];
    expect(mikePeers.some((p) => p.characterSlug === 'doraemon')).toBe(false);
    expect(mikePeers.some((p) => p.characterSlug === 'ultraman')).toBe(true);

    // Delete remaining built-in characters as well
    await ctx.app.inject({
      method: 'DELETE',
      url: '/api/parent/characters/char_mike_fox',
      headers,
    });
    await ctx.app.inject({
      method: 'DELETE',
      url: '/api/parent/characters/char_ultraman',
      headers,
    });
    await ctx.app.inject({
      method: 'DELETE',
      url: '/api/parent/characters/char_ha_xiao_lang',
      headers,
    });
    expect(db.select().from(charactersTable).all()).toHaveLength(0);

    // Simulate server restart by calling seedDatabase again
    seedDatabase(db, config);
    expect(db.select().from(charactersTable).all()).toHaveLength(0);
  });
});

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  BuddyConfigBundle,
  ChildProfileDTO,
  ParentCharacterDTO,
  ParentDashboardDTO,
} from '@buddy/shared';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp, type BuddyAppContext } from '../app.js';
import type { AppConfig } from '../config.js';
import {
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
    volcArkModelId: 'doubao-seed-1-6-250615',
    volcSpeechApiKey: '',
    volcAsrResourceId: 'volc.seedasr.sauc.duration',
    volcTtsBaseUrl: 'https://voice.cn-beijing.volces.com/api/v3',
    volcTtsModelId: 'doubao-seed-tts-3.0',
  };
}

describe('Multi-Child Profiles, Per-Child PIN & Visibility', () => {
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

  async function bootApp() {
    const uploadsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'buddy-multi-child-test-'));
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
      cookie,
      headers: { cookie, 'x-parent-pin-token': pinToken },
    };
  }

  it('creates, updates, verifies per-child PIN, and clears PIN safely', async () => {
    const { ctx, cookie, headers } = await bootApp();

    // Create second child with avatar, themeColor, and 4-digit PIN
    const createRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/parent/children',
      headers,
      payload: {
        name: '二宝',
        avatar: 'dino',
        themeColor: '#10B981',
        pin: '2580',
        subtitleMode: 'hidden',
      },
    });
    expect(createRes.statusCode).toBe(200);
    const { child: erbao } = createRes.json<{ child: ChildProfileDTO }>();
    expect(erbao.name).toBe('二宝');
    expect(erbao.avatar).toBe('dino');
    expect(erbao.themeColor).toBe('#10B981');
    expect(erbao.hasPin).toBe(true);
    expect(erbao.subtitleMode).toBe('hidden');
    expect('pinHash' in (erbao as unknown as Record<string, unknown>)).toBe(false);

    // List children returns both dabao and erbao
    const listRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/children',
      headers: { cookie },
    });
    expect(listRes.statusCode).toBe(200);
    const { children } = listRes.json<{ children: ChildProfileDTO[] }>();
    expect(children).toHaveLength(2);
    expect(children[0]!.id).toBe('child_dabao');
    expect(children[0]!.hasPin).toBe(false);
    expect(children[1]!.id).toBe(erbao.id);
    expect(children[1]!.hasPin).toBe(true);

    // Wrong PIN fails with 401
    const badPinRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/children/${erbao.id}/verify-pin`,
      headers: { cookie },
      payload: { pin: '0000' },
    });
    expect(badPinRes.statusCode).toBe(401);

    // Correct PIN succeeds
    const goodPinRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/children/${erbao.id}/verify-pin`,
      headers: { cookie },
      payload: { pin: '2580' },
    });
    expect(goodPinRes.statusCode).toBe(200);

    // Update PIN to 1357
    const updatePinRes = await ctx.app.inject({
      method: 'PUT',
      url: `/api/parent/children/${erbao.id}`,
      headers,
      payload: { pin: '1357' },
    });
    expect(updatePinRes.statusCode).toBe(200);
    expect(updatePinRes.json<{ child: ChildProfileDTO }>().child.hasPin).toBe(true);

    // Old PIN now fails, new PIN succeeds
    expect(
      (
        await ctx.app.inject({
          method: 'POST',
          url: `/api/children/${erbao.id}/verify-pin`,
          headers: { cookie },
          payload: { pin: '2580' },
        })
      ).statusCode,
    ).toBe(401);
    expect(
      (
        await ctx.app.inject({
          method: 'POST',
          url: `/api/children/${erbao.id}/verify-pin`,
          headers: { cookie },
          payload: { pin: '1357' },
        })
      ).statusCode,
    ).toBe(200);

    // Clear PIN
    const clearPinRes = await ctx.app.inject({
      method: 'PUT',
      url: `/api/parent/children/${erbao.id}`,
      headers,
      payload: { clearPin: true },
    });
    expect(clearPinRes.statusCode).toBe(200);
    expect(clearPinRes.json<{ child: ChildProfileDTO }>().child.hasPin).toBe(false);
  });

  it('enforces per-child character visibility without affecting other children', async () => {
    const { ctx, cookie, headers } = await bootApp();

    const createRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/parent/children',
      headers,
      payload: { name: '二宝', avatar: 'rabbit', themeColor: '#EC4899' },
    });
    const { child: erbao } = createRes.json<{ child: ChildProfileDTO }>();

    // Hide ultraman for erbao
    const hideRes = await ctx.app.inject({
      method: 'PUT',
      url: `/api/parent/children/${erbao.id}/characters/char_ultraman/visibility`,
      headers,
      payload: { visible: false },
    });
    expect(hideRes.statusCode).toBe(200);
    expect(hideRes.json<{ hiddenCharacterIds: string[] }>().hiddenCharacterIds).toEqual([
      'char_ultraman',
    ]);

    // erbao's child-facing characters exclude ultraman
    const erbaoCharsRes = await ctx.app.inject({
      method: 'GET',
      url: `/api/children/${erbao.id}/characters`,
      headers: { cookie },
    });
    expect(erbaoCharsRes.statusCode).toBe(200);
    const erbaoCharIds = erbaoCharsRes
      .json<{ characters: Array<{ id: string }> }>()
      .characters.map((c) => c.id);
    expect(erbaoCharIds).not.toContain('char_ultraman');
    expect(erbaoCharIds).toContain('char_doraemon');

    // dabao's child-facing characters still include ultraman
    const dabaoCharsRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/children/child_dabao/characters',
      headers: { cookie },
    });
    const dabaoCharIds = dabaoCharsRes
      .json<{ characters: Array<{ id: string }> }>()
      .characters.map((c) => c.id);
    expect(dabaoCharIds).toContain('char_ultraman');

    // Parent characters endpoint reflects visibleForChild per child
    const parentErbaoChars = (
      await ctx.app.inject({
        method: 'GET',
        url: `/api/parent/characters?childId=${erbao.id}`,
        headers,
      })
    ).json<{ characters: ParentCharacterDTO[] }>().characters;
    expect(parentErbaoChars.find((c) => c.id === 'char_ultraman')?.visibleForChild).toBe(false);
    expect(parentErbaoChars.find((c) => c.id === 'char_doraemon')?.visibleForChild).toBe(true);
  });

  it('tracks cross-child unresolved alerts, cascades on delete, and blocks deleting last child', async () => {
    const { ctx, headers } = await bootApp();

    // Attempting to delete the only child fails
    const cannotDeleteOnly = await ctx.app.inject({
      method: 'DELETE',
      url: '/api/parent/children/child_dabao',
      headers,
    });
    expect(cannotDeleteOnly.statusCode).toBe(400);

    // Create second child
    const createRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/parent/children',
      headers,
      payload: { name: '二宝' },
    });
    const { child: erbao } = createRes.json<{ child: ChildProfileDTO }>();

    // Seed a session + unresolved alert + whisper for erbao
    const now = new Date().toISOString();
    ctx.dbHandle.db
      .insert(sessionsTable)
      .values({
        id: 'sess_erbao_1',
        childId: erbao.id,
        characterId: 'char_doraemon',
        startedAt: now,
        status: 'summarized',
      })
      .run();
    ctx.dbHandle.db
      .insert(safetyAlertsTable)
      .values({
        id: 'alert_erbao_1',
        childId: erbao.id,
        characterId: 'char_doraemon',
        sessionId: 'sess_erbao_1',
        severity: 'high_risk',
        category: 'other',
        summary: '测试告警',
        isResolved: false,
        createdAt: now,
      })
      .run();
    ctx.dbHandle.db
      .insert(whispersTable)
      .values({
        id: 'whisper_erbao_1',
        childId: erbao.id,
        scope: 'global',
        goal: '多喝水',
        status: 'active',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    // Dashboard for dabao reports 0 for dabao and 1 for erbao in unresolvedAlertsByChild
    const dashRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/parent/dashboard?childId=child_dabao',
      headers,
    });
    expect(dashRes.statusCode).toBe(200);
    const dash = dashRes.json<ParentDashboardDTO>();
    expect(dash.children).toHaveLength(2);
    expect(dash.unresolvedAlertCount).toBe(0);
    expect(dash.unresolvedAlertsByChild['child_dabao']).toBe(0);
    expect(dash.unresolvedAlertsByChild[erbao.id]).toBe(1);

    // Delete erbao -> cascades sessions, alerts, whispers
    const delRes = await ctx.app.inject({
      method: 'DELETE',
      url: `/api/parent/children/${erbao.id}`,
      headers,
    });
    expect(delRes.statusCode).toBe(200);

    expect(
      ctx.dbHandle.db.select().from(sessionsTable).where(eq(sessionsTable.childId, erbao.id)).all(),
    ).toHaveLength(0);
    expect(
      ctx.dbHandle.db.select().from(safetyAlertsTable).where(eq(safetyAlertsTable.childId, erbao.id)).all(),
    ).toHaveLength(0);
    expect(
      ctx.dbHandle.db.select().from(whispersTable).where(eq(whispersTable.childId, erbao.id)).all(),
    ).toHaveLength(0);
  });

  it('exports and imports multi-child avatar, themeColor, and hiddenCharacterSlugs', async () => {
    const { ctx, headers } = await bootApp();

    const createRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/parent/children',
      headers,
      payload: {
        name: '小满',
        avatar: 'astronaut',
        themeColor: '#8B5CF6',
        hiddenCharacterIds: ['char_mike_fox'],
      },
    });
    const { child: xiaoman } = createRes.json<{ child: ChildProfileDTO }>();

    const exportRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/parent/config/export',
      headers,
    });
    expect(exportRes.statusCode).toBe(200);
    const bundle = exportRes.json<BuddyConfigBundle>();
    const exportedXiaoman = bundle.children?.find((c) => c.id === xiaoman.id);
    expect(exportedXiaoman?.avatar).toBe('astronaut');
    expect(exportedXiaoman?.themeColor).toBe('#8B5CF6');
    expect(exportedXiaoman?.hiddenCharacterSlugs).toEqual(['mike-fox']);

    // Boot a fresh instance and import the bundle
    const fresh = await bootApp();
    const importRes = await fresh.ctx.app.inject({
      method: 'POST',
      url: '/api/parent/config/import',
      headers: fresh.headers,
      payload: {
        bundle,
        options: {
          importModelSettings: false,
          importMcpSettings: false,
          importCharacters: true,
          importChildren: true,
        },
      },
    });
    expect(importRes.statusCode).toBe(200);

    const listRes = await fresh.ctx.app.inject({
      method: 'GET',
      url: '/api/children',
      headers: { cookie: fresh.cookie },
    });
    const imported = listRes
      .json<{ children: ChildProfileDTO[] }>()
      .children.find((c) => c.id === xiaoman.id);
    expect(imported?.name).toBe('小满');
    expect(imported?.avatar).toBe('astronaut');
    expect(imported?.themeColor).toBe('#8B5CF6');
    expect(imported?.hiddenCharacterIds).toEqual(['char_mike_fox']);
  });
});

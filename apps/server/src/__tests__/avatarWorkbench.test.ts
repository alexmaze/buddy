import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BUILTIN_CHARACTER_SLUGS, CharacterExpressionSchema } from '@buddy/shared';
import type {
  AvatarGenerationPreviewDTO,
  ModelSettingsPublicDTO,
  ParentCharacterDTO,
} from '@buddy/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp, type BuddyAppContext } from '../app.js';
import { seedDatabase } from '../db/seed.js';
import type { AppConfig } from '../config.js';
import {
  buildFallbackAvatarDraft,
  composeAvatarSvgs,
  sanitizeSvgFragment,
} from '../services/visualGenerator.js';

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

describe('AI Avatar Workbench & avatar_generator slot', () => {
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
    uploadsDir: string;
  }> {
    const uploadsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'buddy-avatar-test-'));
    tempDirs.push(uploadsDir);
    const cfg = makeTestConfig(uploadsDir);
    const ctx = await createApp({ config: cfg, forceMockAi: true });
    contexts.push(ctx);

    const loginRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { password: cfg.familyAccessPassword },
    });
    const cookie = loginRes.headers['set-cookie'] as string;

    const pinRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/parent-pin',
      headers: { cookie },
      payload: { pin: cfg.parentPin },
    });
    expect(pinRes.statusCode).toBe(200);
    const { pinToken } = pinRes.json<{ pinToken: string }>();
    return { ctx, headers: { cookie, 'x-parent-pin-token': pinToken }, uploadsDir };
  }

  it('seeds all four illustrated partners and restores each set of seven packaged SVGs', async () => {
    const { ctx, headers } = await bootApp();
    const list = await ctx.app.inject({ url: '/api/parent/characters', headers });
    const { characters } = list.json<{ characters: ParentCharacterDTO[] }>();
    expect(characters.map((ch) => ch.slug).sort()).toEqual([
      'doraemon', 'ha-xiao-lang', 'mike-fox', 'ultraman',
    ]);
    expect(new Set(characters.map((ch) => ch.slug))).toEqual(BUILTIN_CHARACTER_SLUGS);
    for (const ch of characters) {
      expect(ch.lore.appearancePrompt).toBeTruthy();
      expect(ch.lore.greetingHints).toHaveLength(8);
      const images = new Set<string>();
      for (const key of CharacterExpressionSchema.options) {
        const url = ch.expressions[key];
        expect(url).toBe(`/avatars/${ch.slug}/${key}.svg`);
        const svg = fs.readFileSync(new URL(`../../../web/public${url}`, import.meta.url), 'utf8');
        expect(svg).toContain('viewBox="0 0 240 240"');
        expect(svg).not.toMatch(/<(script|foreignObject|image)\b/i);
        images.add(svg);
      }
      expect(images.size).toBe(7);
      const res = await ctx.app.inject({
        method: 'POST', url: `/api/parent/characters/${ch.id}/avatars/reset-builtin`, headers,
      });
      expect(res.statusCode).toBe(200);
      expect(res.json().character.expressions).toEqual(ch.expressions);
    }
  });

  it('keeps a pre-existing 哈小浪 and his uploads until a parent restores the built-in art', async () => {
    const { ctx, headers, uploadsDir } = await bootApp();
    const { db, sqlite } = ctx.dbHandle;
    const custom = { idle: '/uploads/avatars/ha-xiao-lang/idle.svg?v=1' };
    sqlite.prepare("UPDATE characters SET id=?, voice_id=?, expressions_json=? WHERE slug='ha-xiao-lang'")
      .run('char_existing', 'zh_male_custom', JSON.stringify(custom));
    seedDatabase(db, makeTestConfig(uploadsDir));
    const list = await ctx.app.inject({ url: '/api/parent/characters', headers });
    const { characters } = list.json<{ characters: ParentCharacterDTO[] }>();
    const matching = characters.filter((ch) => ch.slug === 'ha-xiao-lang');
    expect(matching).toHaveLength(1);
    expect(matching[0]).toMatchObject({
      id: 'char_existing', voiceId: 'zh_male_custom', expressions: custom,
    });
    const res = await ctx.app.inject({
      method: 'POST', url: '/api/parent/characters/char_existing/avatars/reset-builtin', headers,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().character.expressions.idle).toBe('/avatars/ha-xiao-lang/idle.svg');
  });

  it('sanitizes unsafe SVG content and composes all 7 expressions consistently', () => {
    const dirty =
      '<circle cx="120" cy="120" r="60" onclick="alert(1)" fill="url(https://evil.test/x)"/>' +
      '<script>alert("xss")</script><foreignObject>bad</foreignObject>';
    const cleaned = sanitizeSvgFragment(dirty);
    expect(cleaned).toContain('<circle');
    expect(cleaned).not.toContain('<script');
    expect(cleaned).not.toContain('onclick');
    expect(cleaned).not.toContain('foreignObject');
    expect(cleaned).not.toContain('https://evil.test');

    const draft = buildFallbackAvatarDraft('恐龙博士', '#10B981', '#FDE047');
    const svgs = composeAvatarSvgs(draft);
    expect(Object.keys(svgs)).toHaveLength(7);
    for (const svg of Object.values(svgs)) {
      expect(svg).toContain('viewBox="0 0 240 240"');
      expect(svg).toContain('id="layer-base"');
    }
  });

  it('exposes avatar_generator slot, returns clear error in mock mode, applies preview + appearancePrompt, and resets builtin', async () => {
    const { ctx, headers, uploadsDir } = await bootApp();

    // 1. avatar_generator slot exists in model settings
    const settingsRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/parent/model-settings',
      headers,
    });
    expect(settingsRes.statusCode).toBe(200);
    const settings = settingsRes.json<ModelSettingsPublicDTO>();
    expect(settings.slots.avatar_generator).toBeDefined();
    expect(settings.effectiveModes.slots.avatar_generator).toBe('mock');

    // 2. Preview in mock mode returns clear 400 AVATAR_AI_UNAVAILABLE instead of silent overwrite
    const mockPreviewRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/parent/characters/char_doraemon/avatars/preview',
      headers,
      payload: { appearancePrompt: '戴红围巾的蓝猫' },
    });
    expect(mockPreviewRes.statusCode).toBe(400);
    expect(mockPreviewRes.json<{ error: string }>().error).toBe('AVATAR_AI_UNAVAILABLE');

    // 3. Fallback template preview succeeds
    const fallbackPreviewRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/parent/characters/char_doraemon/avatars/preview',
      headers,
      payload: {
        appearancePrompt: '戴红围巾的蓝猫',
        useFallbackTemplate: true,
      },
    });
    expect(fallbackPreviewRes.statusCode).toBe(200);
    const { preview } = fallbackPreviewRes.json<{ preview: AvatarGenerationPreviewDTO }>();
    expect(preview.mode).toBe('fallback');
    expect(Object.keys(preview.svgs)).toHaveLength(7);

    // 4. Apply preview writes all 7 SVG files and persists lore.appearancePrompt
    const applyRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/parent/characters/char_doraemon/avatars/apply',
      headers,
      payload: {
        draft: preview.draft,
        appearancePrompt: '戴红围巾的蓝猫，圆眼睛更亮',
      },
    });
    expect(applyRes.statusCode).toBe(200);
    const { character: appliedChar } = applyRes.json<{ character: ParentCharacterDTO }>();
    expect(appliedChar.lore.appearancePrompt).toBe('戴红围巾的蓝猫，圆眼睛更亮');
    expect(appliedChar.expressions.happy).toContain('/uploads/avatars/doraemon/happy.svg?v=');
    expect(fs.existsSync(path.join(uploadsDir, 'avatars', 'doraemon', 'happy.svg'))).toBe(true);

    // 5. Reset builtin restores /avatars/doraemon/*.svg
    const resetRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/parent/characters/char_doraemon/avatars/reset-builtin',
      headers,
      payload: {},
    });
    expect(resetRes.statusCode).toBe(200);
    const { character: resetChar } = resetRes.json<{ character: ParentCharacterDTO }>();
    expect(resetChar.expressions.happy).toBe('/avatars/doraemon/happy.svg');
  });
});

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  BuddyConfigBundle,
  ConfigImportResultDTO,
  ParentCharacterDTO,
} from '@buddy/shared';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp, type BuddyAppContext } from '../app.js';
import type { AppConfig } from '../config.js';
import { childCharacterRelationsTable, childrenTable } from '../db/schema.js';
import { getOrCreateRelation } from '../services/memoryService.js';
import { getStoredModelSettings } from '../services/modelConfigService.js';

function makeTestConfig(uploadsDir: string, overrides?: Partial<AppConfig>): AppConfig {
  return {
    port: 0,
    host: '127.0.0.1',
    nodeEnv: 'test',
    databasePath: ':memory:',
    uploadsDir,
    familyAccessPassword: 'test-family-pass',
    parentPin: '4321',
    sessionSecret: 'test-session-secret-key',
    volcArkApiKey: 'ark-plain-key-11112222',
    volcArkBaseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    volcArkModelId: 'doubao-seed-1-6-250615',
    volcSpeechApiKey: 'speech-plain-key-33334444',
    volcAsrResourceId: 'volc.seedasr.sauc.duration',
    volcTtsBaseUrl: 'https://voice.cn-beijing.volces.com/api/v3',
    volcTtsModelId: 'doubao-seed-tts-3.0',
    ...overrides,
  };
}

describe('Full System Config Export & Import', () => {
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
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'buddy-transfer-'));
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

  it('exports full config bundle with plaintext API keys and imports cleanly into a fresh instance', async () => {
    const srcConfig = makeTestConfig(createTempUploads());
    const srcCtx = await createApp({ config: srcConfig, forceMockAi: false });
    contexts.push(srcCtx);

    // Unauthenticated export must be rejected
    const unauth = await srcCtx.app.inject({
      method: 'GET',
      url: '/api/parent/config/export?includeSecrets=true',
    });
    expect(unauth.statusCode).toBe(401);

    const srcAuth = await authAsParent(srcCtx, srcConfig);

    // Customize a new character with modelOverride and update child profile on source instance
    const createCharRes = await srcCtx.app.inject({
      method: 'POST',
      url: '/api/parent/characters',
      headers: { cookie: srcAuth.cookie, 'x-parent-pin-token': srcAuth.pinToken },
      payload: {
        name: '恐龙博士',
        slug: 'dino-prof',
        voiceId: 'multi_male_ruyayichen_v3_uranus_bigtts',
        lore: {
          identity: '古生物学恐龙博物馆馆长',
          personality: ['博学', '幽默'],
          hobbies: ['挖化石'],
          quirks: [],
          catchphrases: ['哇哦，这块化石有故事！'],
          speakingStyle: '生动有趣',
          favoriteTopics: ['恐龙'],
          themeColor: '#10B981',
          accentColor: '#FDE047',
          greetingHint: '正在擦拭霸王龙化石',
        },
        modelOverride: {
          enabled: true,
          providerId: 'volcengine-ark',
          modelId: 'doubao-dino-custom',
          contextWindow: 65536,
          maxTokens: 3072,
          maxHistoryMessages: 12,
          thinkingLevel: 'low',
          temperature: 0.8,
          timeoutMs: 25_000,
        },
      },
    });
    expect(createCharRes.statusCode).toBe(200);

    await srcCtx.app.inject({
      method: 'PUT',
      url: '/api/parent/children/child_dabao',
      headers: { cookie: srcAuth.cookie, 'x-parent-pin-token': srcAuth.pinToken },
      payload: { name: '小宇', dailyLimitMin: 60, bedtimeStart: '21:30' },
    });

    // Export full bundle from source instance
    const exportRes = await srcCtx.app.inject({
      method: 'GET',
      url: '/api/parent/config/export?includeSecrets=true',
      headers: { cookie: srcAuth.cookie, 'x-parent-pin-token': srcAuth.pinToken },
    });
    expect(exportRes.statusCode).toBe(200);
    const bundle = exportRes.json() as BuddyConfigBundle;

    expect(bundle.schemaVersion).toBe(1);
    expect(bundle.modelSettings?.providers[0]?.apiKey).toBe('ark-plain-key-11112222');
    expect(bundle.modelSettings?.voice.apiKey).toBe('speech-plain-key-33334444');
    expect(bundle.characters?.some((c) => c.slug === 'dino-prof')).toBe(true);
    expect(bundle.children?.[0]?.name).toBe('小宇');

    // Spin up a completely fresh target instance with empty keys
    const dstUploads = createTempUploads();
    const dstConfig = makeTestConfig(dstUploads, {
      volcArkApiKey: '',
      volcSpeechApiKey: '',
    });
    const dstCtx = await createApp({ config: dstConfig, forceMockAi: false });
    contexts.push(dstCtx);
    const dstAuth = await authAsParent(dstCtx, dstConfig);

    // Seed an existing memory on target to verify import NEVER deletes/cascades existing memories
    const rel = getOrCreateRelation(dstCtx.dbHandle.db, 'child_dabao', 'char_doraemon');
    dstCtx.dbHandle.db
      .update(childCharacterRelationsTable)
      .set({ hasMet: true, childPreferredName: '宝贝' })
      .where(eq(childCharacterRelationsTable.id, rel.id))
      .run();

    // Import full bundle into target instance
    const importRes = await dstCtx.app.inject({
      method: 'POST',
      url: '/api/parent/config/import',
      headers: { cookie: dstAuth.cookie, 'x-parent-pin-token': dstAuth.pinToken },
      payload: {
        bundle,
        options: {
          importModelSettings: true,
          importCharacters: true,
          importChildren: true,
        },
      },
    });
    expect(importRes.statusCode).toBe(200);
    const result = importRes.json() as ConfigImportResultDTO;
    expect(result.ok).toBe(true);
    expect(result.importedModelSettings).toBe(true);
    expect(result.charactersCreated).toBe(1); // dino-prof
    expect(result.charactersUpdated).toBe(4); // All four built-in characters
    expect(result.childrenUpdated).toBe(1);

    // Verify target model & voice keys hot-reloaded
    const dstStored = getStoredModelSettings(dstCtx.dbHandle.db, dstConfig);
    expect(dstStored.providers[0]?.apiKey).toBe('ark-plain-key-11112222');
    expect(dstStored.voice.apiKey).toBe('speech-plain-key-33334444');
    expect(dstCtx.modelResolver.resolve('companion').mode).toBe('volcengine');
    expect(dstCtx.modelResolver.resolveVoice().asr.mode).toBe('volcengine');

    // Verify dino-prof was created with fallback SVG avatars on target disk + modelOverride preserved
    const charsRes = await dstCtx.app.inject({
      method: 'GET',
      url: '/api/parent/characters',
      headers: { cookie: dstAuth.cookie, 'x-parent-pin-token': dstAuth.pinToken },
    });
    const { characters } = charsRes.json() as { characters: ParentCharacterDTO[] };
    expect(characters.filter((ch) => ch.slug === 'ha-xiao-lang')).toHaveLength(1);
    const dino = characters.find((c) => c.slug === 'dino-prof');
    expect(dino).toBeDefined();
    expect(dino?.modelOverride?.modelId).toBe('doubao-dino-custom');
    expect(fs.existsSync(path.join(dstUploads, 'avatars', 'dino-prof', 'idle.svg'))).toBe(true);

    // Verify child profile updated AND existing Doraemon memory strictly preserved
    const childRow = dstCtx.dbHandle.db
      .select()
      .from(childrenTable)
      .where(eq(childrenTable.id, 'child_dabao'))
      .get();
    expect(childRow?.name).toBe('小宇');
    expect(childRow?.dailyLimitMin).toBe(60);

    const relAfter = getOrCreateRelation(dstCtx.dbHandle.db, 'child_dabao', 'char_doraemon');
    expect(relAfter.hasMet).toBe(true);
    expect(relAfter.childPreferredName).toBe('宝贝');
  });

  it('respects selective module import options', async () => {
    const config = makeTestConfig(createTempUploads(), { volcArkApiKey: 'keep-my-key-9999' });
    const ctx = await createApp({ config, forceMockAi: false });
    contexts.push(ctx);
    const auth = await authAsParent(ctx, config);

    const exportRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/parent/config/export?includeSecrets=true',
      headers: { cookie: auth.cookie, 'x-parent-pin-token': auth.pinToken },
    });
    const bundle = exportRes.json() as BuddyConfigBundle;
    // Mutate bundle model key & child name
    bundle.modelSettings!.providers[0]!.apiKey = 'should-not-overwrite';
    bundle.children![0]!.name = '新昵称';

    // Only import children, skip modelSettings & characters
    const importRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/parent/config/import',
      headers: { cookie: auth.cookie, 'x-parent-pin-token': auth.pinToken },
      payload: {
        bundle,
        options: {
          importModelSettings: false,
          importCharacters: false,
          importChildren: true,
        },
      },
    });
    expect(importRes.statusCode).toBe(200);
    const res = importRes.json() as ConfigImportResultDTO;
    expect(res.importedModelSettings).toBe(false);
    expect(res.charactersUpdated).toBe(0);
    expect(res.childrenUpdated).toBe(1);

    // Model key must remain untouched while child name updated
    const stored = getStoredModelSettings(ctx.dbHandle.db, config);
    expect(stored.providers[0]?.apiKey).toBe('keep-my-key-9999');
    const childRow = ctx.dbHandle.db
      .select()
      .from(childrenTable)
      .where(eq(childrenTable.id, 'child_dabao'))
      .get();
    expect(childRow?.name).toBe('新昵称');
  });
});

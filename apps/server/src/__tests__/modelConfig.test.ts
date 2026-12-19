import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  ModelConnectionTestResultDTO,
  ModelSettingsPublicDTO,
  ParentCharacterDTO,
  VoiceConnectionTestResultDTO,
} from '@buddy/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { buildPiModel } from '../agent/modelFactory.js';
import { createApp, type BuddyAppContext } from '../app.js';
import type { AppConfig } from '../config.js';
import { appConfigTable } from '../db/schema.js';
import { getStoredModelSettings, invalidateModelSettingsCache, MODEL_CONFIG_DB_KEY } from '../services/modelConfigService.js';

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
    volcArkApiKey: 'ark-secret-1234567890',
    volcArkBaseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    volcArkModelId: 'doubao-seed-1-6-250615',
    volcSpeechApiKey: 'speech-secret-9876543210',
    volcAsrResourceId: 'volc.seedasr.sauc.duration',
    volcTtsBaseUrl: 'https://voice.cn-beijing.volces.com/api/v3',
    volcTtsModelId: 'doubao-seed-tts-3.0',
    ...overrides,
  };
}

describe('Model & Voice Configuration Center', () => {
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
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'buddy-modelcfg-'));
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

  it('seeds defaults from .env, masks API keys, and enforces parent PIN protection', async () => {
    const config = makeTestConfig(createTempUploads());
    const ctx = await createApp({ config, forceMockAi: false });
    contexts.push(ctx);

    // Without PIN token -> 401
    const unauthRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/parent/model-settings',
    });
    expect(unauthRes.statusCode).toBe(401);

    const { cookie, pinToken } = await authAsParent(ctx, config);
    const res = await ctx.app.inject({
      method: 'GET',
      url: '/api/parent/model-settings',
      headers: { cookie, 'x-parent-pin-token': pinToken },
    });
    expect(res.statusCode).toBe(200);
    const dto = res.json() as ModelSettingsPublicDTO;

    expect(dto.providers).toHaveLength(1);
    expect(dto.providers[0]!.hasApiKey).toBe(true);
    expect(dto.providers[0]!.apiKeyMasked).toBe('ark-****7890');
    expect(JSON.stringify(dto)).not.toContain('ark-secret-1234567890');
    expect(dto.voice.hasApiKey).toBe(true);
    expect(dto.voice.apiKeyMasked).toBe('spee****3210');
    expect(JSON.stringify(dto)).not.toContain('speech-secret-9876543210');

    expect(dto.slots.companion.modelId).toBe('doubao-seed-1-6-250615');
    expect(dto.effectiveModes.slots.companion).toBe('live');
    expect(dto.effectiveModes.asrMode).toBe('volcengine');
    expect(dto.effectiveModes.ttsMode).toBe('volcengine');
  });

  it('upgrades only the old built-in ASR address when loading saved settings', async () => {
    const config = makeTestConfig(createTempUploads());
    const ctx = await createApp({ config, forceMockAi: true });
    contexts.push(ctx);
    const db = ctx.dbHandle.db;
    const old = 'wss://openspeech.bytedance.com/api/v3/sauc/bigmodel';
    const custom = 'wss://example.test/api/v3/sauc/bigmodel';
    for (const asrEndpoint of [old, custom]) {
      const value = JSON.stringify({ voice: { asrEndpoint, apiKey: 'saved' } });
      db.insert(appConfigTable).values({ key: MODEL_CONFIG_DB_KEY, value, updatedAt: new Date().toISOString() })
        .onConflictDoUpdate({ target: appConfigTable.key, set: { value } }).run();
      invalidateModelSettingsCache(db);
      expect(getStoredModelSettings(db, config).voice).toMatchObject({
        asrEndpoint: asrEndpoint === old ? old + '_async' : custom,
        apiKey: 'saved',
      });
    }
  });

  it('hot-reloads multi-provider slot configs, preserves secrets, and resolves inheritance chain', async () => {
    const config = makeTestConfig(createTempUploads());
    const ctx = await createApp({ config, forceMockAi: false });
    contexts.push(ctx);
    const { cookie, pinToken } = await authAsParent(ctx, config);

    const initialRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/parent/model-settings',
      headers: { cookie, 'x-parent-pin-token': pinToken },
    });
    const initial = initialRes.json() as ModelSettingsPublicDTO;

    // Add DeepSeek & Anthropic providers and assign distinct models + context + thinking levels
    const putRes = await ctx.app.inject({
      method: 'PUT',
      url: '/api/parent/model-settings',
      headers: { cookie, 'x-parent-pin-token': pinToken },
      payload: {
        providers: [
          {
            id: 'volcengine-ark',
            name: '火山方舟',
            api: 'openai-completions',
            baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
            // Omit apiKey -> must preserve existing secret
            thinkingFormat: 'volcengine',
            headers: {},
            enabled: true,
          },
          {
            id: 'deepseek-main',
            name: 'DeepSeek',
            api: 'openai-completions',
            baseUrl: 'https://api.deepseek.com/v1',
            apiKey: 'sk-deepseek-abcdefgh',
            thinkingFormat: 'deepseek',
            headers: { 'X-Custom': 'buddy' },
            enabled: true,
          },
          {
            id: 'claude-main',
            name: 'Anthropic Claude',
            api: 'anthropic-messages',
            baseUrl: 'https://api.anthropic.com',
            apiKey: 'sk-ant-1234567890',
            thinkingFormat: 'auto',
            headers: {},
            enabled: true,
          },
        ],
        slots: {
          companion: {
            ...initial.slots.companion,
            enabled: true,
            providerId: 'volcengine-ark',
            modelId: 'doubao-seed-fast',
            contextWindow: 65536,
            maxTokens: 2048,
            maxHistoryMessages: 14,
            thinkingLevel: 'off',
            temperature: 0.7,
            timeoutMs: 25_000,
          },
          manager: {
            enabled: true,
            providerId: 'claude-main',
            modelId: 'claude-sonnet-4-5',
            contextWindow: 200000,
            maxTokens: 8192,
            maxHistoryMessages: 24,
            thinkingLevel: 'medium',
            temperature: null,
            timeoutMs: 60_000,
          },
          post_session: {
            ...initial.slots.post_session,
            enabled: false, // Disabled -> must inherit companion!
          },
          visual_canvas: {
            enabled: true,
            providerId: 'deepseek-main',
            modelId: 'deepseek-reasoner',
            contextWindow: 128000,
            maxTokens: 8192,
            thinkingLevel: 'high',
            temperature: 0.4,
            timeoutMs: 90_000,
          },
          character_generator: {
            enabled: true,
            providerId: 'claude-main',
            modelId: 'claude-opus-4-1',
            contextWindow: 200000,
            maxTokens: 6144,
            thinkingLevel: 'high',
            temperature: 0.8,
            timeoutMs: 90_000,
          },
        },
        voice: {
          enabled: false, // Disable voice -> should hot-reload to mock mode
          provider: 'volcengine',
          asrEndpoint: 'wss://openspeech.bytedance.com/api/v3/sauc/bigmodel',
          asrResourceId: 'volc.seedasr.sauc.duration',
          ttsBaseUrl: 'https://voice.cn-beijing.volces.com/api/v3',
          ttsModelId: 'doubao-seed-tts-3.0',
          defaultSpeedRatio: 1.1,
          defaultVolumeRatio: 0.9,
        },
      },
    });

    expect(putRes.statusCode).toBe(200);
    const updated = putRes.json() as ModelSettingsPublicDTO;
    expect(updated.effectiveModes.asrMode).toBe('mock');
    expect(updated.effectiveModes.ttsMode).toBe('mock');

    expect(updated.providers.find((p) => 'X-Custom' in p.headers)?.headers['X-Custom']).toBe('********');
    // Verify stored secret preservation
    const stored = getStoredModelSettings(ctx.dbHandle.db, config);
    expect(stored.providers.find((p) => p.id === 'volcengine-ark')?.apiKey).toBe(
      'ark-secret-1234567890',
    );
    expect(stored.voice.apiKey).toBe('speech-secret-9876543210');
    expect(stored.voice.asrEndpoint).toBe('wss://openspeech.bytedance.com/api/v3/sauc/bigmodel_async');

    // Verify hot-reloaded runtime resolution for every slot
    const compRt = ctx.modelResolver.resolve('companion');
    expect(compRt.model.id).toBe('doubao-seed-fast');
    expect(compRt.model.contextWindow).toBe(65536);
    expect(compRt.model.maxTokens).toBe(2048);
    expect(compRt.maxHistoryMessages).toBe(14);
    expect(compRt.thinkingLevel).toBe('off');

    const mgrRt = ctx.modelResolver.resolve('manager');
    expect(mgrRt.model.api).toBe('anthropic-messages');
    expect(mgrRt.model.id).toBe('claude-sonnet-4-5');
    expect(mgrRt.model.reasoning).toBe(true);
    expect(mgrRt.thinkingLevel).toBe('medium');
    expect(mgrRt.maxHistoryMessages).toBe(24);

    // post_session is disabled -> inherits companion
    const postRt = ctx.modelResolver.resolve('post_session');
    expect(postRt.model.id).toBe('doubao-seed-fast');
    expect(postRt.thinkingLevel).toBe('off');

    const canvasRt = ctx.modelResolver.resolve('visual_canvas');
    expect(canvasRt.model.id).toBe('deepseek-reasoner');
    expect(canvasRt.thinkingLevel).toBe('high');

    const charGenRt = ctx.modelResolver.resolve('character_generator');
    expect(charGenRt.model.id).toBe('claude-opus-4-1');
    expect(charGenRt.thinkingLevel).toBe('high');

    // Voice runtime hot-reloaded to mock & retains custom speed/volume
    const voiceRt = ctx.modelResolver.resolveVoice();
    expect(voiceRt.asr.mode).toBe('mock');
    expect(voiceRt.tts.mode).toBe('mock');
    expect(voiceRt.config.defaultSpeedRatio).toBe(1.1);
    expect(voiceRt.config.defaultVolumeRatio).toBe(0.9);
  });

  it('supports per-character model override and connectivity test endpoints', async () => {
    const config = makeTestConfig(createTempUploads(), {
      volcArkApiKey: '',
      volcSpeechApiKey: '',
    });
    const ctx = await createApp({ config, forceMockAi: true });
    contexts.push(ctx);
    const { cookie, pinToken } = await authAsParent(ctx, config);

    // Patch character with custom modelOverride
    const patchRes = await ctx.app.inject({
      method: 'PATCH',
      url: '/api/parent/characters/char_doraemon',
      headers: { cookie, 'x-parent-pin-token': pinToken },
      payload: {
        modelOverride: {
          enabled: true,
          providerId: 'volcengine-ark',
          modelId: 'doubao-custom-doraemon',
          contextWindow: 32768,
          maxTokens: 2048,
          maxHistoryMessages: 8,
          thinkingLevel: 'low',
          temperature: 0.9,
          timeoutMs: 20_000,
        },
      },
    });
    expect(patchRes.statusCode).toBe(200);
    const { character } = patchRes.json() as { character: ParentCharacterDTO };
    expect(character.modelOverride?.enabled).toBe(true);
    expect(character.modelOverride?.modelId).toBe('doubao-custom-doraemon');

    const resolvedOverride = ctx.modelResolver.resolve('companion', character.modelOverride);
    expect(resolvedOverride.model.id).toBe('doubao-custom-doraemon');
    expect(resolvedOverride.model.contextWindow).toBe(32768);
    expect(resolvedOverride.maxHistoryMessages).toBe(8);
    expect(resolvedOverride.thinkingLevel).toBe('low');

    // Test connection endpoints (mock mode)
    const llmTestRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/parent/model-settings/test',
      headers: { cookie, 'x-parent-pin-token': pinToken },
      payload: { slotId: 'manager' },
    });
    expect(llmTestRes.statusCode).toBe(200);
    const llmTest = llmTestRes.json() as ModelConnectionTestResultDTO;
    expect(llmTest.ok).toBe(true);
    expect(llmTest.resolvedMode).toBe('mock');

    const voiceTestRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/parent/model-settings/test-voice',
      headers: { cookie, 'x-parent-pin-token': pinToken },
      payload: {},
    });
    expect(voiceTestRes.statusCode).toBe(200);
    const voiceTest = voiceTestRes.json() as VoiceConnectionTestResultDTO;
    expect(voiceTest.ok).toBe(true);
    expect(voiceTest.asrOk).toBe(true);
    expect(voiceTest.ttsOk).toBe(true);
  });

  it('keeps model.reasoning enabled when thinkingLevel is off for explicit disable-thinking formats', () => {
    const baseSlot = {
      enabled: true,
      providerId: 'p1',
      modelId: 'test-model',
      contextWindow: 128000,
      maxTokens: 4096,
      thinkingLevel: 'off' as const,
      temperature: null,
      timeoutMs: 30_000,
    };

    for (const thinkingFormat of ['deepseek', 'qwen', 'openrouter'] as const) {
      const model = buildPiModel(
        {
          id: 'p1',
          name: 'Test',
          api: 'openai-completions',
          baseUrl: 'https://example.com/v1',
          apiKey: 'sk-test',
          thinkingFormat,
          headers: {},
          enabled: true,
        },
        baseSlot,
      );
      expect(model.reasoning).toBe(true);
      expect((model as { compat?: { thinkingFormat?: string } }).compat?.thinkingFormat).toBe(
        thinkingFormat,
      );
    }

    const plainOpenAi = buildPiModel(
      {
        id: 'p2',
        name: 'Plain OpenAI',
        api: 'openai-completions',
        baseUrl: 'https://api.openai.com/v1',
        apiKey: 'sk-test',
        thinkingFormat: 'openai',
        headers: {},
        enabled: true,
      },
      baseSlot,
    );
    expect(plainOpenAi.reasoning).toBe(false);
  });
});

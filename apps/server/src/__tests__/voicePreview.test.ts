import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { CharacterVoicePreviewDTO, ModelSettingsPublicDTO } from '@buddy/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, type BuddyAppContext } from '../app.js';
import type { AppConfig } from '../config.js';
import type { TTSProvider } from '../voice/interfaces.js';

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

describe('Character Voice Preview', () => {
  const contexts: BuddyAppContext[] = [];
  const tempDirs: string[] = [];

  afterEach(async () => {
    vi.restoreAllMocks();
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
    const uploadsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'buddy-voice-preview-test-'));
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

  it('requires parent PIN and validates voiceId', async () => {
    const { ctx, headers } = await bootApp();

    const noPinRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/parent/characters/voice-preview',
      headers: { cookie: headers.cookie },
      payload: { voiceId: 'multi_female_tuanzi_v3_uranus_bigtts' },
    });
    expect(noPinRes.statusCode).toBe(403);

    const badPayloadRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/parent/characters/voice-preview',
      headers,
      payload: { voiceId: '   ' },
    });
    expect(badPayloadRes.statusCode).toBe(400);
  });

  it('returns browser_fallback in mock voice mode with custom or default text', async () => {
    const { ctx, headers } = await bootApp();

    const defaultRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/parent/characters/voice-preview',
      headers,
      payload: { voiceId: 'multi_female_cancan_v3_uranus_bigtts' },
    });
    expect(defaultRes.statusCode).toBe(200);
    const defaultBody = defaultRes.json<CharacterVoicePreviewDTO>();
    expect(defaultBody.mode).toBe('browser_fallback');
    expect(defaultBody.voiceId).toBe('multi_female_cancan_v3_uranus_bigtts');
    expect(defaultBody.text.length).toBeGreaterThan(0);
    expect(defaultBody.audioBase64).toBeNull();
    expect(defaultBody.mimeType).toBeNull();

    const customRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/parent/characters/voice-preview',
      headers,
      payload: {
        voiceId: 'multi_male_dayi_v3_uranus_bigtts',
        text: '你好呀，我是恐龙博士！',
      },
    });
    expect(customRes.statusCode).toBe(200);
    const customBody = customRes.json<CharacterVoicePreviewDTO>();
    expect(customBody.mode).toBe('browser_fallback');
    expect(customBody.text).toBe('你好呀，我是恐龙博士！');
  });

  it('streams and returns base64 audio following configured ttsAudioFormat (mp3/pcm) in live volcengine mode', async () => {
    const { ctx, headers } = await bootApp();

    const chunk1 = Buffer.from([1, 2, 3, 4]);
    const chunk2 = Buffer.from([5, 6, 7, 8]);
    let capturedVoiceId = '';
    let capturedText = '';
    const capturedFormats: Array<'pcm' | 'mp3' | undefined> = [];

    const fakeLiveTts: TTSProvider = {
      mode: 'volcengine',
      openStream(options, onChunk) {
        capturedVoiceId = options.voiceId;
        capturedFormats.push(options.format);
        const mime = options.format === 'mp3' ? 'audio/mpeg' : 'audio/pcm;rate=24000';
        return {
          pushText(text) {
            capturedText += text;
          },
          async finish() {
            await onChunk({ data: chunk1, mimeType: mime });
            await onChunk({ data: chunk2, mimeType: mime });
          },
          abort() {},
        };
      },
    };

    const realResolveVoice = ctx.modelResolver.resolveVoice.bind(ctx.modelResolver);
    vi.spyOn(ctx.modelResolver, 'resolveVoice').mockImplementation(() => ({
      ...realResolveVoice(),
      tts: fakeLiveTts,
    }));

    // Default ttsAudioFormat is mp3
    const mp3Res = await ctx.app.inject({
      method: 'POST',
      url: '/api/parent/characters/voice-preview',
      headers,
      payload: {
        voiceId: 'multi_male_shaonianzixin_v3_uranus_bigtts',
        text: '你好呀，我是神探迈克狐！',
      },
    });
    expect(mp3Res.statusCode).toBe(200);
    const mp3Body = mp3Res.json<CharacterVoicePreviewDTO>();
    expect(mp3Body.mode).toBe('volcengine');
    expect(mp3Body.voiceId).toBe('multi_male_shaonianzixin_v3_uranus_bigtts');
    expect(mp3Body.text).toBe('你好呀，我是神探迈克狐！');
    expect(mp3Body.mimeType).toBe('audio/mpeg');
    expect(mp3Body.audioBase64).toBe(Buffer.concat([chunk1, chunk2]).toString('base64'));
    expect(capturedVoiceId).toBe('multi_male_shaonianzixin_v3_uranus_bigtts');
    expect(capturedText).toBe('你好呀，我是神探迈克狐！');

    // Switch ttsAudioFormat to pcm via parent model settings API
    const getRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/parent/model-settings',
      headers,
    });
    const current = getRes.json<ModelSettingsPublicDTO>();
    expect(current.voice.ttsAudioFormat).toBe('mp3');

    const updateRes = await ctx.app.inject({
      method: 'PUT',
      url: '/api/parent/model-settings',
      headers,
      payload: {
        providers: current.providers.map((p) => ({
          id: p.id,
          name: p.name,
          api: p.api,
          baseUrl: p.baseUrl,
          thinkingFormat: p.thinkingFormat,
          headers: p.headers,
          enabled: p.enabled,
        })),
        slots: current.slots,
        voice: {
          enabled: current.voice.enabled,
          provider: current.voice.provider,
          asrEndpoint: current.voice.asrEndpoint,
          asrResourceId: current.voice.asrResourceId,
          ttsBaseUrl: current.voice.ttsBaseUrl,
          ttsModelId: current.voice.ttsModelId,
          ttsAudioFormat: 'pcm',
          defaultSpeedRatio: current.voice.defaultSpeedRatio,
          defaultVolumeRatio: current.voice.defaultVolumeRatio,
          customVoices: current.voice.customVoices,
        },
      },
    });
    expect(updateRes.statusCode).toBe(200);
    expect(updateRes.json<ModelSettingsPublicDTO>().voice.ttsAudioFormat).toBe('pcm');

    const pcmRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/parent/characters/voice-preview',
      headers,
      payload: {
        voiceId: 'multi_male_shaonianzixin_v3_uranus_bigtts',
        text: '测试 PCM 试听',
      },
    });
    expect(pcmRes.statusCode).toBe(200);
    const pcmBody = pcmRes.json<CharacterVoicePreviewDTO>();
    expect(pcmBody.mimeType).toBe('audio/pcm;rate=24000');
    expect(capturedFormats).toEqual(['mp3', 'pcm']);
  });

  it('persists customVoices in model settings, rejects duplicates, and exports them', async () => {
    const { ctx, headers } = await bootApp();

    const getRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/parent/model-settings',
      headers,
    });
    expect(getRes.statusCode).toBe(200);
    const initial = getRes.json<ModelSettingsPublicDTO>();
    expect(initial.voice.customVoices).toEqual([]);

    const saveRes = await ctx.app.inject({
      method: 'PUT',
      url: '/api/parent/model-settings',
      headers,
      payload: {
        providers: initial.providers.map((p) => ({
          id: p.id,
          name: p.name,
          api: p.api,
          baseUrl: p.baseUrl,
          thinkingFormat: p.thinkingFormat,
          headers: p.headers,
          enabled: p.enabled,
        })),
        slots: initial.slots,
        voice: {
          enabled: initial.voice.enabled,
          provider: initial.voice.provider,
          asrEndpoint: initial.voice.asrEndpoint,
          asrResourceId: initial.voice.asrResourceId,
          ttsBaseUrl: initial.voice.ttsBaseUrl,
          ttsModelId: initial.voice.ttsModelId,
          ttsAudioFormat: 'pcm',
          defaultSpeedRatio: initial.voice.defaultSpeedRatio,
          defaultVolumeRatio: initial.voice.defaultVolumeRatio,
          customVoices: [
            { id: 'S_story_sister_01', label: '温柔故事姐姐', hint: '适合睡前故事' },
            { id: 'ICL_robot_doc_02', label: '硬核机械博士', hint: '' },
          ],
        },
      },
    });
    expect(saveRes.statusCode).toBe(200);
    const saved = saveRes.json<ModelSettingsPublicDTO>();
    expect(saved.voice.customVoices).toEqual([
      { id: 'S_story_sister_01', label: '温柔故事姐姐', hint: '适合睡前故事' },
      { id: 'ICL_robot_doc_02', label: '硬核机械博士', hint: '' },
    ]);

    // Reject duplicate custom voice IDs
    const dupRes = await ctx.app.inject({
      method: 'PUT',
      url: '/api/parent/model-settings',
      headers,
      payload: {
        providers: initial.providers.map((p) => ({
          id: p.id,
          name: p.name,
          api: p.api,
          baseUrl: p.baseUrl,
          thinkingFormat: p.thinkingFormat,
          headers: p.headers,
          enabled: p.enabled,
        })),
        slots: initial.slots,
        voice: {
          enabled: initial.voice.enabled,
          provider: initial.voice.provider,
          asrEndpoint: initial.voice.asrEndpoint,
          asrResourceId: initial.voice.asrResourceId,
          ttsBaseUrl: initial.voice.ttsBaseUrl,
          ttsModelId: initial.voice.ttsModelId,
          ttsAudioFormat: 'pcm',
          defaultSpeedRatio: initial.voice.defaultSpeedRatio,
          defaultVolumeRatio: initial.voice.defaultVolumeRatio,
          customVoices: [
            { id: 'S_dup_01', label: '音色A', hint: '' },
            { id: 'S_dup_01', label: '音色B', hint: '' },
          ],
        },
      },
    });
    expect(dupRes.statusCode).toBe(400);

    // Export config includes customVoices
    const exportRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/parent/config/export?includeSecrets=true',
      headers,
    });
    expect(exportRes.statusCode).toBe(200);
    const bundle = exportRes.json<{
      modelSettings?: { voice?: { customVoices?: unknown[]; ttsAudioFormat?: string } };
    }>();
    expect(bundle.modelSettings?.voice?.ttsAudioFormat).toBe('pcm');
    expect(bundle.modelSettings?.voice?.customVoices).toEqual([
      { id: 'S_story_sister_01', label: '温柔故事姐姐', hint: '适合睡前故事' },
      { id: 'ICL_robot_doc_02', label: '硬核机械博士', hint: '' },
    ]);
  });
});

import { afterEach, describe, expect, it } from 'vitest';
import { WsServerEventSchema, type WsServerEvent } from '@buddy/shared';
import { createApp, type BuddyAppContext } from '../app.js';
import type { AppConfig } from '../config.js';
import { wrapVoiceRuntimeWithDebug } from '../debug/voiceDecorator.js';
import { VoiceSessionController } from '../services/voiceSessionController.js';
import type { ASRProvider, AsrStreamSessionOptions } from '../voice/interfaces.js';
import { MockTtsProvider } from '../voice/mock/mockVoiceProviders.js';

function makeTestConfig(): AppConfig {
  return {
    port: 0,
    host: '127.0.0.1',
    nodeEnv: 'test',
    databasePath: ':memory:',
    uploadsDir: '/tmp/buddy-test-uploads',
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

describe('Real-time streaming ASR partial transcripts', () => {
  const contexts: BuddyAppContext[] = [];

  afterEach(async () => {
    while (contexts.length > 0) {
      const ctx = contexts.pop();
      if (ctx) await ctx.app.close();
    }
  });

  it('validates asr.partial in WsServerEventSchema', () => {
    const parsed = WsServerEventSchema.parse({
      type: 'asr.partial',
      text: '天空为什么',
    });
    expect(parsed).toEqual({ type: 'asr.partial', text: '天空为什么' });
  });

  it('streams asr.partial events during audio chunks and ignores stale partials after barge-in or commit', async () => {
    const ctx = await createApp({ config: makeTestConfig(), forceMockAi: true });
    contexts.push(ctx);

    let capturedOnPartial: ((text: string) => void) | undefined;
    let finalText = '天空为什么是蓝色的';

    const streamingAsr: ASRProvider = {
      mode: 'volcengine',
      openStream(options?: AsrStreamSessionOptions) {
        capturedOnPartial = options?.onPartial;
        return {
          pushPcm16() {},
          async finish() {
            return finalText;
          },
          abort() {},
        };
      },
    };

    const wrappedVoice = wrapVoiceRuntimeWithDebug({
      asr: streamingAsr,
      tts: new MockTtsProvider(),
      config: {
        enabled: true,
        provider: 'volcengine',
        apiKey: 'test-key',
        asrEndpoint: 'wss://example.test/asr',
        asrResourceId: 'volc.seedasr.sauc.duration',
        ttsBaseUrl: 'https://voice.cn-beijing.volces.com/api/v3',
        ttsModelId: 'doubao-seed-tts-3.0',
        ttsAudioFormat: 'mp3',
        defaultSpeedRatio: 1,
        defaultVolumeRatio: 1,
        customVoices: [],
      },
    });

    const events: WsServerEvent[] = [];
    const controller = new VoiceSessionController({
      db: ctx.dbHandle.db,
      runtime: ctx.aiRuntime,
      voiceProviders: { asr: wrappedVoice.asr, tts: wrappedVoice.tts },
      sendEvent: (ev) => events.push(ev),
      logger: { info() {}, warn() {}, error() {} },
    });

    await controller.startSession('child_dabao', 'char_doraemon');

    const dummyChunk = Buffer.from([1, 2, 3, 4]).toString('base64');
    controller.handleAudioChunk(dummyChunk);
    expect(capturedOnPartial).toBeTypeOf('function');

    // Emit live partial results while speaking
    capturedOnPartial?.('  天空  ');
    capturedOnPartial?.('天空为什么');
    capturedOnPartial?.('   '); // blank ignored

    const partials = events.filter((e) => e.type === 'asr.partial');
    expect(partials).toEqual([
      { type: 'asr.partial', text: '天空' },
      { type: 'asr.partial', text: '天空为什么' },
    ]);

    // Barge-in invalidates the current stream so late partials must be dropped
    const staleCallback = capturedOnPartial;
    controller.handleBargeIn();
    staleCallback?.('迟到的残余文本');
    expect(events.filter((e) => e.type === 'asr.partial')).toHaveLength(2);

    // Next utterance streams partial then commits final
    finalText = '恐龙为什么会灭绝';
    controller.handleAudioChunk(dummyChunk);
    capturedOnPartial?.('恐龙为什么');
    const secondCallback = capturedOnPartial;
    await controller.handleAudioCommit();

    // Late callback after commit must also be ignored
    secondCallback?.('提交后的迟到文本');

    expect(events.filter((e) => e.type === 'asr.partial')).toEqual([
      { type: 'asr.partial', text: '天空' },
      { type: 'asr.partial', text: '天空为什么' },
      { type: 'asr.partial', text: '恐龙为什么' },
    ]);
    expect(events.filter((e) => e.type === 'asr.final')).toEqual([
      { type: 'asr.final', text: '恐龙为什么会灭绝' },
    ]);

    await controller.finalize();
  });
});

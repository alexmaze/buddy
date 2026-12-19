import { afterEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { WebSocketServer } from 'ws';
import type { WsServerEvent } from '@buddy/shared';
import { createApp, type BuddyAppContext } from '../app.js';
import type { AppConfig } from '../config.js';
import { childrenTable } from '../db/schema.js';
import { getStoredModelSettings, saveModelSettings } from '../services/modelConfigService.js';
import { VoiceSessionController } from '../services/voiceSessionController.js';
import type { TTSProvider } from '../voice/interfaces.js';
import { MockAsrProvider } from '../voice/mock/mockVoiceProviders.js';
import { VolcengineBigTtsProvider } from '../voice/tts/volcengineBigTts.js';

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

describe('TTS finish idle timeout & text input turn interruption', () => {
  const contexts: BuddyAppContext[] = [];
  const wssServers: WebSocketServer[] = [];

  afterEach(async () => {
    while (wssServers.length > 0) {
      const wss = wssServers.pop();
      if (wss) {
        await new Promise<void>((resolve) => wss.close(() => resolve()));
      }
    }
    while (contexts.length > 0) {
      const ctx = contexts.pop();
      if (ctx) await ctx.app.close();
    }
  });

  it('completes Volcengine TTS stream via post-audio idle timeout when server never sends final CLOSED', async () => {
    const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' });
    wssServers.push(wss);
    await new Promise<void>((resolve) => wss.once('listening', () => resolve()));
    const address = wss.address();
    if (!address || typeof address === 'string') {
      throw new Error('Failed to bind ephemeral WS port');
    }

    wss.on('connection', (socket) => {
      socket.on('message', (raw) => {
        const msg = JSON.parse(raw.toString('utf-8')) as { event?: string };
        if (msg.event === 'init') {
          socket.send(JSON.stringify({ event: 'ready' }));
        } else if (msg.event === 'close') {
          // Simulate Volcengine sending audio chunks after close but never sending final CLOSED
          socket.send(
            JSON.stringify({
              event: 'audio',
              audio: Buffer.from([1, 2, 3, 4]).toString('base64'),
            }),
          );
          setTimeout(() => {
            if (socket.readyState === 1) {
              socket.send(
                JSON.stringify({
                  event: 'audio',
                  audio: Buffer.from([5, 6, 7, 8]).toString('base64'),
                }),
              );
            }
          }, 25);
        }
      });
    });

    const provider = new VolcengineBigTtsProvider({
      apiKey: 'test-key',
      baseUrl: `http://127.0.0.1:${address.port}`,
      modelId: 'doubao-seed-tts-3.0',
      finishTimeoutMs: 5_000,
      finishAudioIdleMs: 100,
    });

    const receivedBytes: number[] = [];
    const stream = provider.openStream({ voiceId: 'test_voice' }, (chunk) => {
      receivedBytes.push(chunk.data.length);
    });

    stream.pushText('你好呀！', true);
    const start = Date.now();
    await stream.finish();
    const elapsed = Date.now() - start;

    expect(receivedBytes).toEqual([4, 4]);
    expect(elapsed).toBeLessThan(1_500);
  });

  it('does not close the TTS stream prematurely when TTS_STREAM_FINAL_REASON_FLUSHED carries is_final=true', async () => {
    const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' });
    wssServers.push(wss);
    await new Promise<void>((resolve) => wss.once('listening', () => resolve()));
    const address = wss.address();
    if (!address || typeof address === 'string') {
      throw new Error('Failed to bind ephemeral WS port');
    }

    wss.on('connection', (socket) => {
      socket.on('message', (raw) => {
        const msg = JSON.parse(raw.toString('utf-8')) as { event?: string };
        if (msg.event === 'init') {
          socket.send(JSON.stringify({ event: 'ready' }));
        } else if (msg.event === 'flush') {
          // Real Seed-TTS 3.0 emits is_final: true on TTS_STREAM_FINAL_REASON_FLUSHED
          socket.send(
            JSON.stringify({
              event: 'audio',
              audio: Buffer.from([1, 2, 3, 4]).toString('base64'),
            }),
          );
          socket.send(
            JSON.stringify({
              event: 'final',
              reason: 'TTS_STREAM_FINAL_REASON_FLUSHED',
              is_final: true,
            }),
          );
        } else if (msg.event === 'close') {
          setTimeout(() => {
            if (socket.readyState !== 1) return;
            socket.send(
              JSON.stringify({
                event: 'audio',
                audio: Buffer.from([5, 6, 7, 8, 9, 10]).toString('base64'),
              }),
            );
            socket.send(
              JSON.stringify({
                event: 'final',
                reason: 'TTS_STREAM_FINAL_REASON_CLOSED',
                is_final: true,
              }),
            );
          }, 30);
        }
      });
    });

    const provider = new VolcengineBigTtsProvider({
      apiKey: 'test-key',
      baseUrl: `http://127.0.0.1:${address.port}`,
      modelId: 'doubao-seed-tts-3.0',
      finishTimeoutMs: 5_000,
      finishAudioIdleMs: 1_000,
    });

    const receivedBytes: number[] = [];
    const stream = provider.openStream({ voiceId: 'test_voice' }, (chunk) => {
      receivedBytes.push(chunk.data.length);
    });

    stream.pushText('好呀，背诗我最拿手啦，', true);
    await new Promise((r) => setTimeout(r, 40));
    stream.pushText('床前明月光，疑是地上霜。', false);
    await stream.finish();

    expect(receivedBytes).toEqual([4, 6]);
  });

  it('streams MP3 chunks with audio/mpeg mimeType when format="mp3" is requested', async () => {
    const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' });
    wssServers.push(wss);
    await new Promise<void>((resolve) => wss.once('listening', () => resolve()));
    const address = wss.address();
    if (!address || typeof address === 'string') {
      throw new Error('Failed to bind ephemeral WS port');
    }

    let requestedFormat: string | undefined;
    wss.on('connection', (socket) => {
      socket.on('message', (raw) => {
        const msg = JSON.parse(raw.toString('utf-8')) as {
          event?: string;
          output_format?: { format?: string };
        };
        if (msg.event === 'init') {
          requestedFormat = msg.output_format?.format;
          socket.send(JSON.stringify({ event: 'ready' }));
        } else if (msg.event === 'close') {
          // Odd-length MP3 buffer verifies MP3 path does not apply 2-byte PCM alignment slicing
          socket.send(
            JSON.stringify({
              event: 'audio',
              audio: Buffer.from([0xff, 0xf3, 0x84, 0xc4, 0x01]).toString('base64'),
            }),
          );
          socket.send(
            JSON.stringify({
              event: 'final',
              reason: 'TTS_STREAM_FINAL_REASON_CLOSED',
              is_final: true,
            }),
          );
        }
      });
    });

    const provider = new VolcengineBigTtsProvider({
      apiKey: 'test-key',
      baseUrl: `http://127.0.0.1:${address.port}`,
      modelId: 'doubao-seed-tts-3.0',
    });

    const chunks: Array<{ len: number; mimeType: string }> = [];
    const stream = provider.openStream({ voiceId: 'test_voice', format: 'mp3' }, (chunk) => {
      chunks.push({ len: chunk.data.length, mimeType: chunk.mimeType });
    });

    stream.pushText('你好呀！', false);
    await stream.finish();

    expect(requestedFormat).toBe('mp3');
    expect(chunks).toEqual([{ len: 5, mimeType: 'audio/mpeg' }]);
  });

  it('recovers a silent second turn once without repeating text or replaying partial audio', async () => {
    const ctx = await createApp({ config: makeTestConfig(), forceMockAi: true });
    contexts.push(ctx);
    ctx.dbHandle.db.update(childrenTable).set({ bedtimeStart: '00:00', bedtimeEnd: '00:00' }).run();
    const server = new WebSocketServer({ port: 0, host: '127.0.0.1' });
    wssServers.push(server);
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('No test listener');

    const requests: string[] = [];
    server.on('connection', (socket) => {
      const attempt = requests.push('') - 1;
      socket.on('message', (raw) => {
        const msg = JSON.parse(raw.toString());
        if (msg.event === 'init') socket.send(JSON.stringify({ event: 'ready' }));
        if (msg.event === 'text') requests[attempt] += msg.content;
        if (msg.event !== 'close' || attempt === 1) return; // no audio, no final
        if (attempt < 4) socket.send(JSON.stringify({ event: 'audio', audio: 'AQIDBA==' }));
        if (attempt === 3) return socket.close(); // disconnected after audio
        socket.send(JSON.stringify({ event: 'final', reason: 'TTS_STREAM_FINAL_REASON_CLOSED' }));
      });
    });
    const tts = new VolcengineBigTtsProvider({
      apiKey: 'test',
      baseUrl: `http://127.0.0.1:${address.port}`,
      modelId: 'test',
      finishTimeoutMs: 250,
    });
    const events: WsServerEvent[] = [];
    const controller = new VoiceSessionController({
      db: ctx.dbHandle.db,
      runtime: ctx.aiRuntime,
      voiceProviders: { asr: new MockAsrProvider(), tts },
      sendEvent: (event) => events.push(event),
      logger: { info() {}, warn() {}, error() {} },
    });
    try {
      await controller.startSession('child_dabao', 'char_doraemon');
      await controller.handleTextInput('你好');
      await controller.handleTextInput('再聊一句');
      const replies = events.filter((event) => event.type === 'assistant.done');
      expect(replies).toHaveLength(2);
      expect(events.filter((event) => event.type === 'assistant.audio.chunk')).toHaveLength(2);
      expect(requests).toHaveLength(3);
      expect(requests[2]).toBe(replies[1]!.fullText);
      await controller.handleTextInput('继续吧');
      expect(requests).toHaveLength(4);
      await controller.handleTextInput('再试试');
      expect(requests).toHaveLength(6);
      expect(events.filter((event) => event.type === 'assistant.done')).toHaveLength(4);
      expect(events.filter((event) => event.type === 'error' && event.code === 'TTS_EMPTY')).toHaveLength(1);
    } finally {
      await controller.finalize();
    }
  });

  it('interruptActiveTurn immediately aborts a stuck TTS finish so the next text turn can run', async () => {
    const ctx = await createApp({ config: makeTestConfig(), forceMockAi: true });
    contexts.push(ctx);

    let firstTurnFinishEntered!: () => void;
    const firstTurnFinishPromise = new Promise<void>((resolve) => {
      firstTurnFinishEntered = resolve;
    });
    let streamCount = 0;

    const stallingFirstTurnTts: TTSProvider = {
      mode: 'volcengine',
      openStream(options) {
        const idx = ++streamCount;
        let resolveFinish!: () => void;
        const done = new Promise<void>((resolve) => {
          resolveFinish = resolve;
        });
        options.signal?.addEventListener('abort', () => resolveFinish(), { once: true });

        return {
          pushText() {},
          async finish() {
            if (idx === 1) {
              firstTurnFinishEntered();
              await done;
            }
          },
          abort() {
            resolveFinish();
          },
        };
      },
    };

    const events: WsServerEvent[] = [];
    const controller = new VoiceSessionController({
      db: ctx.dbHandle.db,
      runtime: ctx.aiRuntime,
      voiceProviders: { asr: new MockAsrProvider(), tts: stallingFirstTurnTts },
      sendEvent: (ev) => events.push(ev),
      logger: { info() {}, warn() {}, error() {} },
    });

    await controller.startSession('child_dabao', 'char_doraemon');

    // Start turn 1 which hangs in ttsStream.finish()
    const turn1 = controller.handleTextInput('你好');
    await firstTurnFinishPromise;

    // Interrupt turn 1 (same fast-path as wsChat.ts on incoming text.input)
    const interruptStart = Date.now();
    controller.interruptActiveTurn();
    await turn1;

    // Immediately run turn 2 and verify it completes cleanly
    await controller.handleTextInput('我是alex');
    const elapsed = Date.now() - interruptStart;

    expect(elapsed).toBeLessThan(2_000);
    const doneEvents = events.filter((e) => e.type === 'assistant.done');
    expect(doneEvents).toHaveLength(1);
    expect(streamCount).toBe(2);
  });

  it('hot-switches TTS format between mp3 and pcm on the next turn and falls back to pcm when client lacks audio_mp3', async () => {
    const config = makeTestConfig();
    const ctx = await createApp({ config, forceMockAi: true });
    contexts.push(ctx);

    // Ensure bedtime guardrail does not lock the session after 2 turns when tests run late at night
    ctx.dbHandle.db
      .update(childrenTable)
      .set({ tempExtensionUntil: new Date(Date.now() + 60 * 60 * 1000).toISOString() })
      .where(eq(childrenTable.id, 'child_dabao'))
      .run();

    const requestedFormats: Array<'mp3' | 'pcm' | undefined> = [];
    const capturingTts: TTSProvider = {
      mode: 'volcengine',
      openStream(options, onChunk) {
        requestedFormats.push(options.format);
        const mimeType = options.format === 'mp3' ? 'audio/mpeg' : 'audio/pcm;rate=24000';
        return {
          pushText() {},
          async finish() {
            await onChunk({ data: Buffer.from([1, 2, 3, 4]), mimeType });
          },
          abort() {},
        };
      },
    };

    const realResolveVoice = ctx.modelResolver.resolveVoice.bind(ctx.modelResolver);
    vi.spyOn(ctx.modelResolver, 'resolveVoice').mockImplementation(() => ({
      ...realResolveVoice(),
      asr: new MockAsrProvider(),
      tts: capturingTts,
    }));

    const events: WsServerEvent[] = [];
    const controller = new VoiceSessionController({
      db: ctx.dbHandle.db,
      modelResolver: ctx.modelResolver,
      runtime: ctx.aiRuntime,
      sendEvent: (ev) => events.push(ev),
      logger: { info() {}, warn() {}, error() {} },
    });

    // Client supports streaming MP3
    controller.setClientHello('web', ['audio_mp3', 'audio_pcm16', 'pinyin_subtitle', 'svg_canvas']);
    await controller.startSession('child_dabao', 'char_doraemon');

    // Turn 1: default config is mp3 -> uses mp3
    await controller.handleTextInput('你好');
    expect(requestedFormats).toEqual(['mp3']);

    // Parent toggles ttsAudioFormat to pcm while session is still open
    const stored = getStoredModelSettings(ctx.dbHandle.db, config);
    saveModelSettings(ctx.dbHandle.db, config, {
      providers: stored.providers,
      slots: stored.slots,
      voice: { ...stored.voice, ttsAudioFormat: 'pcm' },
    });

    // Turn 2: immediately switches to pcm without reconnecting
    await controller.handleTextInput('再聊一句');
    expect(requestedFormats).toEqual(['mp3', 'pcm']);

    // Parent toggles back to mp3, but client does NOT support audio_mp3 -> falls back to pcm
    saveModelSettings(ctx.dbHandle.db, config, {
      providers: stored.providers,
      slots: stored.slots,
      voice: { ...stored.voice, ttsAudioFormat: 'mp3' },
    });
    controller.setClientHello('web', ['audio_pcm16', 'pinyin_subtitle', 'svg_canvas']);

    await controller.handleTextInput('测试降级');
    expect(requestedFormats).toEqual(['mp3', 'pcm', 'pcm']);
  });
});

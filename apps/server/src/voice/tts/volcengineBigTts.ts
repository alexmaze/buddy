import crypto from 'node:crypto';
import WebSocket from 'ws';
import type { VoiceModelStoredConfig } from '@buddy/shared';
import type { AppConfig } from '../../config.js';
import { TtsNoAudioError } from '../interfaces.js';
import type {
  TtsAudioChunk,
  TTSProvider,
  TTSStreamSession,
  TtsStreamSessionOptions,
} from '../interfaces.js';

export interface VolcTtsConfig {
  apiKey: string;
  baseUrl: string;
  modelId: string;
  defaultSpeedRatio?: number;
  defaultVolumeRatio?: number;
  finishTimeoutMs?: number;
  finishAudioIdleMs?: number;
}

const DEFAULT_FINISH_TIMEOUT_MS = 20_000;
const DEFAULT_FINISH_AUDIO_IDLE_MS = 6_000;

function normalizeTtsConfig(input: AppConfig | VoiceModelStoredConfig | VolcTtsConfig): VolcTtsConfig {
  if ('volcSpeechApiKey' in input) {
    return {
      apiKey: input.volcSpeechApiKey,
      baseUrl: input.volcTtsBaseUrl,
      modelId: input.volcTtsModelId,
      defaultSpeedRatio: 1.0,
      defaultVolumeRatio: 1.0,
    };
  }
  if ('ttsBaseUrl' in input) {
    return {
      apiKey: input.apiKey,
      baseUrl: input.ttsBaseUrl,
      modelId: input.ttsModelId,
      defaultSpeedRatio: input.defaultSpeedRatio,
      defaultVolumeRatio: input.defaultVolumeRatio,
    };
  }
  return input;
}

interface Tts3WsMessage {
  event?: string;
  audio?: string | null;
  reason?: string;
  is_final?: boolean;
  error?: { code?: string; message?: string };
}

function toWssBaseUrl(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, '').replace(/^https:\/\//i, 'wss://').replace(/^http:\/\//i, 'ws://');
}

/**
 * Persistent bidirectional WebSocket session for Volcengine Doubao Seed-TTS 3.0.
 * Endpoint: wss://voice.cn-beijing.volces.com/api/v3/text-to-speech/{voice_id}/streaming-input
 *
 * Streams raw 24kHz 16-bit mono PCM chunks immediately as they arrive (zero waiting
 * for sentence `final`), enabling sub-second first-audio playback and sample-accurate
 * gapless Web Audio scheduling on the client.
 */
class VolcengineSeedTts3WsSession implements TTSStreamSession {
  private readonly ws: WebSocket;
  private readonly pendingQueue: Array<Record<string, unknown>> = [];
  private isReady = false;
  private isClosed = false;
  private isAborted = false;
  private hasSentText = false;
  private hasReceivedAudio = false;
  private finishRequested = false;
  private readonly outputFormat: 'pcm' | 'mp3';
  private pcmRemainder: Buffer = Buffer.alloc(0);
  private emitChain = Promise.resolve();
  private resolveDone!: () => void;
  private rejectDone!: (err: Error) => void;
  private readonly donePromise: Promise<void>;
  private readonly abortSignal?: AbortSignal;
  private readonly onAbortHandler?: () => void;
  private readonly firstAudioTimeoutMs?: number;
  private readonly finishTimeoutMs: number;
  private readonly finishAudioIdleMs: number;
  private finishTimer: NodeJS.Timeout | null = null;
  private audioIdleTimer: NodeJS.Timeout | null = null;

  constructor(
    config: VolcTtsConfig,
    options: TtsStreamSessionOptions,
    private readonly onChunk: (chunk: TtsAudioChunk) => void | Promise<void>,
  ) {
    this.firstAudioTimeoutMs = options.firstAudioTimeoutMs;
    this.finishTimeoutMs = config.finishTimeoutMs ?? DEFAULT_FINISH_TIMEOUT_MS;
    this.finishAudioIdleMs = config.finishAudioIdleMs ?? DEFAULT_FINISH_AUDIO_IDLE_MS;
    this.outputFormat = options.format ?? 'pcm';

    this.donePromise = new Promise<void>((resolve, reject) => {
      this.resolveDone = resolve;
      this.rejectDone = reject;
    });
    // Prevent Node UnhandledPromiseRejection if WS errors before finish() is awaited
    this.donePromise.catch(() => {});

    const wssBase = toWssBaseUrl(config.baseUrl);
    const url = `${wssBase}/text-to-speech/${encodeURIComponent(options.voiceId)}/streaming-input`;

    this.ws = new WebSocket(url, {
      headers: {
        'X-Api-Key': config.apiKey,
      },
    });

    if (options.signal) {
      this.abortSignal = options.signal;
      if (options.signal.aborted) {
        this.abort();
      } else {
        this.onAbortHandler = () => this.abort();
        options.signal.addEventListener('abort', this.onAbortHandler, { once: true });
      }
    }

    this.ws.on('open', () => {
      if (this.isAborted || this.isClosed) {
        this.safeCloseWs();
        return;
      }
      this.ws.send(
        JSON.stringify({
          event: 'init',
          session_id: crypto.randomUUID(),
          model_id: config.modelId,
          language_code: 'zh',
          output_format: {
            format: this.outputFormat,
            sample_rate: 24000,
          },
          voice_settings: {
            speed: options.speedRatio ?? config.defaultSpeedRatio ?? 1.0,
            volume: options.volumeRatio ?? config.defaultVolumeRatio ?? 1.0,
            pitch: options.pitch ?? 0,
          },
          text_normalization: true,
          enable_subtitle: false,
        }),
      );
    });

    this.ws.on('message', (raw: Buffer) => {
      if (this.isAborted || this.isClosed) return;
      let parsed: Tts3WsMessage;
      try {
        parsed = JSON.parse(raw.toString('utf-8')) as Tts3WsMessage;
      } catch {
        return;
      }

      if (parsed.event === 'ready') {
        this.isReady = true;
        this.drainPendingQueue();
        return;
      }

      if (parsed.event === 'audio' && parsed.audio) {
        const rawBytes = Buffer.from(parsed.audio, 'base64');
        let emitData: Buffer;
        let mimeType: string;
        if (this.outputFormat === 'mp3') {
          if (rawBytes.length === 0) return;
          emitData = rawBytes;
          mimeType = 'audio/mpeg';
        } else {
          const merged =
            this.pcmRemainder.length > 0 ? Buffer.concat([this.pcmRemainder, rawBytes]) : rawBytes;
          const evenLen = merged.length - (merged.length % 2);
          this.pcmRemainder = merged.length > evenLen ? merged.subarray(evenLen) : Buffer.alloc(0);
          if (evenLen === 0) return;
          emitData = merged.subarray(0, evenLen);
          mimeType = 'audio/pcm;rate=24000';
        }
        this.hasReceivedAudio = true;
        if (this.finishRequested) this.armAudioIdleTimer();
        this.emitChain = this.emitChain
          .then(async () => {
            if (this.isAborted) return;
            await this.onChunk({
              data: emitData,
              mimeType,
            });
          })
          .catch((err) => {
            this.failWithError(err instanceof Error ? err : new Error(String(err)));
          });
        return;
      }

      if (parsed.event === 'final') {
        // Seed-TTS 3.0 includes `is_final: true` on per-flush `TTS_STREAM_FINAL_REASON_FLUSHED`
        // events as well as the terminal `TTS_STREAM_FINAL_REASON_CLOSED` event. Never close the
        // stream on a flush boundary or all subsequent clauses will be cut off mid-sentence.
        if (parsed.reason === 'TTS_STREAM_FINAL_REASON_FLUSHED') {
          if (this.finishRequested && this.hasReceivedAudio) {
            this.armAudioIdleTimer();
          }
          return;
        }
        if (
          parsed.reason === 'TTS_STREAM_FINAL_REASON_CLOSED' ||
          (this.finishRequested && parsed.is_final === true && !parsed.reason)
        ) {
          this.completeNormally();
        } else if (this.finishRequested) {
          console.warn(
            `[VolcengineSeedTts3WsSession] Unexpected final event after close request: reason=${String(parsed.reason)}`,
          );
          if (this.hasReceivedAudio) {
            this.armAudioIdleTimer();
          }
        }
        return;
      }

      if (parsed.event === 'error') {
        const err = new Error(
          `Volcengine Seed-TTS 3.0 WS error ${parsed.error?.code ?? ''}: ${parsed.error?.message ?? ''}`,
        );
        this.failWithError(err);
      }
    });

    this.ws.on('unexpected-response', (_req, res) => {
      let body = '';
      res.on('data', (c: Buffer) => {
        body += c.toString('utf-8');
      });
      res.on('end', () => {
        this.failWithError(
          new Error(`Volcengine Seed-TTS 3.0 WS HTTP ${res.statusCode}: ${body.slice(0, 200)}`),
        );
      });
    });

    this.ws.on('error', (err) => {
      this.failWithError(err instanceof Error ? err : new Error(String(err)));
    });

    this.ws.on('close', () => {
      if (!this.isClosed && !this.isAborted) {
        this.completeNormally();
      }
    });
  }

  pushText(text: string, flush = false): void {
    const cleaned = text.trim();
    if (!cleaned || this.isAborted || this.finishRequested) return;
    this.hasSentText = true;
    if (this.isClosed) return;
    this.sendOrQueue({ event: 'text', content: cleaned });
    if (flush) {
      this.sendOrQueue({ event: 'flush' });
    }
  }

  async finish(): Promise<void> {
    if (this.isAborted) {
      await this.emitChain;
      return;
    }
    if (!this.isClosed && !this.finishRequested) this.requestFinish();
    await this.donePromise;
    await this.emitChain;
    if (!this.isAborted && this.hasSentText && !this.hasReceivedAudio && this.firstAudioTimeoutMs != null) {
      throw new TtsNoAudioError('empty_close');
    }
  }

  private requestFinish(): void {
    this.finishRequested = true;
    if (!this.hasSentText) {
      this.completeNormally();
      return;
    }
    // Start only after all text is available. Model or tool latency must not
    // consume the first-audio budget. The first usable chunk replaces this timer.
    if (this.hasReceivedAudio) {
      this.armAudioIdleTimer();
    } else if (this.firstAudioTimeoutMs != null) {
      this.audioIdleTimer = setTimeout(() => {
        this.failWithError(new TtsNoAudioError(this.isReady ? 'first_audio_timeout' : 'not_ready'));
      }, Math.min(this.firstAudioTimeoutMs, this.finishTimeoutMs));
    }
    this.finishTimer = setTimeout(() => {
      console.warn(
        `[VolcengineSeedTts3WsSession] finish() hard timeout after ${this.finishTimeoutMs}ms (hasReceivedAudio=${this.hasReceivedAudio})`,
      );
      this.completeNormally();
    }, this.finishTimeoutMs);
    this.sendOrQueue({ event: 'close' });
  }

  private armAudioIdleTimer(): void {
    if (this.isClosed || this.isAborted) return;
    if (this.audioIdleTimer) {
      clearTimeout(this.audioIdleTimer);
    }
    this.audioIdleTimer = setTimeout(() => {
      console.warn(
        `[VolcengineSeedTts3WsSession] No TTS audio for ${this.finishAudioIdleMs}ms after close request; completing stream`,
      );
      this.completeNormally();
    }, this.finishAudioIdleMs);
  }

  abort(): void {
    if (this.isAborted) return;
    this.isAborted = true;
    this.isClosed = true;
    this.pendingQueue.length = 0;
    this.cleanupResources();
    this.resolveDone();
  }

  private sendOrQueue(payload: Record<string, unknown>): void {
    if (this.isReady && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    } else {
      this.pendingQueue.push(payload);
    }
  }

  private drainPendingQueue(): void {
    while (this.pendingQueue.length > 0 && this.ws.readyState === WebSocket.OPEN) {
      const next = this.pendingQueue.shift()!;
      this.ws.send(JSON.stringify(next));
    }
  }

  private completeNormally(): void {
    if (this.isClosed) return;
    this.isClosed = true;
    this.cleanupResources();
    this.resolveDone();
  }

  private failWithError(err: Error): void {
    if (this.isClosed || this.isAborted) return;
    this.isClosed = true;
    this.cleanupResources();
    this.rejectDone(err);
  }

  private cleanupResources(): void {
    if (this.finishTimer) {
      clearTimeout(this.finishTimer);
      this.finishTimer = null;
    }
    if (this.audioIdleTimer) {
      clearTimeout(this.audioIdleTimer);
      this.audioIdleTimer = null;
    }
    if (this.abortSignal && this.onAbortHandler) {
      this.abortSignal.removeEventListener('abort', this.onAbortHandler);
    }
    this.safeCloseWs();
  }

  private safeCloseWs(): void {
    try {
      if (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING) {
        this.ws.close();
      }
    } catch {
      // ignore close errors
    }
  }
}

/**
 * Volcengine Doubao Seed-TTS 3.0 Bidirectional WebSocket Provider.
 */
export class VolcengineBigTtsProvider implements TTSProvider {
  readonly mode = 'volcengine' as const;
  private readonly ttsConfig: VolcTtsConfig;

  constructor(config: AppConfig | VoiceModelStoredConfig | VolcTtsConfig) {
    this.ttsConfig = normalizeTtsConfig(config);
  }

  openStream(
    options: TtsStreamSessionOptions,
    onChunk: (chunk: TtsAudioChunk) => void | Promise<void>,
  ): TTSStreamSession {
    return new VolcengineSeedTts3WsSession(this.ttsConfig, options, onChunk);
  }
}

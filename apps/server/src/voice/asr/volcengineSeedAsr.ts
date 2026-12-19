import crypto from 'node:crypto';
import zlib from 'node:zlib';
import WebSocket from 'ws';
import { DEFAULT_ASR_ENDPOINT, type VoiceModelStoredConfig } from '@buddy/shared';
import type { AppConfig } from '../../config.js';
import type { ASRProvider, ASRStreamSession, AsrStreamSessionOptions } from '../interfaces.js';

export interface VolcAsrConfig {
  apiKey: string;
  endpoint: string;
  resourceId: string;
}

function normalizeAsrConfig(input: AppConfig | VoiceModelStoredConfig | VolcAsrConfig): VolcAsrConfig {
  if ('volcSpeechApiKey' in input) {
    return {
      apiKey: input.volcSpeechApiKey,
      endpoint: DEFAULT_ASR_ENDPOINT,
      resourceId: input.volcAsrResourceId,
    };
  }
  if ('asrEndpoint' in input) {
    return {
      apiKey: input.apiKey,
      endpoint: input.asrEndpoint,
      resourceId: input.asrResourceId,
    };
  }
  return input;
}

const PROTOCOL_VERSION = 0b0001;
const HEADER_SIZE = 0b0001; // 4 bytes
const MSG_FULL_CLIENT_REQUEST = 0b0001;
const MSG_AUDIO_ONLY_REQUEST = 0b0010;
const MSG_FULL_SERVER_RESPONSE = 0b1001;
const MSG_ERROR_RESPONSE = 0b1111;
const SERIALIZATION_JSON = 0b0001;
const SERIALIZATION_NONE = 0b0000;
const COMPRESSION_GZIP = 0b0001;

function buildFrame(
  messageType: number,
  flags: number,
  serialization: number,
  compression: number,
  payload: Buffer,
): Buffer {
  const header = Buffer.alloc(4);
  header[0] = (PROTOCOL_VERSION << 4) | HEADER_SIZE;
  header[1] = (messageType << 4) | flags;
  header[2] = (serialization << 4) | compression;
  header[3] = 0x00;

  const body = compression === COMPRESSION_GZIP ? zlib.gzipSync(payload) : payload;
  const size = Buffer.alloc(4);
  size.writeUInt32BE(body.length, 0);
  return Buffer.concat([header, size, body]);
}

function buildInitPayload(endpoint: string, options?: AsrStreamSessionOptions): Buffer {
  const twoPass = endpoint === DEFAULT_ASR_ENDPOINT;
  const { hotwords, context } = options ?? {};
  const corpus = twoPass && (hotwords?.length || context?.length)
    ? {
        context: JSON.stringify({
          hotwords: hotwords?.length ? hotwords.map((word) => ({ word })) : undefined,
          context_type: context?.length ? 'dialog_ctx' : undefined,
          context_data: context?.length ? context.map((text) => ({ text })) : undefined,
        }),
      }
    : undefined;
  return Buffer.from(
    JSON.stringify({
      user: { uid: 'buddy-child' },
      audio: {
        format: 'pcm',
        rate: 16000,
        bits: 16,
        channel: 1,
      },
      request: {
        model_name: 'bigmodel',
        enable_itn: true,
        enable_punc: true,
        enable_nonstream: twoPass || undefined,
        corpus,
      },
    }),
    'utf-8',
  );
}

/**
 * Real-time streaming Seed-ASR 2.0 WebSocket session.
 * Streams 16kHz 16-bit mono PCM chunks while the child is still speaking.
 * The optimized endpoint revises partial text in a second pass before the terminal frame.
 */
class VolcengineSeedAsrStreamSession implements ASRStreamSession {
  private readonly ws: WebSocket;
  private readonly onPartial?: (text: string) => void;
  private readonly pendingAudio: Buffer[] = [];
  private isOpen = false;
  private finishRequested = false;
  private settled = false;
  private latestText = '';
  private resolveResult!: (text: string) => void;
  private rejectResult!: (err: Error) => void;
  private readonly resultPromise: Promise<string>;
  private finishTimer: NodeJS.Timeout | null = null;

  constructor(config: VolcAsrConfig, options?: AsrStreamSessionOptions) {
    this.onPartial = options?.onPartial;
    this.resultPromise = new Promise<string>((resolve, reject) => {
      this.resolveResult = resolve;
      this.rejectResult = reject;
    });
    // Prevent Node UnhandledPromiseRejection if WS errors before finish() is awaited
    this.resultPromise.catch(() => {});

    const connectId = crypto.randomUUID();
    this.ws = new WebSocket(config.endpoint, {
      maxPayload: 1024 * 1024,
      handshakeTimeout: 10_000,
      headers: {
        'x-api-key': config.apiKey,
        'X-Api-Resource-Id': config.resourceId,
        'X-Api-Connect-Id': connectId,
      },
    });

    this.ws.on('open', () => {
      if (this.settled) {
        this.safeClose();
        return;
      }
      this.isOpen = true;
      this.ws.send(
        buildFrame(
          MSG_FULL_CLIENT_REQUEST,
          0b0000,
          SERIALIZATION_JSON,
          COMPRESSION_GZIP,
          buildInitPayload(config.endpoint, options),
        ),
      );
      this.drainPending();
    });

    this.ws.on('message', (data: Buffer) => {
      if (this.settled || !Buffer.isBuffer(data) || data.length < 8) return;
      const msgType = (data[1]! >> 4) & 0x0f;
      const flags = data[1]! & 0x0f;
      const compression = data[2]! & 0x0f;

      if (msgType === MSG_ERROR_RESPONSE) {
        const errCode = data.readUInt32BE(4);
        this.settle(new Error(`Volcengine Seed-ASR error code ${errCode}`));
        return;
      }

      if (msgType === MSG_FULL_SERVER_RESPONSE) {
        let offset = 4;
        if (flags & 0b0001) {
          offset += 4;
        }
        if (data.length < offset + 4) return;
        const payloadSize = data.readUInt32BE(offset);
        offset += 4;
        const rawPayload = data.subarray(offset, offset + payloadSize);
        if (rawPayload.length !== payloadSize) return this.settle(new Error('Incomplete ASR frame'));
        try {
          const jsonBuf = compression === COMPRESSION_GZIP
            ? zlib.gunzipSync(rawPayload, { maxOutputLength: 1024 * 1024 }) : rawPayload;
          const parsed = JSON.parse(jsonBuf.toString('utf-8')) as {
            result?: { text?: string };
          };
          const nextText = parsed.result?.text?.trim();
          // A second pass can explicitly retract a noisy partial. A frame
          // without a text field, in contrast, carries no transcript update.
          if (nextText === '' && (flags & 0b0010) && config.endpoint === DEFAULT_ASR_ENDPOINT) {
            this.latestText = '';
          } else if (nextText && nextText !== this.latestText) {
            this.latestText = nextText;
            if (!this.finishRequested && !this.settled) {
              this.onPartial?.(nextText);
            }
          }
        } catch {
          return this.settle(new Error('Invalid ASR response'));
        }
        if (flags & 0b0010) {
          this.settle();
        }
      }
    });

    this.ws.on('error', (err) => {
      this.settle(err instanceof Error ? err : new Error(String(err)));
    });

    this.ws.on('close', () => {
      this.settle();
    });
  }

  pushPcm16(pcmChunk: Buffer): void {
    if (this.settled || this.finishRequested || pcmChunk.length === 0) return;
    if (this.isOpen && this.ws.readyState === WebSocket.OPEN) {
      this.sendAudioFrame(pcmChunk, false);
    } else if (this.pendingAudio.length < 200) {
      this.pendingAudio.push(pcmChunk);
    }
  }

  async finish(): Promise<string> {
    if (this.settled || this.finishRequested) return this.resultPromise;
    this.finishRequested = true;
    // Safety timeout so we never hang if remote server delays final flag
    this.finishTimer = setTimeout(() => {
      this.settle();
    }, 5000);

    if (this.isOpen && this.ws.readyState === WebSocket.OPEN) {
      this.drainPending();
    }
    return this.resultPromise;
  }

  abort(): void {
    this.pendingAudio.length = 0;
    this.settle();
  }

  private drainPending(): void {
    while (this.pendingAudio.length > 0 && this.ws.readyState === WebSocket.OPEN) {
      const chunk = this.pendingAudio.shift()!;
      this.sendAudioFrame(chunk, false);
    }
    if (this.finishRequested && this.ws.readyState === WebSocket.OPEN) {
      this.sendAudioFrame(Buffer.alloc(0), true);
    }
  }

  private sendAudioFrame(pcm: Buffer, isLast: boolean): void {
    this.ws.send(
      buildFrame(
        MSG_AUDIO_ONLY_REQUEST,
        isLast ? 0b0010 : 0b0000,
        SERIALIZATION_NONE,
        COMPRESSION_GZIP,
        pcm,
      ),
    );
  }

  private settle(err?: Error): void {
    if (this.settled) return;
    this.settled = true;
    if (this.finishTimer) {
      clearTimeout(this.finishTimer);
      this.finishTimer = null;
    }
    this.safeClose();
    if (err) {
      this.rejectResult(err);
    } else {
      this.resolveResult(this.latestText.trim());
    }
  }

  private safeClose(): void {
    try {
      if (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING) {
        this.ws.close();
      }
    } catch {
      // ignore
    }
  }
}

/**
 * Volcengine Doubao Seed-ASR 2.0 WebSocket Streaming Adapter.
 */
export class VolcengineSeedAsrProvider implements ASRProvider {
  readonly mode = 'volcengine' as const;
  private readonly asrConfig: VolcAsrConfig;

  constructor(config: AppConfig | VoiceModelStoredConfig | VolcAsrConfig) {
    this.asrConfig = normalizeAsrConfig(config);
  }

  openStream(options?: AsrStreamSessionOptions): ASRStreamSession {
    return new VolcengineSeedAsrStreamSession(this.asrConfig, options);
  }
}

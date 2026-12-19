export interface TtsStreamSessionOptions {
  voiceId: string;
  /** Deadline after finish() for a turn that has not emitted any audio. */
  firstAudioTimeoutMs?: number;
  format?: 'pcm' | 'mp3';
  speedRatio?: number;
  volumeRatio?: number;
  pitch?: number;
  signal?: AbortSignal;
}

export interface TtsAudioChunk {
  data: Buffer;
  mimeType: string;
  sentenceText?: string;
}

/** Safe to replay the reply only if no playable audio was delivered. */
export class TtsNoAudioError extends Error {
  constructor(readonly reason: 'not_ready' | 'first_audio_timeout' | 'empty_close') {
    super(`TTS returned no audio (${reason})`);
    this.name = 'TtsNoAudioError';
  }
}

export interface TTSStreamSession {
  pushText(text: string, flush?: boolean): void;
  finish(): Promise<void>;
  abort(): void;
}

export interface TTSProvider {
  readonly mode: 'volcengine' | 'mock';
  openStream(
    options: TtsStreamSessionOptions,
    onChunk: (chunk: TtsAudioChunk) => void | Promise<void>,
  ): TTSStreamSession;
}

export interface AsrStreamSessionOptions {
  hotwords?: string[];
  /** Most recent spoken line first. */
  context?: string[];
  onPartial?: (text: string) => void;
}

export interface ASRStreamSession {
  pushPcm16(pcmChunk: Buffer): void;
  finish(): Promise<string>;
  abort(): void;
}

export interface ASRProvider {
  readonly mode: 'volcengine' | 'mock';
  openStream(options?: AsrStreamSessionOptions): ASRStreamSession;
}

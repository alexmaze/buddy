export interface TtsStreamSessionOptions {
  voiceId: string;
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

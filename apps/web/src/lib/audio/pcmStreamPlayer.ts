function base64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64);
  const byteLen = binary.length;
  const bytes = new Uint8Array(new ArrayBuffer(byteLen));
  for (let i = 0; i < byteLen; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function base64ToPcmFloat32(base64: string): Float32Array<ArrayBuffer> {
  const bytes = base64ToUint8Array(base64);
  const sampleCount = Math.floor(bytes.byteLength / 2);
  const view = new DataView(bytes.buffer, bytes.byteOffset, sampleCount * 2);
  const float32 = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    float32[i] = view.getInt16(i * 2, true) / 32768;
  }
  return float32;
}

function parsePcmSampleRate(mimeType: string): number {
  const match = mimeType.match(/rate=(\d+)/);
  return match ? Number(match[1]) : 24000;
}

type MediaSourceCtor = typeof MediaSource;

function getStreamingMp3MediaSourceCtor(): MediaSourceCtor | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    MediaSource?: MediaSourceCtor;
    ManagedMediaSource?: MediaSourceCtor;
  };
  for (const ctor of [win.MediaSource, win.ManagedMediaSource]) {
    if (ctor && typeof ctor.isTypeSupported === 'function' && ctor.isTypeSupported('audio/mpeg')) {
      return ctor;
    }
  }
  return null;
}

/**
 * Gapless streaming audio player supporting:
 * 1. Compressed MP3 (`audio/mpeg`) via MediaSource / ManagedMediaSource (~6x smaller than
 *    raw 24kHz PCM, eliminating cross-border jitter & playback stuttering).
 * 2. Raw 24kHz 16-bit mono PCM (`audio/pcm`) via Web Audio API as a universal fallback.
 *
 * Tracks a monotonic generation counter so barge-in stops playback instantaneously.
 */
export class PcmStreamPlayer {
  private ctx: AudioContext | null = null;
  private nextTime = 0;
  private pcmTurnStarted = false;
  private generation = 0;
  private readonly activeSources = new Set<AudioBufferSourceNode>();

  // Streaming MP3 (MSE) state
  private audioEl: HTMLAudioElement | null = null;
  private mp3MediaSource: MediaSource | null = null;
  private mp3SourceBuffer: SourceBuffer | null = null;
  private mp3ObjectUrl: string | null = null;
  private mp3Queue: Uint8Array<ArrayBuffer>[] = [];
  private mp3Active = false;
  private mp3StreamEnded = false;
  private mp3PlayStarted = false;

  constructor(private readonly onDrained: () => void) {}

  static supportsStreamingMp3(): boolean {
    return getStreamingMp3MediaSourceCtor() !== null;
  }

  /** Call inside a user gesture handler to unlock AudioContext & HTMLAudioElement on Safari/iPadOS. */
  unlock(): AudioContext {
    if (!this.ctx || this.ctx.state === 'closed') {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      try {
        this.ctx = new Ctx({ sampleRate: 24000 });
      } catch {
        this.ctx = new Ctx();
      }
      this.nextTime = 0;
      this.pcmTurnStarted = false;
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
    if (!this.audioEl && typeof Audio !== 'undefined') {
      const el = new Audio();
      el.preload = 'auto';
      // Required for ManagedMediaSource on iOS 17.1+ Safari
      (el as HTMLAudioElement & { disableRemotePlayback?: boolean }).disableRemotePlayback = true;
      this.audioEl = el;
    }
    return this.ctx;
  }

  /**
   * Plays a single complete base64 audio buffer (e.g. admin voice preview) in either
   * MP3 (`audio/mpeg`) or raw PCM (`audio/pcm`). For complete MP3 blobs, uses a direct
   * Blob URL on the HTMLAudioElement so playback works on every browser including older
   * iOS Safari without requiring MediaSource Extensions.
   */
  playBase64Audio(base64Data: string, mimeType: string): void {
    if (mimeType.startsWith('audio/mpeg')) {
      const bytes = base64ToUint8Array(base64Data);
      if (bytes.byteLength === 0) {
        this.onDrained();
        return;
      }
      this.unlock();
      const audioEl = this.audioEl;
      if (!audioEl) {
        this.onDrained();
        return;
      }
      const gen = this.generation;
      this.cleanupMp3Session();
      this.mp3Active = true;
      this.mp3StreamEnded = true;
      this.mp3PlayStarted = true;

      audioEl.onended = () => {
        if (this.generation !== gen) return;
        this.cleanupMp3Session();
        this.onDrained();
      };
      audioEl.onerror = () => {
        if (this.generation !== gen) return;
        this.cleanupMp3Session();
        this.onDrained();
      };

      const objectUrl = URL.createObjectURL(new Blob([bytes], { type: 'audio/mpeg' }));
      this.mp3ObjectUrl = objectUrl;
      audioEl.src = objectUrl;
      void audioEl.play().catch(() => {
        if (this.generation !== gen) return;
        this.cleanupMp3Session();
        this.onDrained();
      });
      return;
    }

    this.enqueueBase64Pcm(base64Data, mimeType);
    this.markStreamEnd();
  }

  enqueueBase64Mp3(base64Data: string): void {
    const bytes = base64ToUint8Array(base64Data);
    if (bytes.byteLength === 0) return;

    const gen = this.generation;
    if (!this.mp3Active) {
      if (!this.startMp3Session(gen)) {
        return;
      }
    }
    this.mp3Queue.push(bytes);
    this.flushMp3Queue(gen);
  }

  private startMp3Session(gen: number): boolean {
    const MseCtor = getStreamingMp3MediaSourceCtor();
    if (!MseCtor) return false;

    this.unlock();
    const audioEl = this.audioEl;
    if (!audioEl) return false;

    this.cleanupMp3Session();

    const ms = new MseCtor();
    this.mp3MediaSource = ms;
    this.mp3SourceBuffer = null;
    this.mp3Queue = [];
    this.mp3Active = true;
    this.mp3StreamEnded = false;
    this.mp3PlayStarted = false;

    ms.addEventListener(
      'sourceopen',
      () => {
        if (this.generation !== gen || this.mp3MediaSource !== ms) return;
        try {
          const sb = ms.addSourceBuffer('audio/mpeg');
          this.mp3SourceBuffer = sb;
          sb.addEventListener('updateend', () => {
            if (this.generation !== gen || this.mp3SourceBuffer !== sb) return;
            this.flushMp3Queue(gen);
          });
          sb.addEventListener('error', () => {
            if (this.generation !== gen) return;
            this.cleanupMp3Session();
            this.onDrained();
          });
          this.flushMp3Queue(gen);
        } catch {
          this.cleanupMp3Session();
          this.onDrained();
        }
      },
      { once: true },
    );

    audioEl.onended = () => {
      if (this.generation !== gen) return;
      this.cleanupMp3Session();
      this.onDrained();
    };
    audioEl.onerror = () => {
      if (this.generation !== gen) return;
      this.cleanupMp3Session();
      this.onDrained();
    };

    const objectUrl = URL.createObjectURL(ms);
    this.mp3ObjectUrl = objectUrl;
    audioEl.src = objectUrl;
    return true;
  }

  private flushMp3Queue(gen: number): void {
    if (this.generation !== gen || !this.mp3Active) return;
    const sb = this.mp3SourceBuffer;
    const ms = this.mp3MediaSource;
    if (!sb || !ms || sb.updating) return;

    if (this.mp3Queue.length > 0) {
      let chunk: Uint8Array<ArrayBuffer>;
      if (this.mp3Queue.length === 1) {
        chunk = this.mp3Queue.shift()!;
      } else {
        const total = this.mp3Queue.reduce((sum, b) => sum + b.byteLength, 0);
        chunk = new Uint8Array(new ArrayBuffer(total));
        let offset = 0;
        for (const b of this.mp3Queue) {
          chunk.set(b, offset);
          offset += b.byteLength;
        }
        this.mp3Queue = [];
      }
      try {
        sb.appendBuffer(chunk);
        if (!this.mp3PlayStarted && this.audioEl) {
          this.mp3PlayStarted = true;
          void this.audioEl.play().catch((err) => {
            if (this.generation !== gen) return;
            if (err instanceof DOMException && err.name === 'AbortError') return;
            this.cleanupMp3Session();
            this.onDrained();
          });
        }
      } catch {
        this.cleanupMp3Session();
        this.onDrained();
      }
      return;
    }

    if (this.mp3StreamEnded && ms.readyState === 'open') {
      try {
        ms.endOfStream();
      } catch {
        // ignore if already ended
      }
      if (this.audioEl && this.audioEl.ended) {
        this.cleanupMp3Session();
        this.onDrained();
      }
    }
  }

  private cleanupMp3Session(): void {
    this.mp3Active = false;
    this.mp3StreamEnded = false;
    this.mp3PlayStarted = false;
    this.mp3Queue = [];
    this.mp3SourceBuffer = null;
    this.mp3MediaSource = null;

    if (this.audioEl) {
      this.audioEl.onended = null;
      this.audioEl.onerror = null;
      try {
        this.audioEl.pause();
        this.audioEl.removeAttribute('src');
        this.audioEl.load();
      } catch {
        // ignore
      }
    }
    if (this.mp3ObjectUrl) {
      URL.revokeObjectURL(this.mp3ObjectUrl);
      this.mp3ObjectUrl = null;
    }
  }

  /** Signal that the server has finished sending all audio chunks for the current turn. */
  markStreamEnd(): void {
    if (this.mp3Active) {
      this.mp3StreamEnded = true;
      this.flushMp3Queue(this.generation);
    }
    if (this.activeSources.size === 0) {
      this.pcmTurnStarted = false;
      this.nextTime = 0;
    }
  }

  enqueueBase64Pcm(base64Data: string, mimeType: string): void {
    const samples = base64ToPcmFloat32(base64Data);
    if (samples.length === 0) return;

    const gen = this.generation;
    const ctx = this.unlock();
    const sampleRate = parsePcmSampleRate(mimeType);
    const buffer = ctx.createBuffer(1, samples.length, sampleRate);
    buffer.copyToChannel(samples, 0);

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);

    const now = ctx.currentTime;
    // 250ms pre-roll on the very first chunk of a turn absorbs cross-border network jitter;
    // any mid-turn underrun resumes tightly (+30ms) without re-inserting the full pre-roll.
    let startAt: number;
    if (!this.pcmTurnStarted) {
      this.pcmTurnStarted = true;
      startAt = now + 0.25;
    } else if (this.nextTime < now + 0.01) {
      startAt = now + 0.03;
    } else {
      startAt = this.nextTime;
    }
    this.nextTime = startAt + buffer.duration;
    this.activeSources.add(source);

    source.onended = () => {
      this.activeSources.delete(source);
      source.disconnect();
      if (this.generation !== gen) return;
      if (this.activeSources.size === 0) {
        this.nextTime = 0;
        this.onDrained();
      }
    };

    source.start(startAt);
  }

  isPlaying(): boolean {
    return this.mp3Active || this.activeSources.size > 0;
  }

  stop(): void {
    this.generation += 1;
    this.nextTime = 0;
    this.pcmTurnStarted = false;
    this.cleanupMp3Session();
    for (const src of this.activeSources) {
      src.onended = null;
      try {
        src.stop();
        src.disconnect();
      } catch {
        // ignore already stopped sources
      }
    }
    this.activeSources.clear();
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  }

  dispose(): void {
    this.stop();
    this.audioEl = null;
    if (this.ctx) {
      const old = this.ctx;
      this.ctx = null;
      void old.close().catch(() => {});
    }
  }
}

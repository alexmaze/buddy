function base64ToPcmFloat32(base64: string): Float32Array<ArrayBuffer> {
  const binary = atob(base64);
  const byteLen = binary.length;
  const bytes = new Uint8Array(byteLen);
  for (let i = 0; i < byteLen; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const sampleCount = Math.floor(byteLen / 2);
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

/**
 * Gapless Web Audio API streaming player for 24kHz 16-bit mono PCM chunks.
 * Reuses a single unlocked AudioContext across turns to avoid hardware clock jitter,
 * and tracks a monotonic generation counter so barge-in stops audio instantaneously.
 */
export class PcmStreamPlayer {
  private ctx: AudioContext | null = null;
  private nextTime = 0;
  private generation = 0;
  private readonly activeSources = new Set<AudioBufferSourceNode>();

  constructor(private readonly onDrained: () => void) {}

  /** Call inside a user gesture handler to unlock AudioContext on Safari/iPadOS. */
  unlock(): AudioContext {
    if (!this.ctx || this.ctx.state === 'closed') {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      try {
        this.ctx = new Ctx({ sampleRate: 24000 });
      } catch {
        this.ctx = new Ctx();
      }
      this.nextTime = 0;
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
    return this.ctx;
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
    // 180ms pre-roll on the very first chunk of a turn absorbs public network jitter;
    // any mid-turn underrun resumes tightly (+20ms) instead of inserting long pauses.
    let startAt: number;
    if (this.activeSources.size === 0 && this.nextTime === 0) {
      startAt = now + 0.18;
    } else if (this.nextTime < now + 0.01) {
      startAt = now + 0.02;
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
    return this.activeSources.size > 0;
  }

  stop(): void {
    this.generation += 1;
    this.nextTime = 0;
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
    if (this.ctx) {
      const old = this.ctx;
      this.ctx = null;
      void old.close().catch(() => {});
    }
  }
}

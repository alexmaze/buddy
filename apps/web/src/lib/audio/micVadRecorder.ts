const TARGET_SAMPLE_RATE = 16000;
const VAD_SPEECH_RMS_THRESHOLD = 0.018;
const VAD_TRAILING_SILENCE_MS = 750;
const BARGE_IN_RMS_START_THRESHOLD = 0.045;
const BARGE_IN_RMS_KEEP_THRESHOLD = 0.032;
const BARGE_IN_SUSTAIN_MS = 280;
const BARGE_IN_ARM_DELAY_MS = 500;
const PRE_ROLL_MAX_SAMPLES = Math.round(TARGET_SAMPLE_RATE * 0.6); // ~600ms @ 16kHz

function downsampleToPcm16(input: Float32Array, inputSampleRate: number): Int16Array {
  const ratio = inputSampleRate / TARGET_SAMPLE_RATE;
  const newLen = Math.max(1, Math.floor(input.length / ratio));
  const out = new Int16Array(newLen);
  for (let i = 0; i < newLen; i++) {
    const idx = Math.min(input.length - 1, Math.floor(i * ratio));
    const sample = Math.max(-1, Math.min(1, input[idx] ?? 0));
    out[i] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
  }
  return out;
}

function int16ToBase64(pcm: Int16Array): string {
  const bytes = new Uint8Array(pcm.buffer);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

export type RecorderMode = 'idle' | 'listening' | 'barge_in_monitor';

export interface MicStartOptions {
  continuousVad: boolean;
  streamPcm: boolean;
  useBrowserSpeechFallback: boolean;
  onPcmChunk: (base64Pcm16: string) => void;
  onInterimTranscript?: (text: string) => void;
  onVadSpeechEnd: (browserTranscript: string) => void;
  /** Live normalized mic volume (0..1) while in listening mode for visual waveform feedback. */
  onVolumeLevel?: (level: number) => void;
  /** When returning true on VAD speech end, keep mic open in barge_in_monitor mode instead of closing it. */
  keepOpenForBargeIn?: () => boolean;
  /** Called when sustained high-threshold speech is detected in barge_in_monitor mode, right before pre-roll PCM is flushed. */
  onBargeInDetected?: () => void;
}

export interface BargeInMonitorOptions {
  streamPcm: boolean;
  useBrowserSpeechFallback: boolean;
  onPcmChunk: (base64Pcm16: string) => void;
  onInterimTranscript?: (text: string) => void;
  onVadSpeechEnd: (browserTranscript: string) => void;
  onVolumeLevel?: (level: number) => void;
  keepOpenForBargeIn?: () => boolean;
  onBargeInDetected: () => void;
  armDelayMs?: number;
}

/**
 * Captures microphone audio, downsamples to 16kHz Int16 PCM, and runs:
 * - Normal listening mode: RMS VAD (750ms trailing silence) for continuous conversation.
 * - Optional barge-in monitor mode: higher-threshold sustained RMS VAD (~280ms) with a
 *   600ms PCM pre-roll ring buffer so voice interruptions don't clip the first words.
 */
export class MicVadRecorder {
  private mediaStream: MediaStream | null = null;
  private audioCtx: AudioContext | null = null;
  private processor: ScriptProcessorNode | null = null;
  private speechRec: any = null;
  private mode: RecorderMode = 'idle';
  private options: MicStartOptions | null = null;
  private speechDetected = false;
  private silenceStartMs: number | null = null;
  private browserTranscript = '';
  private starting = false;
  private pendingTargetMode: 'listening' | 'barge_in_monitor' | null = null;
  private startGen = 0;

  // Barge-in monitor state
  private bargeInArmedAtMs = 0;
  private bargeInSpeechStartMs: number | null = null;
  private preRollChunks: Int16Array[] = [];
  private preRollSamples = 0;

  /** True when actively capturing user speech (not merely monitoring for barge-in). */
  isActive(): boolean {
    return this.mode === 'listening';
  }

  isMonitoringBargeIn(): boolean {
    return this.mode === 'barge_in_monitor';
  }

  isOpen(): boolean {
    return this.mode !== 'idle';
  }

  getMode(): RecorderMode {
    return this.mode;
  }

  getBrowserTranscript(): string {
    return this.browserTranscript.trim();
  }

  async start(options: MicStartOptions): Promise<void> {
    if (this.mode === 'listening') return;
    if (this.starting && this.pendingTargetMode === 'listening') return;

    // Seamless in-place promotion from barge_in_monitor -> listening (avoids reopening getUserMedia)
    if (this.mode === 'barge_in_monitor' && this.audioCtx && this.processor) {
      this.options = options;
      this.mode = 'listening';
      this.browserTranscript = '';
      this.speechDetected = false;
      this.silenceStartMs = null;
      this.clearPreRoll();
      this.startBrowserSpeechRecognitionIfNeeded();
      return;
    }

    await this.openAudioPipeline('listening', options, 0);
  }

  async startBargeInMonitor(options: BargeInMonitorOptions): Promise<void> {
    if (this.starting && this.pendingTargetMode === 'barge_in_monitor') return;
    const armDelayMs = options.armDelayMs ?? BARGE_IN_ARM_DELAY_MS;
    const mergedOptions: MicStartOptions = {
      continuousVad: true,
      streamPcm: options.streamPcm,
      useBrowserSpeechFallback: options.useBrowserSpeechFallback,
      onPcmChunk: options.onPcmChunk,
      onInterimTranscript: options.onInterimTranscript,
      onVadSpeechEnd: options.onVadSpeechEnd,
      onVolumeLevel: options.onVolumeLevel,
      keepOpenForBargeIn: options.keepOpenForBargeIn,
      onBargeInDetected: options.onBargeInDetected,
    };

    if (this.mode !== 'idle' && this.audioCtx && this.processor) {
      this.options = mergedOptions;
      this.enterBargeInMonitorState(armDelayMs);
      return;
    }

    await this.openAudioPipeline('barge_in_monitor', mergedOptions, armDelayMs);
  }

  private async openAudioPipeline(
    targetMode: 'listening' | 'barge_in_monitor',
    options: MicStartOptions,
    armDelayMs: number,
  ): Promise<void> {
    this.starting = true;
    this.pendingTargetMode = targetMode;
    const gen = ++this.startGen;

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
    } catch (err) {
      if (gen === this.startGen) {
        this.starting = false;
        this.pendingTargetMode = null;
        throw err;
      }
      return;
    }

    // If stop() or a newer start() ran while getUserMedia was pending, release tracks
    // without touching the newer start's `this.starting` state.
    if (gen !== this.startGen) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }

    let ctx: AudioContext;
    let source: MediaStreamAudioSourceNode;
    let processor: ScriptProcessorNode;
    try {
      this.mediaStream = stream;
      ctx = new AudioContext();
      this.audioCtx = ctx;
      source = ctx.createMediaStreamSource(stream);
      processor = ctx.createScriptProcessor(4096, 1, 1);
      this.processor = processor;
      this.options = options;
      this.starting = false;
      this.pendingTargetMode = null;
      if (targetMode === 'barge_in_monitor') {
        this.enterBargeInMonitorState(armDelayMs);
      } else {
        this.mode = 'listening';
        this.browserTranscript = '';
        this.speechDetected = false;
        this.silenceStartMs = null;
        this.clearPreRoll();
        this.startBrowserSpeechRecognitionIfNeeded();
      }
    } catch (err) {
      this.stop();
      throw err;
    }

    processor.onaudioprocess = (ev) => {
      if (this.mode === 'idle' || !this.options) return;
      const opts = this.options;
      const input = ev.inputBuffer.getChannelData(0);

      let sumSq = 0;
      for (let i = 0; i < input.length; i++) {
        const s = input[i]!;
        sumSq += s * s;
      }
      const rms = Math.sqrt(sumSq / input.length);

      if (this.mode === 'barge_in_monitor') {
        if (opts.streamPcm) {
          const pcm16 = downsampleToPcm16(input, ctx.sampleRate);
          this.pushPreRollChunk(pcm16);
        }

        const now = Date.now();
        if (now < this.bargeInArmedAtMs) return;

        if (this.bargeInSpeechStartMs === null) {
          if (rms >= BARGE_IN_RMS_START_THRESHOLD) {
            this.bargeInSpeechStartMs = now;
          }
        } else if (rms < BARGE_IN_RMS_KEEP_THRESHOLD) {
          this.bargeInSpeechStartMs = null;
        } else if (now - this.bargeInSpeechStartMs >= BARGE_IN_SUSTAIN_MS) {
          const buffered = this.preRollChunks.splice(0);
          this.preRollSamples = 0;
          this.bargeInSpeechStartMs = null;
          this.mode = 'listening';
          this.speechDetected = true;
          this.silenceStartMs = null;
          this.browserTranscript = '';
          this.startBrowserSpeechRecognitionIfNeeded();

          opts.onBargeInDetected?.();

          // Only flush pre-roll if onBargeInDetected did not stop the recorder
          if (this.mode === 'listening' && opts.streamPcm) {
            for (const chunk of buffered) {
              opts.onPcmChunk(int16ToBase64(chunk));
            }
          }
        }
        return;
      }

      // Normal listening mode
      if (opts.onVolumeLevel) {
        const normalized = rms < 0.004 ? 0 : Math.min(1, Math.pow(rms / 0.14, 0.72));
        opts.onVolumeLevel(normalized);
      }

      if (opts.streamPcm) {
        const pcm16 = downsampleToPcm16(input, ctx.sampleRate);
        if (opts.continuousVad && !this.speechDetected) {
          this.pushPreRollChunk(pcm16);
          if (rms <= VAD_SPEECH_RMS_THRESHOLD) return;
          for (const chunk of this.preRollChunks) opts.onPcmChunk(int16ToBase64(chunk));
          this.clearPreRoll();
        } else {
          opts.onPcmChunk(int16ToBase64(pcm16));
        }
      }

      if (opts.continuousVad) {
        const now = Date.now();
        if (rms > VAD_SPEECH_RMS_THRESHOLD) {
          this.speechDetected = true;
          this.silenceStartMs = null;
        } else if (this.speechDetected) {
          if (!this.silenceStartMs) {
            this.silenceStartMs = now;
          } else if (now - this.silenceStartMs > VAD_TRAILING_SILENCE_MS) {
            const transcript = this.browserTranscript.trim();
            if (opts.keepOpenForBargeIn?.()) {
              this.enterBargeInMonitorState(BARGE_IN_ARM_DELAY_MS);
            } else {
              this.stop();
            }
            opts.onVadSpeechEnd(transcript);
          }
        }
      }
    };

    // Route through a zero-gain node so ScriptProcessor runs without feeding audio to speakers
    const silentGain = ctx.createGain();
    silentGain.gain.value = 0;
    source.connect(processor);
    processor.connect(silentGain);
    silentGain.connect(ctx.destination);
  }

  private enterBargeInMonitorState(armDelayMs: number): void {
    this.options?.onVolumeLevel?.(0);
    this.stopBrowserSpeechRecognition();
    this.mode = 'barge_in_monitor';
    this.browserTranscript = '';
    this.speechDetected = false;
    this.silenceStartMs = null;
    this.bargeInArmedAtMs = Date.now() + armDelayMs;
    this.bargeInSpeechStartMs = null;
    this.clearPreRoll();
  }

  private pushPreRollChunk(chunk: Int16Array): void {
    this.preRollChunks.push(chunk);
    this.preRollSamples += chunk.length;
    while (
      this.preRollChunks.length > 1 &&
      this.preRollSamples - this.preRollChunks[0]!.length >= PRE_ROLL_MAX_SAMPLES
    ) {
      const dropped = this.preRollChunks.shift()!;
      this.preRollSamples -= dropped.length;
    }
  }

  private clearPreRoll(): void {
    this.preRollChunks = [];
    this.preRollSamples = 0;
  }

  private startBrowserSpeechRecognitionIfNeeded(): void {
    if (!this.options?.useBrowserSpeechFallback || this.speechRec) return;
    const SpeechRecognitionCtor =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRecognitionCtor) return;

    const rec = new SpeechRecognitionCtor();
    rec.lang = 'zh-CN';
    rec.interimResults = true;
    rec.continuous = true;
    rec.onresult = (event: any) => {
      if (this.mode !== 'listening') return;
      let text = '';
      for (let i = 0; i < event.results.length; i++) {
        text += event.results[i][0].transcript;
      }
      this.browserTranscript = text;
      const cleaned = text.trim();
      if (cleaned) {
        this.options?.onInterimTranscript?.(cleaned);
      }
    };
    try {
      rec.start();
      this.speechRec = rec;
    } catch {
      // ignore if browser blocks concurrent recognition
    }
  }

  private stopBrowserSpeechRecognition(): void {
    if (this.speechRec) {
      try {
        this.speechRec.stop();
      } catch {
        // ignore
      }
      this.speechRec = null;
    }
  }

  stop(): void {
    this.options?.onVolumeLevel?.(0);
    this.startGen++;
    this.starting = false;
    this.pendingTargetMode = null;
    this.mode = 'idle';
    this.options = null;
    this.bargeInSpeechStartMs = null;
    this.clearPreRoll();
    this.stopBrowserSpeechRecognition();
    if (this.processor) {
      this.processor.disconnect();
      this.processor = null;
    }
    if (this.audioCtx) {
      void this.audioCtx.close().catch(() => {});
      this.audioCtx = null;
    }
    if (this.mediaStream) {
      this.mediaStream.getTracks().forEach((t) => t.stop());
      this.mediaStream = null;
    }
  }
}

function downsampleToPcm16(input: Float32Array, inputSampleRate: number): Int16Array {
  const targetRate = 16000;
  const ratio = inputSampleRate / targetRate;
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

export interface MicStartOptions {
  continuousVad: boolean;
  streamPcm: boolean;
  useBrowserSpeechFallback: boolean;
  onPcmChunk: (base64Pcm16: string) => void;
  onInterimTranscript?: (text: string) => void;
  onVadSpeechEnd: (browserTranscript: string) => void;
}

/**
 * Captures microphone audio, downsamples to 16kHz Int16 PCM, and runs
 * lightweight client-side RMS VAD (750ms trailing silence) for continuous mode.
 */
export class MicVadRecorder {
  private mediaStream: MediaStream | null = null;
  private audioCtx: AudioContext | null = null;
  private processor: ScriptProcessorNode | null = null;
  private speechRec: any = null;
  private active = false;
  private speechDetected = false;
  private silenceStartMs: number | null = null;
  private browserTranscript = '';
  private starting = false;
  private startGen = 0;

  isActive(): boolean {
    return this.active;
  }

  getBrowserTranscript(): string {
    return this.browserTranscript.trim();
  }

  async start(options: MicStartOptions): Promise<void> {
    if (this.active || this.starting) return;
    this.starting = true;
    const gen = ++this.startGen;

    this.browserTranscript = '';
    this.speechDetected = false;
    this.silenceStartMs = null;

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
      this.active = true;
      this.starting = false;
    } catch (err) {
      this.stop();
      throw err;
    }

    // Optional browser SpeechRecognition fallback when server runs in zero-key mock mode
    const SpeechRecognitionCtor =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (options.useBrowserSpeechFallback && SpeechRecognitionCtor) {
      const rec = new SpeechRecognitionCtor();
      rec.lang = 'zh-CN';
      rec.interimResults = true;
      rec.continuous = true;
      rec.onresult = (event: any) => {
        let text = '';
        for (let i = 0; i < event.results.length; i++) {
          text += event.results[i][0].transcript;
        }
        this.browserTranscript = text;
        const cleaned = text.trim();
        if (cleaned) {
          options.onInterimTranscript?.(cleaned);
        }
      };
      try {
        rec.start();
        this.speechRec = rec;
      } catch {
        // ignore if browser blocks concurrent recognition
      }
    }

    processor.onaudioprocess = (ev) => {
      if (!this.active) return;
      const input = ev.inputBuffer.getChannelData(0);

      let sumSq = 0;
      for (let i = 0; i < input.length; i++) {
        const s = input[i]!;
        sumSq += s * s;
      }
      const rms = Math.sqrt(sumSq / input.length);

      if (options.streamPcm) {
        const pcm16 = downsampleToPcm16(input, ctx.sampleRate);
        options.onPcmChunk(int16ToBase64(pcm16));
      }

      if (options.continuousVad) {
        const now = Date.now();
        if (rms > 0.018) {
          this.speechDetected = true;
          this.silenceStartMs = null;
        } else if (this.speechDetected) {
          if (!this.silenceStartMs) {
            this.silenceStartMs = now;
          } else if (now - this.silenceStartMs > 750) {
            const transcript = this.browserTranscript.trim();
            this.stop();
            options.onVadSpeechEnd(transcript);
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

  stop(): void {
    this.startGen++;
    this.starting = false;
    this.active = false;
    if (this.speechRec) {
      try {
        this.speechRec.stop();
      } catch {
        // ignore
      }
      this.speechRec = null;
    }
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

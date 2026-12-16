import type { ResolvedVoiceRuntime } from '../agent/modelFactory.js';
import type { ASRProvider, TTSProvider } from '../voice/interfaces.js';
import { emitDebugEvent, getCurrentDebugScope, isDebugTelemetryActive } from './telemetryBus.js';

function wrapAsrProvider(inner: ASRProvider): ASRProvider {
  return {
    mode: inner.mode,
    openStream(options) {
      const innerSession = inner.openStream(options);
      if (!isDebugTelemetryActive()) return innerSession;

      const scope = getCurrentDebugScope();
      const openedAt = Date.now();

      return {
        pushPcm16(pcmChunk) {
          innerSession.pushPcm16(pcmChunk);
        },
        async finish() {
          const text = await innerSession.finish();
          emitDebugEvent({
            type: 'voice.asr',
            traceId: scope?.turnTraceId,
            sessionId: scope?.sessionId,
            asrMode: inner.mode,
            asrMs: Math.max(0, Date.now() - openedAt),
            asrText: text,
          });
          return text;
        },
        abort() {
          innerSession.abort();
        },
      };
    },
  };
}

function wrapTtsProvider(inner: TTSProvider): TTSProvider {
  return {
    mode: inner.mode,
    openStream(options, onChunk) {
      if (!isDebugTelemetryActive()) {
        return inner.openStream(options, onChunk);
      }

      const scope = getCurrentDebugScope();
      const openedAt = Date.now();

      const innerSession = inner.openStream(options, (chunk) => {
        emitDebugEvent({
          type: 'voice.tts.chunk',
          traceId: scope?.turnTraceId,
          sessionId: scope?.sessionId,
          ttsMode: inner.mode,
          bytes: chunk.data.length,
          timestamp: Date.now(),
        });
        return onChunk(chunk);
      });

      return {
        pushText(text, flush) {
          emitDebugEvent({
            type: 'voice.tts.sentence',
            traceId: scope?.turnTraceId,
            sessionId: scope?.sessionId,
            ttsMode: inner.mode,
            sentence: text,
          });
          innerSession.pushText(text, flush);
        },
        async finish() {
          await innerSession.finish();
          emitDebugEvent({
            type: 'voice.tts.done',
            traceId: scope?.turnTraceId,
            sessionId: scope?.sessionId,
            ttsTotalMs: Math.max(0, Date.now() - openedAt),
          });
        },
        abort() {
          emitDebugEvent({
            type: 'voice.tts.done',
            traceId: scope?.turnTraceId,
            sessionId: scope?.sessionId,
            ttsTotalMs: Math.max(0, Date.now() - openedAt),
            aborted: true,
          });
          innerSession.abort();
        },
      };
    },
  };
}

export function wrapVoiceRuntimeWithDebug(runtime: ResolvedVoiceRuntime): ResolvedVoiceRuntime {
  return {
    ...runtime,
    asr: wrapAsrProvider(runtime.asr),
    tts: wrapTtsProvider(runtime.tts),
  };
}

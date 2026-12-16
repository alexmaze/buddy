import type { VoiceModelStoredConfig } from '@buddy/shared';
import type { AppConfig } from '../../config.js';
import type { ASRProvider, ASRStreamSession, TTSProvider, TTSStreamSession } from '../interfaces.js';
import { VolcengineSeedAsrProvider } from '../asr/volcengineSeedAsr.js';
import { VolcengineBigTtsProvider } from '../tts/volcengineBigTts.js';

export class MockTtsProvider implements TTSProvider {
  readonly mode = 'mock' as const;

  openStream(): TTSStreamSession {
    // In mock/dev mode, frontend uses browser Web Speech API fallback so no server audio bytes are required.
    return {
      pushText: () => {},
      finish: async () => {},
      abort: () => {},
    };
  }
}

export class MockAsrProvider implements ASRProvider {
  readonly mode = 'mock' as const;

  openStream(): ASRStreamSession {
    let totalBytes = 0;
    return {
      pushPcm16: (chunk) => {
        totalBytes += chunk.length;
      },
      finish: async () => (totalBytes > 0 ? '你好呀，请问天空为什么是蓝色的？' : ''),
      abort: () => {
        totalBytes = 0;
      },
    };
  }
}

export function createVoiceProvidersFromVoiceConfig(
  voice: VoiceModelStoredConfig,
  forceMock = false,
): { asr: ASRProvider; tts: TTSProvider } {
  const hasVolcSpeech = !forceMock && voice.enabled && voice.apiKey.trim().length > 0;

  if (hasVolcSpeech) {
    return {
      asr: new VolcengineSeedAsrProvider(voice),
      tts: new VolcengineBigTtsProvider(voice),
    };
  }

  return {
    asr: new MockAsrProvider(),
    tts: new MockTtsProvider(),
  };
}

export function createVoiceProviders(
  config: AppConfig,
  forceMock = false,
): { asr: ASRProvider; tts: TTSProvider } {
  const hasVolcSpeech = !forceMock && config.volcSpeechApiKey.length > 0;

  if (hasVolcSpeech) {
    return {
      asr: new VolcengineSeedAsrProvider(config),
      tts: new VolcengineBigTtsProvider(config),
    };
  }

  return {
    asr: new MockAsrProvider(),
    tts: new MockTtsProvider(),
  };
}

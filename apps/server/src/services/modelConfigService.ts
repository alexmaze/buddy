import {
  CharacterModelOverrideSchema,
  CustomVoicePresetSchema,
  DEFAULT_ASR_ENDPOINT,
  ModelSlotConfigSchema,
  TtsAudioFormatSchema,
  type CharacterModelOverrideConfig,
  type CustomVoicePreset,
  type ModelProviderPublicDTO,
  type ModelProviderStoredConfig,
  type ModelSettingsPublicDTO,
  type ModelSettingsUpdateInput,
  type ModelSlotConfig,
  type ModelSlotId,
  type TtsAudioFormat,
  type VoiceModelPublicDTO,
  type VoiceModelStoredConfig,
} from '@buddy/shared';
import { eq } from 'drizzle-orm';
import type { AppConfig } from '../config.js';
import type { BuddyDB } from '../db/client.js';
import { appConfigTable } from '../db/schema.js';

export const MODEL_CONFIG_DB_KEY = 'model_config_v1';
export const DEFAULT_VOLC_PROVIDER_ID = 'volcengine-ark';

// Only migrate the previous built-in URL. Never redirect a custom provider's credentials.
function resolveAsrEndpoint(endpoint: string) {
  return endpoint === 'wss://openspeech.bytedance.com/api/v3/sauc/bigmodel'
    ? DEFAULT_ASR_ENDPOINT
    : endpoint;
}

const storedModelSettingsCache = new WeakMap<object, StoredModelSettings>();

function getModelSettingsCacheKey(db: BuddyDB): object {
  const drizzleDb = db as unknown as {
    $client?: object;
    session?: { client?: object };
  };
  const client = drizzleDb.$client ?? drizzleDb.session?.client;
  return client && typeof client === 'object' ? client : (db as unknown as object);
}

export function invalidateModelSettingsCache(db: BuddyDB): void {
  storedModelSettingsCache.delete(getModelSettingsCacheKey(db));
}

export interface StoredModelSettings {
  providers: ModelProviderStoredConfig[];
  slots: Record<ModelSlotId, ModelSlotConfig>;
  voice: VoiceModelStoredConfig;
}

export interface ResolvedModelSlot {
  slotId: ModelSlotId;
  provider: ModelProviderStoredConfig | null;
  slot: ModelSlotConfig;
  isInherited: boolean;
}

export function maskApiKey(key: string): string {
  const trimmed = key.trim();
  if (!trimmed) return '';
  if (trimmed.length <= 8) {
    return '****';
  }
  return `${trimmed.slice(0, 4)}****${trimmed.slice(-4)}`;
}

export function buildDefaultStoredModelSettings(config: AppConfig): StoredModelSettings {
  const defaultProvider: ModelProviderStoredConfig = {
    id: DEFAULT_VOLC_PROVIDER_ID,
    name: '火山方舟（默认）',
    api: 'openai-completions',
    baseUrl: config.volcArkBaseUrl,
    apiKey: config.volcArkApiKey,
    thinkingFormat: 'volcengine',
    headers: {},
    enabled: true,
  };

  const baseModelId = config.volcArkModelId || 'doubao-seed-1-6-250615';

  return {
    providers: [defaultProvider],
    slots: {
      companion: {
        enabled: true,
        providerId: DEFAULT_VOLC_PROVIDER_ID,
        modelId: baseModelId,
        contextWindow: 128000,
        maxTokens: 4096,
        maxHistoryMessages: 20,
        thinkingLevel: 'off',
        temperature: null,
        timeoutMs: 30_000,
      },
      manager: {
        enabled: false,
        providerId: DEFAULT_VOLC_PROVIDER_ID,
        modelId: baseModelId,
        contextWindow: 128000,
        maxTokens: 4096,
        maxHistoryMessages: 16,
        thinkingLevel: 'low',
        temperature: null,
        timeoutMs: 60_000,
      },
      post_session: {
        enabled: false,
        providerId: DEFAULT_VOLC_PROVIDER_ID,
        modelId: baseModelId,
        contextWindow: 128000,
        maxTokens: 2048,
        thinkingLevel: 'off',
        temperature: 0.2,
        timeoutMs: 60_000,
      },
      visual_canvas: {
        enabled: false,
        providerId: DEFAULT_VOLC_PROVIDER_ID,
        modelId: baseModelId,
        contextWindow: 128000,
        maxTokens: 6144,
        thinkingLevel: 'off',
        temperature: 0.5,
        timeoutMs: 60_000,
      },
      character_generator: {
        enabled: false,
        providerId: DEFAULT_VOLC_PROVIDER_ID,
        modelId: baseModelId,
        contextWindow: 128000,
        maxTokens: 4096,
        thinkingLevel: 'low',
        temperature: 0.7,
        timeoutMs: 60_000,
      },
      avatar_generator: {
        enabled: false,
        providerId: DEFAULT_VOLC_PROVIDER_ID,
        modelId: baseModelId,
        contextWindow: 128000,
        maxTokens: 6144,
        thinkingLevel: 'off',
        temperature: 0.6,
        timeoutMs: 90_000,
      },
    },
    voice: {
      enabled: true,
      provider: 'volcengine',
      apiKey: config.volcSpeechApiKey,
      asrEndpoint: DEFAULT_ASR_ENDPOINT,
      asrResourceId: config.volcAsrResourceId,
      ttsBaseUrl: config.volcTtsBaseUrl,
      ttsModelId: config.volcTtsModelId,
      ttsAudioFormat: 'mp3',
      defaultSpeedRatio: 1.0,
      defaultVolumeRatio: 1.0,
      customVoices: [],
    },
  };
}

export function parseCharacterModelOverride(
  raw: string | null | undefined,
): CharacterModelOverrideConfig | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    const result = CharacterModelOverrideSchema.safeParse(parsed);
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}

export function getStoredModelSettings(db: BuddyDB, config: AppConfig): StoredModelSettings {
  const cacheKey = getModelSettingsCacheKey(db);
  const cached = storedModelSettingsCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  const defaults = buildDefaultStoredModelSettings(config);
  const row = db
    .select()
    .from(appConfigTable)
    .where(eq(appConfigTable.key, MODEL_CONFIG_DB_KEY))
    .get();

  if (!row) {
    storedModelSettingsCache.set(cacheKey, defaults);
    return defaults;
  }

  try {
    const parsed = JSON.parse(row.value) as Partial<StoredModelSettings>;
    const providers =
      Array.isArray(parsed.providers) && parsed.providers.length > 0
        ? parsed.providers.map((p) => ({
            id: String(p.id || DEFAULT_VOLC_PROVIDER_ID),
            name: String(p.name || '未命名供应商'),
            api: p.api ?? 'openai-completions',
            baseUrl: String(p.baseUrl || ''),
            apiKey: typeof p.apiKey === 'string' ? p.apiKey : '',
            thinkingFormat: p.thinkingFormat ?? 'auto',
            headers: p.headers && typeof p.headers === 'object' ? p.headers : {},
            enabled: p.enabled !== false,
          }))
        : defaults.providers;

    const rawSlots = (parsed.slots ?? {}) as Partial<Record<ModelSlotId, ModelSlotConfig>>;
    const mergeSlot = (slotId: ModelSlotId): ModelSlotConfig => {
      const candidate = rawSlots[slotId];
      if (!candidate) return defaults.slots[slotId];
      const validated = ModelSlotConfigSchema.safeParse(candidate);
      return validated.success ? validated.data : defaults.slots[slotId];
    };

    const rawVoice = parsed.voice;
    const sanitizeCustomVoices = (rawList: unknown): CustomVoicePreset[] => {
      if (!Array.isArray(rawList)) return [];
      const seen = new Set<string>();
      const out: CustomVoicePreset[] = [];
      for (const item of rawList) {
        const res = CustomVoicePresetSchema.safeParse(item);
        if (!res.success || seen.has(res.data.id)) continue;
        seen.add(res.data.id);
        out.push(res.data);
      }
      return out;
    };
    const parseTtsAudioFormat = (rawFormat: unknown): TtsAudioFormat => {
      const res = TtsAudioFormatSchema.safeParse(rawFormat);
      return res.success ? res.data : defaults.voice.ttsAudioFormat;
    };
    const voice: VoiceModelStoredConfig = rawVoice
      ? {
          enabled: rawVoice.enabled !== false,
          provider: 'volcengine',
          apiKey: typeof rawVoice.apiKey === 'string' ? rawVoice.apiKey : defaults.voice.apiKey,
          asrEndpoint: resolveAsrEndpoint(rawVoice.asrEndpoint || defaults.voice.asrEndpoint),
          asrResourceId: rawVoice.asrResourceId || defaults.voice.asrResourceId,
          ttsBaseUrl: rawVoice.ttsBaseUrl || defaults.voice.ttsBaseUrl,
          ttsModelId: rawVoice.ttsModelId || defaults.voice.ttsModelId,
          ttsAudioFormat: parseTtsAudioFormat(rawVoice.ttsAudioFormat),
          defaultSpeedRatio:
            typeof rawVoice.defaultSpeedRatio === 'number'
              ? rawVoice.defaultSpeedRatio
              : defaults.voice.defaultSpeedRatio,
          defaultVolumeRatio:
            typeof rawVoice.defaultVolumeRatio === 'number'
              ? rawVoice.defaultVolumeRatio
              : defaults.voice.defaultVolumeRatio,
          customVoices: sanitizeCustomVoices(rawVoice.customVoices),
        }
      : defaults.voice;

    const result: StoredModelSettings = {
      providers,
      slots: {
        companion: { ...mergeSlot('companion'), enabled: true },
        manager: mergeSlot('manager'),
        post_session: mergeSlot('post_session'),
        visual_canvas: mergeSlot('visual_canvas'),
        character_generator: mergeSlot('character_generator'),
        avatar_generator: mergeSlot('avatar_generator'),
      },
      voice,
    };
    storedModelSettingsCache.set(cacheKey, result);
    return result;
  } catch {
    storedModelSettingsCache.set(cacheKey, defaults);
    return defaults;
  }
}

export function saveModelSettings(
  db: BuddyDB,
  config: AppConfig,
  input: ModelSettingsUpdateInput,
): StoredModelSettings {
  const existing = getStoredModelSettings(db, config);
  const existingProviderMap = new Map(existing.providers.map((p) => [p.id, p]));

  const nextProviders: ModelProviderStoredConfig[] = input.providers.map((p) => {
    const prev = existingProviderMap.get(p.id);
    const sameEndpoint = prev && prev.baseUrl === p.baseUrl.trim();
    let apiKey = sameEndpoint ? prev.apiKey : '';
    const headers = Object.fromEntries(Object.entries(p.headers ?? {}).flatMap(([name, value]) => {
      if (value !== '********') return [[name, value]];
      const preserved = sameEndpoint ? prev.headers[name] : undefined;
      return typeof preserved === 'string' ? [[name, preserved]] : [];
    }));
    if (p.clearApiKey) {
      apiKey = '';
    } else if (typeof p.apiKey === 'string' && p.apiKey.trim().length > 0) {
      apiKey = p.apiKey.trim();
    }
    return {
      id: p.id.trim(),
      name: p.name.trim(),
      api: p.api,
      baseUrl: p.baseUrl.trim(),
      apiKey,
      thinkingFormat: p.thinkingFormat,
      headers,
      enabled: p.enabled,
    };
  });

  const asrEndpoint = resolveAsrEndpoint(input.voice.asrEndpoint.trim());
  let voiceApiKey = asrEndpoint === existing.voice.asrEndpoint &&
    input.voice.ttsBaseUrl === existing.voice.ttsBaseUrl ? existing.voice.apiKey : '';
  if (input.voice.clearApiKey) {
    voiceApiKey = '';
  } else if (typeof input.voice.apiKey === 'string' && input.voice.apiKey.trim().length > 0) {
    voiceApiKey = input.voice.apiKey.trim();
  }

  const nextStored: StoredModelSettings = {
    providers: nextProviders,
    slots: {
      companion: { ...input.slots.companion, enabled: true },
      manager: input.slots.manager,
      post_session: input.slots.post_session,
      visual_canvas: input.slots.visual_canvas,
      character_generator: input.slots.character_generator,
      avatar_generator: input.slots.avatar_generator ?? existing.slots.avatar_generator,
    },
    voice: {
      enabled: input.voice.enabled,
      provider: 'volcengine',
      apiKey: voiceApiKey,
      asrEndpoint,
      asrResourceId: input.voice.asrResourceId.trim(),
      ttsBaseUrl: input.voice.ttsBaseUrl.trim(),
      ttsModelId: input.voice.ttsModelId.trim(),
      ttsAudioFormat: input.voice.ttsAudioFormat ?? existing.voice.ttsAudioFormat ?? 'mp3',
      defaultSpeedRatio: input.voice.defaultSpeedRatio,
      defaultVolumeRatio: input.voice.defaultVolumeRatio,
      customVoices: (input.voice.customVoices ?? []).map((v) => ({
        id: v.id.trim(),
        label: v.label.trim(),
        hint: (v.hint ?? '').trim(),
      })),
    },
  };

  const nowIso = new Date().toISOString();
  db.insert(appConfigTable)
    .values({
      key: MODEL_CONFIG_DB_KEY,
      value: JSON.stringify(nextStored),
      updatedAt: nowIso,
    })
    .onConflictDoUpdate({
      target: appConfigTable.key,
      set: {
        value: JSON.stringify(nextStored),
        updatedAt: nowIso,
      },
    })
    .run();

  storedModelSettingsCache.set(getModelSettingsCacheKey(db), nextStored);
  return nextStored;
}

export function resolveModelSlot(
  stored: StoredModelSettings,
  slotId: ModelSlotId,
  characterOverride?: CharacterModelOverrideConfig | null,
): ResolvedModelSlot {
  const providerMap = new Map(stored.providers.map((p) => [p.id, p]));

  // 1. Character-level override (only applies to companion slot when enabled)
  if (slotId === 'companion' && characterOverride?.enabled) {
    const overrideProvider = providerMap.get(characterOverride.providerId);
    if (overrideProvider && overrideProvider.enabled) {
      return {
        slotId,
        provider: overrideProvider,
        slot: characterOverride,
        isInherited: false,
      };
    }
  }

  // 2. Requested slot (if companion, or if explicitly enabled)
  const targetSlot = stored.slots[slotId];
  if (slotId === 'companion' || targetSlot.enabled) {
    const provider = providerMap.get(targetSlot.providerId);
    if (provider && provider.enabled) {
      return {
        slotId,
        provider,
        slot: targetSlot,
        isInherited: false,
      };
    }
  }

  // 3. Fallback to global companion slot
  const companionSlot = stored.slots.companion;
  const companionProvider = providerMap.get(companionSlot.providerId) ?? null;
  return {
    slotId,
    provider: companionProvider && companionProvider.enabled ? companionProvider : null,
    slot: companionSlot,
    isInherited: slotId !== 'companion',
  };
}

export function isResolvedSlotLive(resolved: ResolvedModelSlot, forceMock = false): boolean {
  if (forceMock) return false;
  return Boolean(
    resolved.provider &&
      resolved.provider.enabled &&
      resolved.provider.apiKey.trim().length > 0 &&
      resolved.slot.modelId.trim().length > 0,
  );
}

export function isVoiceLive(voice: VoiceModelStoredConfig, forceMock = false): boolean {
  if (forceMock) return false;
  return voice.enabled && voice.apiKey.trim().length > 0;
}

export function toPublicModelSettingsDTO(
  stored: StoredModelSettings,
  forceMock = false,
): ModelSettingsPublicDTO {
  const providers: ModelProviderPublicDTO[] = stored.providers.map((p) => ({
    id: p.id,
    name: p.name,
    api: p.api,
    baseUrl: p.baseUrl,
    hasApiKey: p.apiKey.trim().length > 0,
    apiKeyMasked: maskApiKey(p.apiKey),
    thinkingFormat: p.thinkingFormat,
    headers: Object.fromEntries(Object.keys(p.headers).map((key) => [key, '********'])),
    enabled: p.enabled,
  }));

  const voice: VoiceModelPublicDTO = {
    enabled: stored.voice.enabled,
    provider: stored.voice.provider,
    hasApiKey: stored.voice.apiKey.trim().length > 0,
    apiKeyMasked: maskApiKey(stored.voice.apiKey),
    asrEndpoint: stored.voice.asrEndpoint,
    asrResourceId: stored.voice.asrResourceId,
    ttsBaseUrl: stored.voice.ttsBaseUrl,
    ttsModelId: stored.voice.ttsModelId,
    ttsAudioFormat: stored.voice.ttsAudioFormat,
    defaultSpeedRatio: stored.voice.defaultSpeedRatio,
    defaultVolumeRatio: stored.voice.defaultVolumeRatio,
    customVoices: stored.voice.customVoices,
  };

  const slotIds: ModelSlotId[] = [
    'companion',
    'manager',
    'post_session',
    'visual_canvas',
    'character_generator',
    'avatar_generator',
  ];
  const slotModes = {} as Record<ModelSlotId, 'live' | 'mock'>;
  for (const id of slotIds) {
    slotModes[id] = isResolvedSlotLive(resolveModelSlot(stored, id), forceMock) ? 'live' : 'mock';
  }

  const voiceMode = isVoiceLive(stored.voice, forceMock) ? 'volcengine' : 'mock';

  return {
    providers,
    slots: stored.slots,
    voice,
    effectiveModes: {
      slots: slotModes,
      asrMode: voiceMode,
      ttsMode: voiceMode,
    },
  };
}

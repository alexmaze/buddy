import { z } from 'zod';

export const ModelApiProtocolSchema = z.enum([
  'openai-completions',
  'openai-responses',
  'anthropic-messages',
  'google-generative-ai',
]);
export type ModelApiProtocol = z.infer<typeof ModelApiProtocolSchema>;

export const ModelThinkingLevelSchema = z.enum([
  'off',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
]);
export type ModelThinkingLevel = z.infer<typeof ModelThinkingLevelSchema>;

export const ModelThinkingFormatSchema = z.enum([
  'auto',
  'volcengine',
  'openai',
  'deepseek',
  'qwen',
  'openrouter',
]);
export type ModelThinkingFormat = z.infer<typeof ModelThinkingFormatSchema>;

export const ModelSlotIdSchema = z.enum([
  'companion',
  'manager',
  'post_session',
  'visual_canvas',
  'character_generator',
  'avatar_generator',
]);
export type ModelSlotId = z.infer<typeof ModelSlotIdSchema>;

export const ModelProviderInputSchema = z.object({
  id: z.string().min(1).max(64),
  name: z.string().min(1).max(80),
  api: ModelApiProtocolSchema.default('openai-completions'),
  baseUrl: z.string().min(1).max(500),
  /** Empty string or undefined on update preserves the stored secret. */
  apiKey: z.string().max(2000).optional(),
  clearApiKey: z.boolean().optional(),
  thinkingFormat: ModelThinkingFormatSchema.default('auto'),
  headers: z.record(z.string(), z.string()).default({}),
  enabled: z.boolean().default(true),
});
export type ModelProviderInput = z.infer<typeof ModelProviderInputSchema>;

export interface ModelProviderStoredConfig {
  id: string;
  name: string;
  api: ModelApiProtocol;
  baseUrl: string;
  apiKey: string;
  thinkingFormat: ModelThinkingFormat;
  headers: Record<string, string>;
  enabled: boolean;
}

export interface ModelProviderPublicDTO {
  id: string;
  name: string;
  api: ModelApiProtocol;
  baseUrl: string;
  hasApiKey: boolean;
  apiKeyMasked: string;
  thinkingFormat: ModelThinkingFormat;
  headers: Record<string, string>;
  enabled: boolean;
}

export const ModelSlotConfigSchema = z
  .object({
    /** For non-companion slots, false means inherit the global companion slot config. */
    enabled: z.boolean().default(true),
    providerId: z.string().min(1).max(64),
    modelId: z.string().max(200),
    contextWindow: z.number().int().min(512).max(10_000_000).default(128000),
    maxTokens: z.number().int().min(1).max(1_000_000).default(8192),
    maxHistoryMessages: z.number().int().min(0).max(500).nullable().optional(),
    thinkingLevel: ModelThinkingLevelSchema.default('off'),
    temperature: z.number().min(0).max(2).nullable().optional(),
    timeoutMs: z.number().int().min(500).max(1_800_000).nullable().optional(),
  })
  .refine((val) => !val.enabled || val.modelId.trim().length > 0, {
    message: '启用独立配置时模型 ID 不能为空',
    path: ['modelId'],
  });
export type ModelSlotConfig = z.infer<typeof ModelSlotConfigSchema>;

export const CharacterModelOverrideSchema = ModelSlotConfigSchema;
export type CharacterModelOverrideConfig = z.infer<typeof CharacterModelOverrideSchema>;

export const CustomVoicePresetSchema = z.object({
  id: z.string().trim().min(1, '音色 ID 不能为空').max(120),
  label: z.string().trim().min(1, '音色名称不能为空').max(60),
  hint: z.string().trim().max(120).default(''),
});
export type CustomVoicePreset = z.infer<typeof CustomVoicePresetSchema>;

export const TtsAudioFormatSchema = z.enum(['mp3', 'pcm']);
export type TtsAudioFormat = z.infer<typeof TtsAudioFormatSchema>;

export const DEFAULT_ASR_ENDPOINT = 'wss://openspeech.bytedance.com/api/v3/sauc/bigmodel_async';

export const VoiceModelConfigInputSchema = z.object({
  enabled: z.boolean().default(true),
  provider: z.literal('volcengine').default('volcengine'),
  /** Empty string or undefined on update preserves the stored secret. */
  apiKey: z.string().max(2000).optional(),
  clearApiKey: z.boolean().optional(),
  asrEndpoint: z.string().max(500).default(DEFAULT_ASR_ENDPOINT),
  asrResourceId: z.string().max(200).default('volc.seedasr.sauc.duration'),
  ttsBaseUrl: z.string().max(500).default('https://voice.cn-beijing.volces.com/api/v3'),
  ttsModelId: z.string().max(200).default('doubao-seed-tts-3.0'),
  ttsAudioFormat: TtsAudioFormatSchema.default('mp3'),
  defaultSpeedRatio: z.number().min(0.5).max(2.0).default(1.0),
  defaultVolumeRatio: z.number().min(0.1).max(2.0).default(1.0),
  customVoices: z
    .array(CustomVoicePresetSchema)
    .max(50)
    .default([])
    .refine(
      (list) => new Set(list.map((v) => v.id.trim())).size === list.length,
      { message: '自定义音色 ID 不能重复' },
    ),
});
export type VoiceModelConfigInput = z.infer<typeof VoiceModelConfigInputSchema>;

export interface VoiceModelStoredConfig {
  enabled: boolean;
  provider: 'volcengine';
  apiKey: string;
  asrEndpoint: string;
  asrResourceId: string;
  ttsBaseUrl: string;
  ttsModelId: string;
  ttsAudioFormat: TtsAudioFormat;
  defaultSpeedRatio: number;
  defaultVolumeRatio: number;
  customVoices: CustomVoicePreset[];
}

export interface VoiceModelPublicDTO {
  enabled: boolean;
  provider: 'volcengine';
  hasApiKey: boolean;
  apiKeyMasked: string;
  asrEndpoint: string;
  asrResourceId: string;
  ttsBaseUrl: string;
  ttsModelId: string;
  ttsAudioFormat: TtsAudioFormat;
  defaultSpeedRatio: number;
  defaultVolumeRatio: number;
  customVoices: CustomVoicePreset[];
}

export const ModelSettingsUpdateSchema = z.object({
  providers: z
    .array(ModelProviderInputSchema)
    .min(1)
    .refine(
      (list) => new Set(list.map((p) => p.id.trim())).size === list.length,
      { message: '供应商 ID 不能重复' },
    ),
  slots: z.object({
    companion: ModelSlotConfigSchema,
    manager: ModelSlotConfigSchema,
    post_session: ModelSlotConfigSchema,
    visual_canvas: ModelSlotConfigSchema,
    character_generator: ModelSlotConfigSchema,
    avatar_generator: ModelSlotConfigSchema.optional(),
  }),
  voice: VoiceModelConfigInputSchema,
});
export type ModelSettingsUpdateInput = z.infer<typeof ModelSettingsUpdateSchema>;

export interface ModelSettingsPublicDTO {
  providers: ModelProviderPublicDTO[];
  slots: Record<ModelSlotId, ModelSlotConfig>;
  voice: VoiceModelPublicDTO;
  effectiveModes: {
    slots: Record<ModelSlotId, 'live' | 'mock'>;
    asrMode: 'volcengine' | 'mock';
    ttsMode: 'volcengine' | 'mock';
  };
}

export interface ModelConnectionTestResultDTO {
  ok: boolean;
  latencyMs: number;
  resolvedMode: 'live' | 'mock';
  providerName?: string;
  modelId?: string;
  replyPreview?: string;
  error?: string;
}

export interface VoiceConnectionTestResultDTO {
  ok: boolean;
  latencyMs: number;
  asrOk: boolean;
  ttsOk: boolean;
  asrMessage: string;
  ttsMessage: string;
}

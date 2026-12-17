import { z } from 'zod';

export const SubtitleModeSchema = z.enum(['pinyin', 'hanzi', 'hidden']);
export type SubtitleMode = z.infer<typeof SubtitleModeSchema>;

export const CharacterExpressionSchema = z.enum([
  'idle',
  'listening',
  'thinking',
  'happy',
  'surprised',
  'comforting',
  'sleepy',
]);
export type CharacterExpression = z.infer<typeof CharacterExpressionSchema>;

export const RelationshipStageSchema = z.enum(['first_meet', 'familiar', 'best_friend']);
export type RelationshipStage = z.infer<typeof RelationshipStageSchema>;

export const EmotionLabelSchema = z.enum([
  'happy',
  'calm',
  'excited',
  'sad',
  'anxious',
  'angry',
]);
export type EmotionLabel = z.infer<typeof EmotionLabelSchema>;

export const SafetyLevelSchema = z.enum(['normal', 'attention', 'high_risk']);
export type SafetyLevel = z.infer<typeof SafetyLevelSchema>;

export const SafetyCategorySchema = z.enum([
  'bullying',
  'severe_anxiety',
  'self_deprecation',
  'extreme_emotion',
  'other',
]);
export type SafetyCategory = z.infer<typeof SafetyCategorySchema>;

export interface CharacterLore {
  identity: string;
  personality: string[];
  hobbies: string[];
  quirks: string[];
  catchphrases: string[];
  speakingStyle: string;
  favoriteTopics: string[];
  themeColor: string;
  accentColor: string;
  greetingHint: string;
  appearancePrompt?: string;
}

export interface CharacterVoicePreset {
  id: string;
  label: string;
  hint: string;
}

export const CHARACTER_VOICE_PRESETS: readonly CharacterVoicePreset[] = [
  {
    id: 'multi_female_tuanzi_v3_uranus_bigtts',
    label: '可爱团子（女/童趣 3.0）',
    hint: '活泼可爱、童趣萌系、亲切陪伴',
  },
  {
    id: 'multi_female_cancan_v3_uranus_bigtts',
    label: '灿灿（温柔女声 3.0）',
    hint: '温柔治愈、细腻耐心、适合讲故事或姐姐型伙伴',
  },
  {
    id: 'multi_male_shaonianzixin_v3_uranus_bigtts',
    label: '少年梓辛（机智少年 3.0）',
    hint: '机智清亮、有少年感、适合侦探/探索/科普伙伴',
  },
  {
    id: 'multi_male_yangguangqingnian_v3_uranus_bigtts',
    label: '阳光青年（热血男声 3.0）',
    hint: '热血阳光、元气勇敢、适合英雄/运动/冒险伙伴',
  },
  {
    id: 'multi_male_ruyayichen_v3_uranus_bigtts',
    label: '儒雅逸辰（沉稳老师 3.0）',
    hint: '儒雅博学、温和沉稳、适合博士/老师/科学家伙伴',
  },
  {
    id: 'multi_male_dayi_v3_uranus_bigtts',
    label: '大壹（故事大叔 3.0）',
    hint: '浑厚有趣、幽默慈祥、适合故事大王/老船长/守护者',
  },
] as const;

export interface CharacterDraftDTO {
  name: string;
  voiceId: string;
  lore: CharacterLore;
}

export interface CharacterGenerationResultDTO {
  draft: CharacterDraftDTO;
  summary?: string;
  modelLabel?: string;
}

export interface AvatarSvgDraft {
  defs?: string;
  baseBehind: string;
  baseFront?: string;
  expressions: Record<CharacterExpression, string>;
  summary?: string;
}

export interface AvatarGenerationPreviewDTO {
  draft: AvatarSvgDraft;
  svgs: Record<CharacterExpression, string>;
  promptUsed: string;
  mode: 'live' | 'fallback';
  modelLabel?: string;
}

export interface PeerRelation {
  characterSlug: string;
  characterName: string;
  impression: string;
}

export interface CharacterMemory {
  likes: string[];
  dislikes: string[];
  insideJokes: string[];
  promises: string[];
  exploredTopics: string[];
  recentHighlights: string[];
}

export interface ChildAvatarPreset {
  id: string;
  emoji: string;
  label: string;
}

export const CHILD_AVATAR_PRESETS: readonly ChildAvatarPreset[] = [
  { id: 'bear', emoji: '🐻', label: '小熊' },
  { id: 'rabbit', emoji: '🐰', label: '小兔' },
  { id: 'dino', emoji: '🦖', label: '小恐龙' },
  { id: 'cat', emoji: '🐱', label: '小猫' },
  { id: 'fox', emoji: '🦊', label: '小狐狸' },
  { id: 'panda', emoji: '🐼', label: '小熊猫' },
  { id: 'astronaut', emoji: '🧑‍🚀', label: '宇航员' },
  { id: 'unicorn', emoji: '🦄', label: '独角兽' },
  { id: 'lion', emoji: '🦁', label: '小狮子' },
  { id: 'penguin', emoji: '🐧', label: '小企鹅' },
] as const;

export const CHILD_THEME_PRESETS: readonly { color: string; label: string }[] = [
  { color: '#F59E0B', label: '暖阳橙' },
  { color: '#3B82F6', label: '晴空蓝' },
  { color: '#EC4899', label: '莓果粉' },
  { color: '#10B981', label: '森林绿' },
  { color: '#8B5CF6', label: '星空紫' },
  { color: '#EF4444', label: '活力红' },
  { color: '#14B8A6', label: '薄荷青' },
  { color: '#F97316', label: '橘子汽水' },
] as const;

export interface ChildProfileDTO {
  id: string;
  name: string;
  avatar: string;
  themeColor: string;
  hasPin: boolean;
  hiddenCharacterIds: string[];
  subtitleMode: SubtitleMode;
  singleSessionReminderMin: number;
  dailyLimitMin: number;
  bedtimeStart: string;
  bedtimeEnd: string;
  tempExtensionUntil: string | null;
  todayUsedSeconds: number;
}

export interface CharacterPublicDTO {
  id: string;
  slug: string;
  name: string;
  lore: CharacterLore;
  voiceProvider: string;
  voiceId: string;
  expressions: Record<CharacterExpression, string>;
  hasMet: boolean;
  todayStatus: string | null;
  recentHighlights: string[];
  exploredTopics: string[];
}

export interface SafetyAlertDTO {
  id: string;
  childId: string;
  characterId: string;
  characterName: string;
  sessionId: string;
  severity: 'attention' | 'high_risk';
  category: SafetyCategory;
  summary: string;
  excerpts: Array<{ role: 'user' | 'assistant'; content: string; createdAt: string }>;
  isResolved: boolean;
  createdAt: string;
}

export interface SessionSummaryDTO {
  id: string;
  childId: string;
  characterId: string;
  characterName: string;
  startedAt: string;
  endedAt: string | null;
  durationSeconds: number;
  emotionLabel: EmotionLabel;
  summaryText: string;
  safetyLevel: SafetyLevel;
}

export interface DailyEmotionPoint {
  date: string;
  dominantEmotion: EmotionLabel;
  sessionCount: number;
  totalMinutes: number;
  emotionCounts: Record<EmotionLabel, number>;
}

export interface FamilyTimeZonePreset {
  id: string;
  label: string;
}

export const FAMILY_TIMEZONE_PRESETS: readonly FamilyTimeZonePreset[] = [
  { id: 'Asia/Shanghai', label: '中国标准时间（北京 / 上海，UTC+8）' },
  { id: 'Asia/Hong_Kong', label: '中国香港（UTC+8）' },
  { id: 'Asia/Taipei', label: '中国台北（UTC+8）' },
  { id: 'Asia/Singapore', label: '新加坡（UTC+8）' },
  { id: 'Asia/Tokyo', label: '日本东京（UTC+9）' },
  { id: 'Australia/Sydney', label: '澳大利亚悉尼（AEST/AEDT）' },
  { id: 'Europe/London', label: '英国伦敦（GMT/BST）' },
  { id: 'Europe/Paris', label: '欧洲中部（巴黎 / 柏林）' },
  { id: 'America/New_York', label: '美国东部（纽约）' },
  { id: 'America/Los_Angeles', label: '美国西部（洛杉矶）' },
  { id: 'UTC', label: '协调世界时（UTC）' },
] as const;

export interface ParentDashboardDTO {
  child: ChildProfileDTO;
  children: ChildProfileDTO[];
  familyTimezone: string;
  emotionBarometer: DailyEmotionPoint[];
  recentSummaries: SessionSummaryDTO[];
  unresolvedAlertCount: number;
  unresolvedAlertsByChild: Record<string, number>;
  debugPanelEnabled: boolean;
  aiMode: {
    llmMode: 'volcengine' | 'live' | 'mock';
    asrMode: 'volcengine' | 'mock';
    ttsMode: 'volcengine' | 'mock';
  };
}

export interface AuditMessageDTO {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  expression: CharacterExpression | null;
  createdAt: string;
}

// ==========================================
// Phase 1b: Interactive Canvas, Cards, Whispers, Manager AI & Workshop
// ==========================================

export const CanvasVisualTypeSchema = z.enum([
  'diagram',
  'comparison',
  'story',
  'interactive',
]);
export type CanvasVisualType = z.infer<typeof CanvasVisualTypeSchema>;

export interface CanvasStateDTO {
  diagramId: string;
  title: string;
  summary: string;
  visualType: CanvasVisualType;
  status: 'generating' | 'ready' | 'failed';
  htmlContent?: string;
  quizQuestion?: string;
  savedCardId?: string;
  errorMessage?: string;
}

export interface ExplorationCardDTO {
  id: string;
  childId: string;
  characterId: string;
  sessionId: string | null;
  title: string;
  summary: string;
  quizQuestion: string;
  htmlContent: string;
  createdAt: string;
}

export interface CharacterArchiveDTO {
  childId: string;
  characterId: string;
  characterName: string;
  relationshipStage: RelationshipStage;
  hasMet: boolean;
  childPreferredName: string | null;
  highlights: string[];
  promises: string[];
  exploredTopics: string[];
  cards: ExplorationCardDTO[];
}

export const WhisperScopeSchema = z.enum(['global', 'character']);
export type WhisperScope = z.infer<typeof WhisperScopeSchema>;

export const WhisperStatusSchema = z.enum(['active', 'completed', 'expired']);
export type WhisperStatus = z.infer<typeof WhisperStatusSchema>;

export interface WhisperProgressEntry {
  date: string;
  sessionId: string;
  characterId: string;
  characterName: string;
  reaction: string;
}

export interface WhisperTaskDTO {
  id: string;
  childId: string;
  scope: WhisperScope;
  characterId: string | null;
  characterName: string | null;
  goal: string;
  status: WhisperStatus;
  expiresAt: string | null;
  progressLog: WhisperProgressEntry[];
  createdAt: string;
  updatedAt: string;
}

export interface ManagerToolActionDTO {
  tool: string;
  summary: string;
}

export interface ManagerMessageDTO {
  id: string;
  childId: string;
  role: 'parent' | 'manager';
  content: string;
  toolActions: ManagerToolActionDTO[];
  createdAt: string;
}

export interface ParentCharacterDTO {
  id: string;
  slug: string;
  name: string;
  lore: CharacterLore;
  voiceProvider: string;
  voiceId: string;
  expressions: Record<CharacterExpression, string>;
  peerRelations: PeerRelation[];
  modelOverride: CharacterModelOverrideConfig | null;
  isActive: boolean;
  visibleForChild: boolean;
  hasMet: boolean;
  relationshipStage: RelationshipStage;
  sessionCount: number;
  createdAt: string;
}

export interface ResetCharacterMemoryResultDTO {
  ok: boolean;
  characterId: string;
  deletedSessions: number;
  deletedCards: number;
  clearedWhisperProgress: number;
}

// ==========================================
// Model & Voice Configuration Center
// ==========================================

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

export const VoiceModelConfigInputSchema = z.object({
  enabled: z.boolean().default(true),
  provider: z.literal('volcengine').default('volcengine'),
  /** Empty string or undefined on update preserves the stored secret. */
  apiKey: z.string().max(2000).optional(),
  clearApiKey: z.boolean().optional(),
  asrEndpoint: z.string().max(500).default('wss://openspeech.bytedance.com/api/v3/sauc/bigmodel'),
  asrResourceId: z.string().max(200).default('volc.seedasr.sauc.duration'),
  ttsBaseUrl: z.string().max(500).default('https://voice.cn-beijing.volces.com/api/v3'),
  ttsModelId: z.string().max(200).default('doubao-seed-tts-3.0'),
  defaultSpeedRatio: z.number().min(0.5).max(2.0).default(1.0),
  defaultVolumeRatio: z.number().min(0.1).max(2.0).default(1.0),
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
  defaultSpeedRatio: number;
  defaultVolumeRatio: number;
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
  defaultSpeedRatio: number;
  defaultVolumeRatio: number;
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

// ==========================================
// Remote MCP Tools Configuration
// ==========================================

export const McpTransportSchema = z.enum(['auto', 'streamable-http', 'sse']);
export type McpTransport = z.infer<typeof McpTransportSchema>;

export const McpToolDefinitionSchema = z.object({
  name: z.string().min(1).max(120),
  description: z.string().max(2000).default(''),
  inputSchema: z.record(z.string(), z.unknown()).default({ type: 'object', properties: {} }),
});
export type McpToolDefinition = z.infer<typeof McpToolDefinitionSchema>;

export const McpHeaderInputSchema = z.object({
  key: z.string().min(1).max(120),
  /** Empty/undefined when keepExisting is true preserves the stored header value. */
  value: z.string().max(4000).optional(),
  keepExisting: z.boolean().optional(),
});
export type McpHeaderInput = z.infer<typeof McpHeaderInputSchema>;

export interface McpHeaderPublicDTO {
  key: string;
  value: string;
  valueMasked: string;
  isSecret: boolean;
  hasValue: boolean;
}

export const McpServerInputSchema = z.object({
  id: z.string().min(1).max(64),
  name: z.string().min(1).max(80),
  enabled: z.boolean().default(true),
  transport: McpTransportSchema.default('auto'),
  url: z
    .string()
    .min(1)
    .max(1000)
    .refine((v) => /^https?:\/\//i.test(v.trim()), {
      message: 'MCP 服务地址必须以 http:// 或 https:// 开头',
    }),
  headers: z.array(McpHeaderInputSchema).default([]),
  timeoutMs: z.number().int().min(1000).max(120_000).default(15_000),
  disabledTools: z.array(z.string().min(1).max(120)).default([]),
});
export type McpServerInput = z.infer<typeof McpServerInputSchema>;

export interface McpServerStoredConfig {
  id: string;
  name: string;
  enabled: boolean;
  transport: McpTransport;
  url: string;
  headers: Record<string, string>;
  timeoutMs: number;
  disabledTools: string[];
  cachedTools: McpToolDefinition[];
  lastSyncedAt: string | null;
  lastError: string | null;
}

export interface McpServerPublicDTO {
  id: string;
  name: string;
  enabled: boolean;
  transport: McpTransport;
  url: string;
  headers: McpHeaderPublicDTO[];
  timeoutMs: number;
  disabledTools: string[];
  cachedTools: McpToolDefinition[];
  lastSyncedAt: string | null;
  lastError: string | null;
}

export const McpSettingsUpdateSchema = z.object({
  servers: z
    .array(McpServerInputSchema)
    .max(30)
    .refine(
      (list) => new Set(list.map((s) => s.id.trim())).size === list.length,
      { message: 'MCP 服务 ID 不能重复' },
    ),
});
export type McpSettingsUpdateInput = z.infer<typeof McpSettingsUpdateSchema>;

export interface McpSettingsPublicDTO {
  servers: McpServerPublicDTO[];
}

export interface McpConnectionTestResultDTO {
  ok: boolean;
  latencyMs: number;
  resolvedTransport?: 'streamable-http' | 'sse';
  tools: McpToolDefinition[];
  error?: string;
}

export const ExportedMcpServerSchema = z.object({
  id: z.string().min(1).max(64),
  name: z.string().min(1).max(80),
  enabled: z.boolean().default(true),
  transport: McpTransportSchema.default('auto'),
  url: z.string().min(1).max(1000),
  headers: z.record(z.string(), z.string()).default({}),
  timeoutMs: z.number().int().min(1000).max(120_000).default(15_000),
  disabledTools: z.array(z.string()).default([]),
  cachedTools: z.array(McpToolDefinitionSchema).default([]),
});
export type ExportedMcpServer = z.infer<typeof ExportedMcpServerSchema>;

// ==========================================
// Full System Config Export / Import Bundle
// ==========================================

export const ExportedCharacterLoreSchema = z.object({
  identity: z.string().min(1).max(300),
  personality: z.array(z.string()).default([]),
  hobbies: z.array(z.string()).default([]),
  quirks: z.array(z.string()).default([]),
  catchphrases: z.array(z.string()).default([]),
  speakingStyle: z.string().min(1).max(300),
  favoriteTopics: z.array(z.string()).default([]),
  themeColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#3B9EFF'),
  accentColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#FFD166'),
  greetingHint: z.string().max(100).default(''),
  appearancePrompt: z.string().max(600).optional(),
});

export const ExportedPeerRelationSchema = z.object({
  characterSlug: z.string(),
  characterName: z.string(),
  impression: z.string(),
});

export const ExportedCharacterSchema = z.object({
  slug: z.string().min(1).max(60),
  name: z.string().min(1).max(30),
  lore: ExportedCharacterLoreSchema,
  voiceProvider: z.string().default('volcengine'),
  voiceId: z.string().min(1),
  expressions: z.record(z.string(), z.string()).default({}),
  peerRelations: z.array(ExportedPeerRelationSchema).default([]),
  modelOverride: CharacterModelOverrideSchema.nullable().default(null),
  isActive: z.boolean().default(true),
});
export type ExportedCharacter = z.infer<typeof ExportedCharacterSchema>;

export const ExportedChildConfigSchema = z.object({
  id: z.string().min(1).max(64),
  name: z.string().min(1).max(30),
  avatar: z.string().min(1).max(32).default('bear'),
  themeColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#F59E0B'),
  hiddenCharacterSlugs: z.array(z.string()).default([]),
  subtitleMode: SubtitleModeSchema.default('pinyin'),
  singleSessionReminderMin: z.number().int().min(5).max(120).default(20),
  dailyLimitMin: z.number().int().min(5).max(240).default(45),
  bedtimeStart: z.string().regex(/^\d{2}:\d{2}$/).default('21:00'),
  bedtimeEnd: z.string().regex(/^\d{2}:\d{2}$/).default('07:00'),
});
export type ExportedChildConfig = z.infer<typeof ExportedChildConfigSchema>;

export const BuddyConfigBundleSchema = z.object({
  schemaVersion: z.literal(1),
  exportedAt: z.string(),
  familyTimezone: z.string().min(1).max(100).optional(),
  modelSettings: ModelSettingsUpdateSchema.optional(),
  mcpSettings: z
    .object({
      servers: z.array(ExportedMcpServerSchema),
    })
    .optional(),
  characters: z.array(ExportedCharacterSchema).optional(),
  children: z.array(ExportedChildConfigSchema).optional(),
});
export type BuddyConfigBundle = z.infer<typeof BuddyConfigBundleSchema>;

export const ConfigImportOptionsSchema = z.object({
  importModelSettings: z.boolean().default(true),
  importMcpSettings: z.boolean().default(true),
  importCharacters: z.boolean().default(true),
  importChildren: z.boolean().default(true),
});
export type ConfigImportOptions = z.infer<typeof ConfigImportOptionsSchema>;

export const ConfigImportRequestSchema = z.object({
  bundle: BuddyConfigBundleSchema,
  options: ConfigImportOptionsSchema.default({
    importModelSettings: true,
    importMcpSettings: true,
    importCharacters: true,
    importChildren: true,
  }),
});
export type ConfigImportRequest = z.infer<typeof ConfigImportRequestSchema>;

export interface ConfigImportResultDTO {
  ok: true;
  importedModelSettings: boolean;
  importedMcpSettings: boolean;
  charactersUpdated: number;
  charactersCreated: number;
  childrenUpdated: number;
  childrenCreated: number;
}

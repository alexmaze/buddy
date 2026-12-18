import { z } from 'zod';
import { SubtitleModeSchema } from './child.js';
import { ExportedMcpServerSchema } from './mcp.js';
import {
  CharacterModelOverrideSchema,
  ModelSettingsUpdateSchema,
} from './modelConfig.js';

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
  greetingHints: z.array(z.string().max(100)).max(20).optional(),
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
  bedtimeStart: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/).default('21:00'),
  bedtimeEnd: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/).default('07:00'),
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

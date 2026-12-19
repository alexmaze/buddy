import { z } from 'zod';
import type { CharacterModelOverrideConfig } from './modelConfig.js';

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

export const BUILTIN_CHARACTER_SLUGS: ReadonlySet<string> = new Set([
  'doraemon',
  'mike-fox',
  'ultraman',
  'ha-xiao-lang',
]);

export function builtinAvatarUrl(slug: string, expression: CharacterExpression): string {
  return `/avatars/${slug}/${expression}.svg`;
}

export function builtinExpressions(slug: string): Record<CharacterExpression, string> {
  return Object.fromEntries(
    CharacterExpressionSchema.options.map((key) => [key, builtinAvatarUrl(slug, key)]),
  ) as Record<CharacterExpression, string>;
}

export const RelationshipStageSchema = z.enum(['first_meet', 'familiar', 'best_friend']);
export type RelationshipStage = z.infer<typeof RelationshipStageSchema>;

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
  /** Multiple candidate "today status" lines; one is picked per session so greetings vary. */
  greetingHints?: string[];
  appearancePrompt?: string;
}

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

export interface CharacterPublicDTO {
  invitation?: { previewToken?: string; id: string; question: string; action: string };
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

export interface CharacterVoicePreviewDTO {
  mode: 'volcengine' | 'browser_fallback';
  voiceId: string;
  text: string;
  audioBase64: string | null;
  mimeType: string | null;
}

import { z } from 'zod';

export const AgeGroupSchema = z.enum(['7yo', '2yo']);
export type AgeGroup = z.infer<typeof AgeGroupSchema>;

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

export interface ChildProfileDTO {
  id: string;
  name: string;
  ageGroup: AgeGroup;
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

export interface ParentDashboardDTO {
  child: ChildProfileDTO;
  emotionBarometer: DailyEmotionPoint[];
  recentSummaries: SessionSummaryDTO[];
  unresolvedAlertCount: number;
  aiMode: {
    llmMode: 'volcengine' | 'mock';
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

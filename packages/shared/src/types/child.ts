import { z } from 'zod';
import type { CharacterExpression, RelationshipStage } from './character.js';

export const SubtitleModeSchema = z.enum(['pinyin', 'hanzi', 'hidden']);
export type SubtitleMode = z.infer<typeof SubtitleModeSchema>;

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
  children: ChildProfileDTO[];
  familyTimezone: string;
  emotionBarometer: DailyEmotionPoint[];
  recentSummaries: SessionSummaryDTO[];
  recentSummariesHasMore: boolean;
  recentSummariesNextCursor: string | null;
  reviewQueue: { pending: number; failed: number };
  unresolvedAlertCount: number;
  unresolvedAlertsByChild: Record<string, number>;
  debugPanelEnabled: boolean;
  debugPanelAvailable: boolean;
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

export const CanvasPhaseSchema = z.enum(['thinking', 'drawing', 'done']);
export type CanvasPhase = z.infer<typeof CanvasPhaseSchema>;

export interface CanvasStateDTO {
  diagramId: string;
  title: string;
  status: 'generating' | 'ready' | 'failed';
  /** Fine-grained drawing stage shown in the canvas header while generating. */
  phase?: CanvasPhase;
  /** Cumulative output tokens of the canvas model (estimated while streaming, exact on finish). */
  outputTokens?: number;
  /** Whether `outputTokens` comes from the provider's real usage report. */
  tokensExact?: boolean;
  /** Epoch ms when drawing started, used for the elapsed-time readout. */
  startedAtMs?: number;
  htmlContent?: string;
  savedCardId?: string;
  errorMessage?: string;
}

export interface ExplorationCardSummaryDTO {
  id: string;
  childId: string;
  characterId: string;
  sessionId: string | null;
  title: string;
  summary: string;
  quizQuestion: string;
  createdAt: string;
}

export interface ExplorationCardDTO extends ExplorationCardSummaryDTO {
  htmlContent: string;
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
  cards: ExplorationCardSummaryDTO[];
  cardsTotal: number;
  hasMoreCards: boolean;
  nextCardsCursor: string | null;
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

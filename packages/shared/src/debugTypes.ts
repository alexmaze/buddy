import type { CharacterExpression, ModelSlotId, ModelThinkingLevel } from './types.js';

export type DebugTraceStatus = 'running' | 'done' | 'aborted' | 'error';

export type DebugTraceKind = 'llm' | 'voice_turn';

export interface DebugToolCallRecord {
  toolCallId: string;
  name: string;
  argumentsJson: string;
  resultPreview?: string;
  isError: boolean;
  startedAt: number;
  endedAt?: number;
  durationMs?: number;
}

export interface DebugMessageSummary {
  role: 'user' | 'assistant' | 'toolResult' | 'other';
  text: string;
  thinkingText?: string;
  toolCalls?: Array<{ id: string; name: string; argumentsJson: string }>;
  toolName?: string;
  isError?: boolean;
  timestamp?: number;
  estimatedTokens?: number;
}

export interface DebugContextSnapshot {
  systemPrompt: string;
  systemPromptTokens: number;
  contextWindow?: number;
  maxTokens?: number;
  historyBudgetTokens?: number;
  messageCountBeforePrune?: number;
  messageCountAfterPrune?: number;
  prunedCount?: number;
  compacted?: boolean;
  messages: DebugMessageSummary[];
}

export interface DebugUsageSnapshot {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  totalTokens: number;
}

export interface DebugVoiceMetrics {
  asrMode?: 'volcengine' | 'mock';
  asrMs?: number;
  asrText?: string;
  ttsMode?: 'volcengine' | 'mock';
  ttsFirstAudioMs?: number;
  ttsTotalMs?: number;
  ttsChunkCount: number;
  ttsTotalBytes: number;
  sentences: string[];
  bargeInAt?: number;
  e2eFirstAudioMs?: number;
}

export interface DebugTraceRecord {
  id: string;
  parentTurnId?: string;
  kind: DebugTraceKind;
  slotId: ModelSlotId;
  sessionId?: string;
  characterName?: string;
  providerName?: string;
  modelId?: string;
  mode?: 'volcengine' | 'live' | 'mock';
  thinkingLevel?: ModelThinkingLevel;
  status: DebugTraceStatus;
  startedAt: number;
  firstTokenAt?: number;
  endedAt?: number;
  ttftMs?: number;
  durationMs?: number;
  tokensPerSec?: number;
  userInputPreview?: string;
  thinkingText: string;
  rawOutputText: string;
  cleanOutputText?: string;
  detectedExpression?: CharacterExpression;
  stopReason?: string;
  errorMessage?: string;
  context?: DebugContextSnapshot;
  usage?: DebugUsageSnapshot;
  toolCalls: DebugToolCallRecord[];
  voice?: DebugVoiceMetrics;
}

export interface DebugTraceDeltaPayload {
  id: string;
  thinkingDelta?: string;
  textDelta?: string;
  firstTokenAt?: number;
  ttftMs?: number;
  tokensPerSec?: number;
  durationMs?: number;
}

export type DebugSseEvent =
  | { type: 'init'; traces: DebugTraceRecord[]; maxCapacity: number }
  | { type: 'trace.upsert'; trace: DebugTraceRecord }
  | { type: 'trace.delta'; delta: DebugTraceDeltaPayload }
  | { type: 'traces.cleared' };

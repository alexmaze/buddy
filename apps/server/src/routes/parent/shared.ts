import type { FastifyInstance, preHandlerHookHandler } from 'fastify';
import type {
  CharacterExpression,
  CharacterLore,
  ChildProfileDTO,
  ParentCharacterDTO,
  PeerRelation,
  RelationshipStage,
  SubtitleMode,
} from '@buddy/shared';
import { asc } from 'drizzle-orm';
import { z } from 'zod';
import type { ModelRuntimeResolver } from '../../agent/modelFactory.js';
import { safeJsonParse } from '../../agent/oneShotLlm.js';
import type { AppConfig } from '../../config.js';
import type { BuddyDB } from '../../db/client.js';
import type { DebugRuntimeController } from '../../debug/debugController.js';
import {
  charactersTable,
  childCharacterRelationsTable,
  childrenTable,
} from '../../db/schema.js';
import { getGuardrailStatus } from '../../services/guardrailService.js';
import { parseCharacterModelOverride } from '../../services/modelConfigService.js';

export interface ParentRouteContext {
  app: FastifyInstance;
  db: BuddyDB;
  config: AppConfig;
  modelResolver: ModelRuntimeResolver;
  forceMockAi: boolean;
  debugController?: DebugRuntimeController;
  pinGuard: { preHandler: preHandlerHookHandler };
}

export const BUILTIN_CHARACTER_SLUGS = new Set(['doraemon', 'mike-fox', 'ultraman']);

export const CharacterLoreInputSchema = z.object({
  identity: z.string().min(2).max(300),
  personality: z.array(z.string().min(1)).default([]),
  hobbies: z.array(z.string().min(1)).default([]),
  quirks: z.array(z.string().min(1)).default([]),
  catchphrases: z.array(z.string().min(1)).default([]),
  speakingStyle: z.string().min(2).max(300),
  favoriteTopics: z.array(z.string().min(1)).default([]),
  themeColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#3B9EFF'),
  accentColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#FFD166'),
  greetingHint: z.string().max(100).optional(),
  greetingHints: z.array(z.string().min(1).max(100)).max(20).optional(),
  appearancePrompt: z.string().max(600).optional(),
});

export const AvatarSvgDraftSchema = z.object({
  defs: z.string().max(20_000).optional(),
  baseBehind: z.string().min(10).max(40_000),
  baseFront: z.string().max(20_000).optional(),
  expressions: z.object({
    idle: z.string().min(1).max(20_000),
    listening: z.string().min(1).max(20_000),
    thinking: z.string().min(1).max(20_000),
    happy: z.string().min(1).max(20_000),
    surprised: z.string().min(1).max(20_000),
    comforting: z.string().min(1).max(20_000),
    sleepy: z.string().min(1).max(20_000),
  }),
  summary: z.string().max(120).optional(),
});

export function parseHiddenCharacterIds(raw: string | null | undefined): string[] {
  const parsed = safeJsonParse<unknown>(raw, []);
  return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
}

export function toChildProfileDTO(
  db: BuddyDB,
  row: typeof childrenTable.$inferSelect,
): ChildProfileDTO {
  const guardrail = getGuardrailStatus(db, row.id);
  return {
    id: row.id,
    name: row.name,
    avatar: row.avatar || 'bear',
    themeColor: row.themeColor || '#F59E0B',
    hasPin: Boolean(row.pinHash),
    hiddenCharacterIds: parseHiddenCharacterIds(row.hiddenCharacterIdsJson),
    subtitleMode: row.subtitleMode as SubtitleMode,
    singleSessionReminderMin: row.singleSessionReminderMin,
    dailyLimitMin: row.dailyLimitMin,
    bedtimeStart: row.bedtimeStart,
    bedtimeEnd: row.bedtimeEnd,
    tempExtensionUntil: row.tempExtensionUntil,
    todayUsedSeconds: guardrail.todayUsedSeconds,
  };
}

export function resolveChildIdOrDefault(db: BuddyDB, requested?: string): string {
  if (requested) return requested;
  const first = db
    .select({ id: childrenTable.id })
    .from(childrenTable)
    .orderBy(asc(childrenTable.createdAt))
    .get();
  return first?.id ?? 'child_dabao';
}

export function mapCharacterRow(
  ch: typeof charactersTable.$inferSelect,
  rel?: typeof childCharacterRelationsTable.$inferSelect,
  visibleForChild = true,
): ParentCharacterDTO {
  return {
    id: ch.id,
    slug: ch.slug,
    name: ch.name,
    lore: safeJsonParse<CharacterLore>(ch.loreJson, {
      identity: '',
      personality: [],
      hobbies: [],
      quirks: [],
      catchphrases: [],
      speakingStyle: '',
      favoriteTopics: [],
      themeColor: '#3B9EFF',
      accentColor: '#FFD166',
      greetingHint: '',
      greetingHints: [],
    }),
    voiceProvider: ch.voiceProvider,
    voiceId: ch.voiceId,
    expressions: safeJsonParse<Record<CharacterExpression, string>>(
      ch.expressionsJson,
      {} as Record<CharacterExpression, string>,
    ),
    peerRelations: safeJsonParse<PeerRelation[]>(ch.peerRelationsJson, []),
    modelOverride: parseCharacterModelOverride(ch.modelOverrideJson),
    isActive: ch.isActive,
    visibleForChild,
    hasMet: rel?.hasMet ?? false,
    relationshipStage: (rel?.relationshipStage as RelationshipStage | undefined) ?? 'first_meet',
    sessionCount: rel?.sessionCount ?? 0,
    createdAt: ch.createdAt,
  };
}

import type { FastifyInstance } from 'fastify';
import type {
  CharacterArchiveDTO,
  CharacterExpression,
  CharacterLore,
  CharacterPublicDTO,
  ChildProfileDTO,
  ExplorationCardDTO,
  RelationshipStage,
  SubtitleMode,
} from '@buddy/shared';
import { SubtitleModeSchema } from '@buddy/shared';
import { and, asc, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import type { BuddyDB } from '../db/client.js';
import { charactersTable, childrenTable, explorationCardsTable } from '../db/schema.js';
import { verifySecret } from '../db/seed.js';
import { requireFamilyAuth } from '../services/authService.js';
import { getGuardrailStatus } from '../services/guardrailService.js';
import { getOrCreateRelation, parseMemory } from '../services/memoryService.js';

function parseHiddenCharacterIds(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function registerChildRoutes(app: FastifyInstance, db: BuddyDB, config: AppConfig): void {
  const auth = { preHandler: requireFamilyAuth(config) };

  app.get('/api/children', auth, async () => {
    const rows = db.select().from(childrenTable).orderBy(asc(childrenTable.createdAt)).all();
    const list: ChildProfileDTO[] = rows.map((c) => {
      const status = getGuardrailStatus(db, c.id);
      return {
        id: c.id,
        name: c.name,
        avatar: c.avatar || 'bear',
        themeColor: c.themeColor || '#F59E0B',
        hasPin: Boolean(c.pinHash),
        hiddenCharacterIds: parseHiddenCharacterIds(c.hiddenCharacterIdsJson),
        subtitleMode: c.subtitleMode as SubtitleMode,
        singleSessionReminderMin: c.singleSessionReminderMin,
        dailyLimitMin: c.dailyLimitMin,
        bedtimeStart: c.bedtimeStart,
        bedtimeEnd: c.bedtimeEnd,
        tempExtensionUntil: c.tempExtensionUntil,
        todayUsedSeconds: status.todayUsedSeconds,
      };
    });
    return { children: list };
  });

  app.post('/api/children/:childId/verify-pin', auth, async (request, reply) => {
    const { childId } = request.params as { childId: string };
    const body = z
      .object({ pin: z.string().regex(/^\d{4}$/, 'PIN 码必须是 4 位数字') })
      .safeParse(request.body ?? {});
    if (!body.success) {
      return reply.status(400).send({ error: 'INVALID_PAYLOAD', message: '请输入 4 位数字 PIN 码' });
    }

    const child = db.select().from(childrenTable).where(eq(childrenTable.id, childId)).get();
    if (!child) {
      return reply.status(404).send({ error: 'CHILD_NOT_FOUND', message: '未找到该孩子档案' });
    }

    if (!child.pinHash) {
      return { ok: true };
    }

    if (!verifySecret(body.data.pin, child.pinHash)) {
      return reply.status(401).send({ error: 'INVALID_CHILD_PIN', message: 'PIN 码不正确，请重试' });
    }

    return { ok: true };
  });

  app.patch('/api/children/:childId/subtitle-mode', auth, async (request, reply) => {
    const { childId } = request.params as { childId: string };
    const body = z.object({ subtitleMode: SubtitleModeSchema }).safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: 'INVALID_PAYLOAD' });

    db.update(childrenTable)
      .set({ subtitleMode: body.data.subtitleMode })
      .where(eq(childrenTable.id, childId))
      .run();

    return { ok: true, subtitleMode: body.data.subtitleMode };
  });

  app.get('/api/children/:childId/characters', auth, async (request, reply) => {
    const { childId } = request.params as { childId: string };
    const childRow = db.select().from(childrenTable).where(eq(childrenTable.id, childId)).get();
    if (!childRow) {
      return reply.status(404).send({ error: 'CHILD_NOT_FOUND' });
    }
    const hiddenSet = new Set(parseHiddenCharacterIds(childRow.hiddenCharacterIdsJson));

    const chars = db
      .select()
      .from(charactersTable)
      .where(eq(charactersTable.isActive, true))
      .orderBy(asc(charactersTable.createdAt))
      .all()
      .filter((ch) => !hiddenSet.has(ch.id));

    const result: CharacterPublicDTO[] = chars.map((ch) => {
      const lore = JSON.parse(ch.loreJson) as CharacterLore;
      const expressions = JSON.parse(ch.expressionsJson) as Record<CharacterExpression, string>;
      const rel = getOrCreateRelation(db, childId, ch.id, lore.greetingHint);
      const mem = parseMemory(rel.memoryJson);

      return {
        id: ch.id,
        slug: ch.slug,
        name: ch.name,
        lore,
        voiceProvider: ch.voiceProvider,
        voiceId: ch.voiceId,
        expressions,
        hasMet: rel.hasMet,
        todayStatus: rel.todayStatus,
        recentHighlights: mem.recentHighlights,
        exploredTopics: mem.exploredTopics,
      };
    });

    const guardrails = getGuardrailStatus(db, childId);
    return { characters: result, guardrails };
  });

  /**
   * Phase 1b: Strictly isolated (child × character) exploration cards & shared highlights archive.
   */
  app.get('/api/children/:childId/characters/:characterId/archive', auth, async (request, reply) => {
    const { childId, characterId } = request.params as { childId: string; characterId: string };
    const ch = db.select().from(charactersTable).where(eq(charactersTable.id, characterId)).get();
    if (!ch) return reply.status(404).send({ error: 'CHARACTER_NOT_FOUND' });

    const lore = JSON.parse(ch.loreJson) as CharacterLore;
    const rel = getOrCreateRelation(db, childId, characterId, lore.greetingHint);
    const mem = parseMemory(rel.memoryJson);

    const cardRows = db
      .select()
      .from(explorationCardsTable)
      .where(
        and(
          eq(explorationCardsTable.childId, childId),
          eq(explorationCardsTable.characterId, characterId),
        ),
      )
      .orderBy(desc(explorationCardsTable.createdAt))
      .all();

    const cards: ExplorationCardDTO[] = cardRows.map((c) => ({
      id: c.id,
      childId: c.childId,
      characterId: c.characterId,
      sessionId: c.sessionId,
      title: c.title,
      summary: c.summary,
      quizQuestion: c.quizQuestion,
      htmlContent: c.htmlContent,
      createdAt: c.createdAt,
    }));

    const archive: CharacterArchiveDTO = {
      childId,
      characterId,
      characterName: ch.name,
      relationshipStage: rel.relationshipStage as RelationshipStage,
      hasMet: rel.hasMet,
      childPreferredName: rel.childPreferredName,
      highlights: mem.recentHighlights,
      promises: mem.promises,
      exploredTopics: mem.exploredTopics,
      cards,
    };

    return { archive };
  });

  app.delete('/api/children/:childId/cards/:cardId', auth, async (request) => {
    const { childId, cardId } = request.params as { childId: string; cardId: string };
    db.delete(explorationCardsTable)
      .where(
        and(eq(explorationCardsTable.id, cardId), eq(explorationCardsTable.childId, childId)),
      )
      .run();
    return { ok: true };
  });
}

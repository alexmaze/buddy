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
import { and, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import type { BuddyDB } from '../db/client.js';
import { charactersTable, childrenTable, explorationCardsTable } from '../db/schema.js';
import { requireFamilyAuth } from '../services/authService.js';
import { getGuardrailStatus } from '../services/guardrailService.js';
import { getOrCreateRelation, parseMemory } from '../services/memoryService.js';

export function registerChildRoutes(app: FastifyInstance, db: BuddyDB, config: AppConfig): void {
  const auth = { preHandler: requireFamilyAuth(config) };

  app.get('/api/children', auth, async () => {
    const rows = db.select().from(childrenTable).all();
    const list: ChildProfileDTO[] = rows.map((c) => {
      const status = getGuardrailStatus(db, c.id);
      return {
        id: c.id,
        name: c.name,
        ageGroup: c.ageGroup as '7yo' | '2yo',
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

  app.get('/api/children/:childId/characters', auth, async (request) => {
    const { childId } = request.params as { childId: string };
    const chars = db
      .select()
      .from(charactersTable)
      .where(eq(charactersTable.isActive, true))
      .all();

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

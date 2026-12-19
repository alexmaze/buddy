import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import type {
  CharacterArchiveDTO,
  CharacterExpression,
  CharacterLore,
  CharacterPublicDTO,
  ChildProfileDTO,
  ExplorationCardDTO,
  ExplorationCardSummaryDTO,
  RelationshipStage,
  SubtitleMode,
} from '@buddy/shared';
import { SubtitleModeSchema } from '@buddy/shared';
import { and, asc, count, desc, eq, lt, or } from 'drizzle-orm';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import type { BuddyDB } from '../db/client.js';
import { charactersTable, childrenTable, explorationCardsTable } from '../db/schema.js';
import { verifySecret } from '../db/seed.js';
import { childAccess, hiddenCharacterIds, selectProfile } from '../services/accessPolicy.js';
import { requireFamilyAuth, attemptLimit, familySession } from '../services/authService.js';
import { selectOpening } from '../services/openings/selection.js';
import { resumeSafety } from '../services/safetyRouting.js';
import { getGuardrailStatus } from '../services/guardrailService.js';
import {
  collectGreetingHints,
  getOrCreateRelation,
  parseMemory,
} from '../services/memoryService.js';
import { decodeCursor, encodeCursor, parseLimit } from './pagination.js';

export function registerChildRoutes(app: FastifyInstance, db: BuddyDB, config: AppConfig): void {
  const family = requireFamilyAuth(db, config);
  const auth = {
    preHandler: async (request: FastifyRequest, reply: FastifyReply) => {
      const { childId, characterId, cardId } = request.params as {
        childId: string;
        characterId?: string;
        cardId?: string;
      };
      const target = cardId
        ? db
            .select({ id: explorationCardsTable.characterId })
            .from(explorationCardsTable)
            .where(
              and(eq(explorationCardsTable.childId, childId), eq(explorationCardsTable.id, cardId)),
            )
            .get()?.id
        : characterId;
      const error = childAccess(db, config, request, childId, target);
      if (error)
        return reply
          .status(
            error === 'FAMILY_AUTH_REQUIRED' ? 401 : error === 'CHILD_PIN_REQUIRED' ? 403 : 404,
          )
          .send({ error });
    },
  };

  app.get('/api/children', { preHandler: family }, async () => {
    const rows = db.select().from(childrenTable).orderBy(asc(childrenTable.createdAt)).all();
    const list: ChildProfileDTO[] = rows.map((c) => {
      const status = getGuardrailStatus(db, c.id);
      return {
        id: c.id,
        name: c.name,
        avatar: c.avatar || 'bear',
        themeColor: c.themeColor || '#F59E0B',
        hasPin: Boolean(c.pinHash),
        hiddenCharacterIds: hiddenCharacterIds(c.hiddenCharacterIdsJson),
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

  app.post(
    '/api/children/:childId/verify-pin',
    { preHandler: [family, attemptLimit(12)] },
    async (request, reply) => {
      const { childId } = request.params as { childId: string };
      const body = z
        .object({ pin: z.string().regex(/^\d{4}$/, 'PIN 码必须是 4 位数字') })
        .safeParse(request.body ?? {});
      if (!body.success) {
        return reply
          .status(400)
          .send({ error: 'INVALID_PAYLOAD', message: '请输入 4 位数字 PIN 码' });
      }

      const child = db.select().from(childrenTable).where(eq(childrenTable.id, childId)).get();
      if (!child) {
        return reply.status(404).send({ error: 'CHILD_NOT_FOUND', message: '未找到该孩子档案' });
      }

      if (child.pinHash && !verifySecret(body.data.pin, child.pinHash)) {
        return reply
          .status(401)
          .send({ error: 'INVALID_CHILD_PIN', message: 'PIN 码不正确，请重试' });
      }

      selectProfile(db, familySession(db, config, request)!.id, childId);
      return { ok: true };
    },
  );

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
    // Switching to an unprotected profile also revokes the previous grant.
    const owner = familySession(db, config, request)!.id;
    selectProfile(db, owner, childId);
    const hiddenSet = new Set(hiddenCharacterIds(childRow.hiddenCharacterIdsJson));

    const chars = db
      .select()
      .from(charactersTable)
      .where(eq(charactersTable.isActive, true))
      .orderBy(asc(charactersTable.createdAt))
      .all()
      .filter((ch) => !hiddenSet.has(ch.id));

    const guardrails = getGuardrailStatus(db, childId);
    const result: CharacterPublicDTO[] = chars.map((ch) => {
      const lore = JSON.parse(ch.loreJson) as CharacterLore;
      const expressions = JSON.parse(ch.expressionsJson) as Record<CharacterExpression, string>;
      const rel = getOrCreateRelation(
        db,
        childId,
        ch.id,
        lore.greetingHint,
        collectGreetingHints(lore),
      );
      const mem = parseMemory(rel.memoryJson);
      const resting = guardrails.bedtimeActive || guardrails.dailyLimitReached;
      const preview =
        resting || resumeSafety(db, childId, ch.id)
          ? undefined
          : selectOpening(db, {
              owner,
              child: childId,
              partner: ch,
              hasMet: rel.hasMet,
              memory: mem,
              status: rel.todayStatus,
            });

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
        invitation: preview
          ? {
              id: preview.item.id,
              question: preview.item.question,
              action: preview.item.action,
              previewToken: preview.previewToken,
            }
          : { id: '', question: resting ? '到休息时间啦' : '我在这里', action: '去看看' },
        recentHighlights: mem.recentHighlights,
        exploredTopics: mem.exploredTopics,
      };
    });

    return { characters: result, guardrails };
  });

  /**
   * Phase 1b: Strictly isolated (child × character) exploration cards & shared highlights archive.
   * Cards are paginated by (createdAt DESC, id DESC) and omit htmlContent to keep list payloads small.
   */
  app.get(
    '/api/children/:childId/characters/:characterId/archive',
    auth,
    async (request, reply) => {
      const { childId, characterId } = request.params as { childId: string; characterId: string };
      const query = (request.query as { limit?: string; cursor?: string }) ?? {};
      const limit = parseLimit(query.limit, 12, 50);
      const cursor = decodeCursor(query.cursor);

      const ch = db.select().from(charactersTable).where(eq(charactersTable.id, characterId)).get();
      if (!ch) return reply.status(404).send({ error: 'CHARACTER_NOT_FOUND' });

      const lore = JSON.parse(ch.loreJson) as CharacterLore;
      const rel = getOrCreateRelation(
        db,
        childId,
        characterId,
        lore.greetingHint,
        collectGreetingHints(lore),
      );
      const mem = parseMemory(rel.memoryJson);

      const baseCond = and(
        eq(explorationCardsTable.childId, childId),
        eq(explorationCardsTable.characterId, characterId),
      );

      const totalRow = db
        .select({ value: count() })
        .from(explorationCardsTable)
        .where(baseCond)
        .get();
      const cardsTotal = totalRow?.value ?? 0;

      const whereCond = cursor
        ? and(
            baseCond,
            or(
              lt(explorationCardsTable.createdAt, cursor.ts),
              and(
                eq(explorationCardsTable.createdAt, cursor.ts),
                lt(explorationCardsTable.id, cursor.id),
              ),
            ),
          )
        : baseCond;

      const cardRows = db
        .select({
          id: explorationCardsTable.id,
          childId: explorationCardsTable.childId,
          characterId: explorationCardsTable.characterId,
          sessionId: explorationCardsTable.sessionId,
          title: explorationCardsTable.title,
          summary: explorationCardsTable.summary,
          quizQuestion: explorationCardsTable.quizQuestion,
          createdAt: explorationCardsTable.createdAt,
        })
        .from(explorationCardsTable)
        .where(whereCond)
        .orderBy(desc(explorationCardsTable.createdAt), desc(explorationCardsTable.id))
        .limit(limit + 1)
        .all();

      const hasMoreCards = cardRows.length > limit;
      const pageRows = hasMoreCards ? cardRows.slice(0, limit) : cardRows;
      const lastRow = pageRows[pageRows.length - 1];
      const nextCardsCursor =
        hasMoreCards && lastRow ? encodeCursor(lastRow.createdAt, lastRow.id) : null;

      const cards: ExplorationCardSummaryDTO[] = pageRows.map((c) => ({
        id: c.id,
        childId: c.childId,
        characterId: c.characterId,
        sessionId: c.sessionId,
        title: c.title,
        summary: c.summary,
        quizQuestion: c.quizQuestion,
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
        cardsTotal,
        hasMoreCards,
        nextCardsCursor,
      };

      return { archive };
    },
  );

  /**
   * Fetch full detail (including htmlContent) for a single exploration card.
   */
  app.get('/api/children/:childId/cards/:cardId', auth, async (request, reply) => {
    const { childId, cardId } = request.params as { childId: string; cardId: string };
    const row = db
      .select()
      .from(explorationCardsTable)
      .where(and(eq(explorationCardsTable.id, cardId), eq(explorationCardsTable.childId, childId)))
      .get();

    if (!row) {
      return reply.status(404).send({ error: 'CARD_NOT_FOUND' });
    }

    const card: ExplorationCardDTO = {
      id: row.id,
      childId: row.childId,
      characterId: row.characterId,
      sessionId: row.sessionId,
      title: row.title,
      summary: row.summary,
      quizQuestion: row.quizQuestion,
      htmlContent: row.htmlContent,
      createdAt: row.createdAt,
    };

    return { card };
  });

  app.delete('/api/children/:childId/cards/:cardId', auth, async (request) => {
    const { childId, cardId } = request.params as { childId: string; cardId: string };
    db.delete(explorationCardsTable)
      .where(and(eq(explorationCardsTable.id, cardId), eq(explorationCardsTable.childId, childId)))
      .run();
    return { ok: true };
  });
}

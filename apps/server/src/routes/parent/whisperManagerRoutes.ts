import { WhisperScopeSchema, WhisperStatusSchema } from '@buddy/shared';
import { eq } from 'drizzle-orm';
import { charactersTable } from '../../db/schema.js';
import { z } from 'zod';
import {
  clearManagerMessages,
  listManagerMessagesPage,
  runManagerChatTurn,
} from '../../agent/managerAgent.js';
import {
  createWhisper,
  deleteWhisper,
  listWhispersPageForChild,
  updateWhisper,
} from '../../services/whisperService.js';
import { type ParentRouteContext, resolveChildIdOrDefault } from './shared.js';

export function registerParentWhisperAndManagerRoutes(ctx: ParentRouteContext): void {
  const { app, db, modelResolver, pinGuard } = ctx;

  // Character Manager AI (strictly isolated from character memory)
  app.get('/api/parent/manager/messages', pinGuard, async (request) => {
    const query = (request.query as { childId?: string; limit?: string; before?: string }) ?? {};
    const childId = resolveChildIdOrDefault(db, query.childId);
    return listManagerMessagesPage(db, childId, {
      limit: query.limit,
      before: query.before,
    });
  });

  app.post('/api/parent/manager/chat', pinGuard, async (request, reply) => {
    const body = z
      .object({
        childId: z.string().min(1).optional(),
        message: z.string().min(1).max(2000),
      })
      .safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: 'INVALID_PAYLOAD' });

    const childId = resolveChildIdOrDefault(db, body.data.childId);
    const managerRuntime = modelResolver.resolve('manager');
    const compactorRuntime = modelResolver.resolve('post_session');
    const turn = await runManagerChatTurn(
      db,
      managerRuntime,
      childId,
      body.data.message,
      compactorRuntime,
    );
    return turn;
  });

  app.delete('/api/parent/manager/messages', pinGuard, async (request) => {
    const query = request.query as { childId?: string };
    const childId = resolveChildIdOrDefault(db, query.childId);
    clearManagerMessages(db, childId);
    return { ok: true };
  });

  // Whispers Board
  app.get('/api/parent/whispers', pinGuard, async (request) => {
    const query =
      (request.query as {
        childId?: string;
        status?: string;
        limit?: string;
        cursor?: string;
      }) ?? {};
    const childId = resolveChildIdOrDefault(db, query.childId);
    return listWhispersPageForChild(db, childId, {
      status: query.status,
      limit: query.limit,
      cursor: query.cursor,
    });
  });

  app.post('/api/parent/whispers', pinGuard, async (request, reply) => {
    const body = z
      .object({
        childId: z.string().min(1).optional(),
        scope: WhisperScopeSchema.default('global'),
        characterId: z.string().nullable().optional(),
        goal: z.string().min(2).max(500),
        expiresAt: z.string().nullable().optional(),
      })
      .safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: 'INVALID_PAYLOAD' });

    if (body.data.scope === 'character' && (!body.data.characterId ||
      !db.select().from(charactersTable).where(eq(charactersTable.id, body.data.characterId)).get())) {
      return reply.status(400).send({ error: 'CHARACTER_REQUIRED' });
    }
    const whisper = createWhisper(db, {
      ...body.data,
      childId: resolveChildIdOrDefault(db, body.data.childId),
    });
    return { whisper };
  });

  app.patch('/api/parent/whispers/:whisperId', pinGuard, async (request, reply) => {
    const { whisperId } = request.params as { whisperId: string };
    const body = z
      .object({
        goal: z.string().min(2).max(500).optional(),
        status: WhisperStatusSchema.optional(),
        expiresAt: z.string().nullable().optional(),
      })
      .safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: 'INVALID_PAYLOAD' });

    const whisper = updateWhisper(db, whisperId, body.data);
    if (!whisper) return reply.status(404).send({ error: 'NOT_FOUND' });
    return { whisper };
  });

  app.delete('/api/parent/whispers/:whisperId', pinGuard, async (request) => {
    const { whisperId } = request.params as { whisperId: string };
    deleteWhisper(db, whisperId);
    return { ok: true };
  });
}

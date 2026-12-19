import type { OpeningReview } from '@buddy/shared';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { charactersTable } from '../../db/schema.js';
import { settings, settingsKey, version } from '../../services/openings/catalog.js';
import type { ParentRouteContext } from './shared.js';

const change = z.union([
  z
    .object({
      settings: z
        .object({ rotation: z.boolean(), generation: z.boolean(), continuation: z.boolean() })
        .strict(),
    })
    .strict(),
  z.object({ id: z.string().min(1).max(80), status: z.enum(['approved', 'rejected']) }).strict(),
]);
export function registerOpeningRoutes({ app, db, pinGuard }: ParentRouteContext) {
  function review(): OpeningReview {
    const active = db
      .select()
      .from(charactersTable)
      .all()
      .filter((ch) => ch.isActive);
    const drafts = active.flatMap((ch) =>
      db.all<OpeningReview['drafts'][number]>(sql`
      SELECT id,${ch.name} AS character,question,opening,reply,activity,status FROM opening_candidates
      WHERE character_id=${ch.id} AND version=${version(ch)} AND expires_at>${Date.now()}
      AND status IN ('pending','approved') ORDER BY created_at DESC`),
    );
    const jobs = db.all<
      OpeningReview['jobs'][number]
    >(sql`SELECT c.name AS character,j.status,j.accepted,j.tokens,j.input_tokens AS inputTokens,j.created_at AS createdAt
      FROM opening_jobs j JOIN characters c ON c.id=j.character_id ORDER BY j.created_at DESC LIMIT 12`);
    return { settings: settings(db), drafts, jobs };
  }
  app.get('/api/parent/openings', pinGuard, async () => review());
  app.post('/api/parent/openings', pinGuard, async (request, reply) => {
    const result = change.safeParse(request.body);
    if (!result.success) return reply.status(400).send({ error: 'INVALID_PAYLOAD' });
    const data = result.data;
    if ('settings' in data) {
      const previous = settings(db);
      db.run(sql`INSERT INTO app_config(key,value,updated_at) VALUES(${settingsKey},${JSON.stringify(data.settings)},${new Date().toISOString()})
        ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at`);
      if (
        previous.rotation !== data.settings.rotation ||
        previous.continuation !== data.settings.continuation
      )
        db.run(sql`DELETE FROM opening_exposures WHERE session_id IS NULL`);
    } else {
      const item = review().drafts.find((d) => d.id === data.id);
      if (!item || item.status === data.status)
        return reply.status(409).send({ error: 'DRAFT_CHANGED', message: '这条开场已更新，请刷新。' });
      db.run(sql`UPDATE opening_candidates SET status=${data.status} WHERE id=${item.id}`);
      if (data.status === 'rejected')
        db.run(sql`DELETE FROM opening_exposures WHERE candidate=${item.id} AND shown_at IS NULL`);
    }
    return review();
  });
}

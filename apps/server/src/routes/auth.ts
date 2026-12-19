import type { FastifyInstance } from 'fastify';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import type { BuddyDB } from '../db/client.js';
import type { DebugRuntimeController } from '../debug/debugController.js';
import { appConfigTable, familySessionsTable } from '../db/schema.js';
import { verifySecret } from '../db/seed.js';
import {
  FAMILY_COOKIE_NAME,
  issueFamilyToken,
  issueParentPinToken,
  requireFamilyAuth,
  familySession,
  FAMILY_TTL,
  attemptLimit,
  parentSecret,
} from '../services/authService.js';

export function registerAuthRoutes(
  app: FastifyInstance,
  db: BuddyDB,
  config: AppConfig,
  debugController?: DebugRuntimeController,
): void {
  app.get('/api/auth/me', async (request) => {
    const authenticated = Boolean(familySession(db, config, request));
    return {
      authenticated,
      debugPanelEnabled: Boolean(debugController?.isEnabled()),
    };
  });

  app.post('/api/auth/login', { preHandler: attemptLimit(12) }, async (request, reply) => {
    const body = z.object({ password: z.string().min(1) }).safeParse(request.body);
    if (!body.success) {
      return reply.status(400).send({ error: 'INVALID_PAYLOAD' });
    }

    const row = db
      .select()
      .from(appConfigTable)
      .where(eq(appConfigTable.key, 'family_password_hash'))
      .get();

    if (!row || !verifySecret(body.data.password, row.value)) {
      return reply.status(401).send({ error: 'INVALID_PASSWORD' });
    }

    const token = issueFamilyToken(db, config);
    reply.setCookie(FAMILY_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: config.nodeEnv === 'production',
      path: '/',
      maxAge: FAMILY_TTL,
    });

    return { ok: true };
  });

  app.post('/api/auth/logout', async (request, reply) => {
    const session = familySession(db, config, request);
    if (session) db.delete(familySessionsTable).where(eq(familySessionsTable.id, session.id)).run();
    reply.clearCookie(FAMILY_COOKIE_NAME, { path: '/' });
    return { ok: true };
  });

  app.post(
    '/api/auth/parent-pin',
    { preHandler: [requireFamilyAuth(db, config), attemptLimit(12)] },
    async (request, reply) => {
      const body = z.object({ pin: z.string().min(4).max(8) }).safeParse(request.body);
      if (!body.success) {
        return reply.status(400).send({ error: 'INVALID_PIN_FORMAT' });
      }

      const row = db
        .select()
        .from(appConfigTable)
        .where(eq(appConfigTable.key, 'parent_pin_hash'))
        .get();

      if (!row || !verifySecret(body.data.pin, row.value)) {
        return reply.status(403).send({ error: 'INVALID_PIN' });
      }

      const pinToken = issueParentPinToken(
        parentSecret(db, config, familySession(db, config, request)!.id),
      );
      return { ok: true, pinToken };
    },
  );
}

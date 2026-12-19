import { eq, lte } from 'drizzle-orm';
import type { BuddyDB } from '../db/client.js';
import { appConfigTable, familySessionsTable } from '../db/schema.js';
import crypto from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { AppConfig } from '../config.js';

export const FAMILY_COOKIE_NAME = 'buddy_family_session';
export const PARENT_PIN_HEADER = 'x-parent-pin-token';
export const PARENT_PIN_REFRESH_HEADER = 'x-parent-pin-token-refresh';
export const PARENT_PIN_TTL_MS = 1000 * 60 * 30; // 30 min idle PIN session (sliding)

function signPayload(payload: string, secret: string): string {
  const sig = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifySignedToken(token: string | undefined, secret: string): string | null {
  if (!token) return null;
  const idx = token.lastIndexOf('.');
  if (idx === -1) return null;
  const payload = token.slice(0, idx);
  const sig = token.slice(idx + 1);
  const expected = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expBuf)) return null;
  return payload;
}

export const FAMILY_TTL = 90 * 86400;
export const CHILD_TTL_MS = 30 * 60_000;

function sessionId(config: AppConfig, token: string): string {
  return crypto.createHmac('sha256', config.sessionSecret).update(token).digest('hex');
}

export function issueFamilyToken(db: BuddyDB, config: AppConfig): string {
  const token = crypto.randomBytes(32).toString('base64url');
  db.delete(familySessionsTable).where(lte(familySessionsTable.expiresAt, Date.now())).run();
  db.insert(familySessionsTable)
    .values({
      id: sessionId(config, token),
      expiresAt: Date.now() + FAMILY_TTL * 1000,
    })
    .run();
  return token;
}

export function familySession(db: BuddyDB, config: AppConfig, request: FastifyRequest) {
  const token = request.cookies?.[FAMILY_COOKIE_NAME];
  if (!token) return null;
  const row = db
    .select()
    .from(familySessionsTable)
    .where(eq(familySessionsTable.id, sessionId(config, token)))
    .get();
  return row && row.expiresAt > Date.now() ? row : null;
}

// Bind the PIN grant to both the current device login and the current PIN revision.
export function parentSecret(db: BuddyDB, config: AppConfig, id: string): string {
  const pin = db
    .select()
    .from(appConfigTable)
    .where(eq(appConfigTable.key, 'parent_pin_hash'))
    .get();
  if (!pin) throw new Error('缺少家长凭据');
  return crypto
    .createHmac('sha256', config.sessionSecret)
    .update(id)
    .update(pin.value)
    .digest('hex');
}

export function hasParentGrant(db: BuddyDB, config: AppConfig, request: FastifyRequest): boolean {
  const session = familySession(db, config, request);
  const token = request.headers[PARENT_PIN_HEADER];
  return (
    !!session &&
    typeof token === 'string' &&
    verifyParentPinToken(token, parentSecret(db, config, session.id))
  );
}

export function issueParentPinToken(secret: string, ttlMs = PARENT_PIN_TTL_MS): string {
  const exp = Date.now() + ttlMs;
  const payload = Buffer.from(JSON.stringify({ scope: 'parent_pin', exp })).toString('base64url');
  return signPayload(payload, secret);
}

export function verifyParentPinToken(token: string | undefined, secret: string): boolean {
  const payload = verifySignedToken(token, secret);
  if (!payload) return false;
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf-8')) as {
      scope?: string;
      exp?: number;
    };
    return (
      parsed.scope === 'parent_pin' && typeof parsed.exp === 'number' && parsed.exp > Date.now()
    );
  } catch {
    return false;
  }
}

export function requireFamilyAuth(db: BuddyDB, config: AppConfig) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    if (!familySession(db, config, request)) {
      return reply.status(401).send({ error: 'FAMILY_AUTH_REQUIRED' });
    }
  };
}

export function requireParentPin(db: BuddyDB, config: AppConfig, refresh = true) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    const session = familySession(db, config, request);
    if (!session) return reply.status(401).send({ error: 'FAMILY_AUTH_REQUIRED' });
    const pinToken = request.headers[PARENT_PIN_HEADER];
    const secret = parentSecret(db, config, session.id);
    if (typeof pinToken !== 'string' || !verifyParentPinToken(pinToken, secret)) {
      return reply.status(403).send({ error: 'PARENT_PIN_REQUIRED' });
    }
    if (refresh) reply.header(PARENT_PIN_REFRESH_HEADER, issueParentPinToken(secret));
  };
}

// Bound the work performed by synchronous password verification on this single server.
export function attemptLimit(maxAttempts: number) {
  const windows = new Map<string, { count: number; until: number }>();
  return async (request: FastifyRequest, reply: FastifyReply) => {
    const now = Date.now();
    const key = request.ip;
    let entry = windows.get(key);
    if (!entry || entry.until <= now) {
      if (windows.size >= 1024) windows.delete(windows.keys().next().value!);
      entry = { count: 0, until: now + 60_000 };
      windows.set(key, entry);
    }
    if (++entry.count > maxAttempts) {
      return reply
        .header('Retry-After', Math.ceil((entry.until - now) / 1000))
        .status(429)
        .send({ error: 'TOO_MANY_ATTEMPTS', message: '尝试次数较多，请稍后再试' });
    }
  };
}

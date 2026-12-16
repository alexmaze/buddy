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

export function issueFamilyToken(secret: string): string {
  const exp = Date.now() + 1000 * 60 * 60 * 24 * 90; // 90 days persistent on iPad
  const payload = Buffer.from(JSON.stringify({ scope: 'family', exp })).toString('base64url');
  return signPayload(payload, secret);
}

export function verifyFamilyToken(token: string | undefined, secret: string): boolean {
  const payload = verifySignedToken(token, secret);
  if (!payload) return false;
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf-8')) as {
      scope?: string;
      exp?: number;
    };
    return parsed.scope === 'family' && typeof parsed.exp === 'number' && parsed.exp > Date.now();
  } catch {
    return false;
  }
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

export function requireFamilyAuth(config: AppConfig) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    const token = request.cookies?.[FAMILY_COOKIE_NAME];
    if (!verifyFamilyToken(token, config.sessionSecret)) {
      return reply.status(401).send({ error: 'FAMILY_AUTH_REQUIRED' });
    }
  };
}

export function requireParentPin(config: AppConfig) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    const familyToken = request.cookies?.[FAMILY_COOKIE_NAME];
    if (!verifyFamilyToken(familyToken, config.sessionSecret)) {
      return reply.status(401).send({ error: 'FAMILY_AUTH_REQUIRED' });
    }
    const pinToken = request.headers[PARENT_PIN_HEADER] as string | undefined;
    if (!verifyParentPinToken(pinToken, config.sessionSecret)) {
      return reply.status(403).send({ error: 'PARENT_PIN_REQUIRED' });
    }
    // Sliding expiration: refresh PIN token on every authenticated parent request
    reply.header(PARENT_PIN_REFRESH_HEADER, issueParentPinToken(config.sessionSecret));
  };
}

import { afterEach, describe, expect, it } from 'vitest';
import { createApp, type BuddyAppContext } from '../app.js';
import type { AppConfig } from '../config.js';
import {
  FAMILY_COOKIE_NAME,
  issueFamilyToken, parentSecret,
  issueParentPinToken,
  PARENT_PIN_HEADER,
  PARENT_PIN_REFRESH_HEADER,
  verifyParentPinToken,
} from '../services/authService.js';

function makeTestConfig(): AppConfig {
  return {
    port: 0,
    host: '127.0.0.1',
    nodeEnv: 'test',
    databasePath: ':memory:',
    uploadsDir: '/tmp/buddy-test-uploads',
    familyAccessPassword: 'test-family-pass',
    parentPin: '4321',
    sessionSecret: 'test-session-secret-key',
    volcArkApiKey: '',
    volcArkBaseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    volcArkModelId: 'doubao-seed-test',
    volcSpeechApiKey: '',
    volcAsrResourceId: 'volc.seedasr.sauc.duration',
    volcTtsBaseUrl: 'https://voice.cn-beijing.volces.com/api/v3',
    volcTtsModelId: 'doubao-seed-tts-3.0',
  };
}

function decodeExp(token: string): number {
  const payload = token.slice(0, token.lastIndexOf('.'));
  const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf-8')) as {
    exp?: number;
  };
  return parsed.exp ?? 0;
}

describe('Parent PIN Sliding Expiration', () => {
  const contexts: BuddyAppContext[] = [];

  afterEach(async () => {
    while (contexts.length > 0) {
      const ctx = contexts.pop();
      if (ctx) await ctx.app.close();
    }
  });

  it('refreshes parent PIN token on valid parent API requests via response header', async () => {
    const config = makeTestConfig();
    const ctx = await createApp({ config, forceMockAi: true });
    contexts.push(ctx);

    const familyToken = issueFamilyToken(ctx.dbHandle.db, config);
    const id = (ctx.dbHandle.sqlite.prepare('SELECT id FROM family_sessions').get() as { id: string }).id;
    const secret = parentSecret(ctx.dbHandle.db, config, id);
    // Issue a short-lived token (5 seconds remaining)
    const nearlyExpiringToken = issueParentPinToken(secret, 5_000);

    const res = await ctx.app.inject({
      method: 'GET',
      url: '/api/parent/dashboard',
      headers: {
        cookie: `${FAMILY_COOKIE_NAME}=${familyToken}`,
        [PARENT_PIN_HEADER]: nearlyExpiringToken,
      },
    });

    expect(res.statusCode).toBe(200);
    const refreshedToken = res.headers[PARENT_PIN_REFRESH_HEADER] as string | undefined;
    expect(refreshedToken).toBeTruthy();
    expect(verifyParentPinToken(refreshedToken, secret)).toBe(true);
    expect(decodeExp(refreshedToken!)).toBeGreaterThan(decodeExp(nearlyExpiringToken));

    // The refreshed token should work for subsequent requests
    const res2 = await ctx.app.inject({
      method: 'GET',
      url: '/api/parent/alerts',
      headers: {
        cookie: `${FAMILY_COOKIE_NAME}=${familyToken}`,
        [PARENT_PIN_HEADER]: refreshedToken!,
      },
    });
    expect(res2.statusCode).toBe(200);
  });

  it('rejects expired parent PIN token with 403 PARENT_PIN_REQUIRED and no refresh header', async () => {
    const config = makeTestConfig();
    const ctx = await createApp({ config, forceMockAi: true });
    contexts.push(ctx);

    const familyToken = issueFamilyToken(ctx.dbHandle.db, config);
    const id = (ctx.dbHandle.sqlite.prepare('SELECT id FROM family_sessions').get() as { id: string }).id;
    const secret = parentSecret(ctx.dbHandle.db, config, id);
    const expiredToken = issueParentPinToken(secret, -1_000);

    const res = await ctx.app.inject({
      method: 'GET',
      url: '/api/parent/dashboard',
      headers: {
        cookie: `${FAMILY_COOKIE_NAME}=${familyToken}`,
        [PARENT_PIN_HEADER]: expiredToken,
      },
    });

    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual({ error: 'PARENT_PIN_REQUIRED' });
    expect(res.headers[PARENT_PIN_REFRESH_HEADER]).toBeUndefined();
  });
});

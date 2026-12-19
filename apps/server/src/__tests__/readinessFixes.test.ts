import { afterEach, describe, expect, it } from 'vitest';
import type { WsServerEvent } from '@buddy/shared';
import { eq } from 'drizzle-orm';
import { createApp, type BuddyAppContext } from '../app.js';
import type { AppConfig } from '../config.js';
import { childrenTable } from '../db/schema.js';
import { seedDatabase } from '../db/seed.js';
import { getGuardrailStatus } from '../services/guardrailService.js';
import { VoiceSessionController } from '../services/voiceSessionController.js';
import type { ASRProvider } from '../voice/interfaces.js';
import { MockAsrProvider, MockTtsProvider } from '../voice/mock/mockVoiceProviders.js';

function makeTestConfig(overrides: Partial<AppConfig> = {}): AppConfig {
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
    ...overrides,
  };
}

describe('Child-readiness fixes: idle auto-resume, guardrail lock, and security credentials', () => {
  const contexts: BuddyAppContext[] = [];

  afterEach(async () => {
    while (contexts.length > 0) {
      const ctx = contexts.pop();
      if (ctx) await ctx.app.close();
    }
  });

  it('seamlessly auto-resumes after idle archival for both audio and text inputs', async () => {
    const ctx = await createApp({ config: makeTestConfig(), forceMockAi: true });
    contexts.push(ctx);

    let receivedChunks = 0;
    const countingAsr: ASRProvider = {
      mode: 'volcengine',
      openStream() {
        return {
          pushPcm16(chunk: Buffer) {
            if (chunk.length > 0) receivedChunks += 1;
          },
          async finish() {
            return '我喝完水回来啦';
          },
          abort() {},
        };
      },
    };

    const events: WsServerEvent[] = [];
    const controller = new VoiceSessionController({
      db: ctx.dbHandle.db,
      runtime: ctx.aiRuntime,
      voiceProviders: { asr: countingAsr, tts: new MockTtsProvider() },
      sendEvent: (ev) => events.push(ev),
      logger: { info() {}, warn() {}, error() {} },
    });

    await controller.startSession('child_dabao', 'char_doraemon');
    expect(events.filter((e) => e.type === 'session.ready')).toHaveLength(1);

    // Simulate 2-minute idle archival
    await controller.finalize('idle');

    // Child starts talking immediately after idle archival: early PCM chunks must be buffered & flushed
    const chunk = Buffer.from([1, 2, 3, 4]).toString('base64');
    controller.handleAudioChunk(chunk);
    controller.handleAudioChunk(chunk);
    await controller.handleAudioCommit();

    expect(receivedChunks).toBe(2);
    const readyEvents = events.filter((e) => e.type === 'session.ready');
    expect(readyEvents).toHaveLength(2);
    // Silent auto-resume should omit greeting so frontend subtitle is not clobbered
    expect(readyEvents[1]?.type === 'session.ready' && readyEvents[1].greeting).toBeUndefined();
    expect(events.filter((e) => e.type === 'assistant.done')).toHaveLength(1);

    // Also works for text input after another idle archival
    await controller.finalize('idle');
    await controller.handleTextInput('继续讲故事吧');
    expect(events.filter((e) => e.type === 'assistant.done')).toHaveLength(2);

    // Explicit finalize clears target and does NOT auto-resume
    await controller.finalize('explicit');
    await controller.handleTextInput('这句应该提示先选伙伴');
    expect(
      events.some((e) => e.type === 'error' && e.code === 'NO_ACTIVE_SESSION'),
    ).toBe(true);
  });

  it('enforces live daily usage, 2-turn wrap-up lock, and parent PIN extension unlock', async () => {
    const ctx = await createApp({ config: makeTestConfig(), forceMockAi: true });
    contexts.push(ctx);

    // Verify live extraUsedSeconds triggers dailyLimitReached even before session finalization
    ctx.dbHandle.db
      .update(childrenTable)
      .set({ dailyLimitMin: 1, bedtimeStart: '03:00', bedtimeEnd: '03:00' })
      .where(eq(childrenTable.id, 'child_dabao'))
      .run();

    const before = getGuardrailStatus(ctx.dbHandle.db, 'child_dabao', new Date(), 30);
    expect(before.dailyLimitReached).toBe(false);
    const after = getGuardrailStatus(ctx.dbHandle.db, 'child_dabao', new Date(), 65);
    expect(after.dailyLimitReached).toBe(true);

    // Force bedtime window active across all hours (00:00 -> 23:59) for deterministic lock testing
    ctx.dbHandle.db
      .update(childrenTable)
      .set({ bedtimeStart: '00:00', bedtimeEnd: '23:59' })
      .where(eq(childrenTable.id, 'child_dabao'))
      .run();

    const events: WsServerEvent[] = [];
    const controller = new VoiceSessionController({
      db: ctx.dbHandle.db,
      runtime: ctx.aiRuntime,
      voiceProviders: { asr: new MockAsrProvider(), tts: new MockTtsProvider() },
      sendEvent: (ev) => events.push(ev),
      logger: { info() {}, warn() {}, error() {} },
    });

    await controller.startSession('child_dabao', 'char_doraemon');

    // Turn 1: gentle wrap-up allowed
    await controller.handleTextInput('我还想再聊一会儿');
    expect(events.filter((e) => e.type === 'assistant.done')).toHaveLength(1);
    expect(
      events.some((e) => e.type === 'guardrail.notice' && e.kind === 'bedtime_locked'),
    ).toBe(false);

    // Turn 2: final wrap-up turn allowed, then locked
    await controller.handleTextInput('好吧，晚安哆啦A梦');
    expect(events.filter((e) => e.type === 'assistant.done')).toHaveLength(2);
    expect(
      events.some((e) => e.type === 'guardrail.notice' && e.kind === 'bedtime_locked'),
    ).toBe(true);

    // Turn 3: blocked by lock (no new assistant.done)
    await controller.handleTextInput('再聊一句嘛');
    expect(events.filter((e) => e.type === 'assistant.done')).toHaveLength(2);

    // Parent grants 15-minute extension via API -> unlocks immediately
    const loginRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { password: 'test-family-pass' },
    });
    const cookie = loginRes.cookies[0]!;
    const pinRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/parent-pin',
      cookies: { [cookie.name]: cookie.value },
      payload: { pin: '4321' },
    });
    const { pinToken } = pinRes.json() as { pinToken: string };

    const extRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/parent/children/child_dabao/extend',
      cookies: { [cookie.name]: cookie.value },
      headers: { 'x-parent-pin-token': pinToken },
      payload: { minutes: 15 },
    });
    expect(extRes.statusCode).toBe(200);

    // Turn 4: succeeds now that parent extended time
    await controller.handleTextInput('爸爸帮我续时啦，我们继续聊！');
    expect(events.filter((e) => e.type === 'assistant.done')).toHaveLength(3);

    await controller.finalize('explicit');
  });

  it('updates parent PIN & family password securely and supports forceSyncCredentials reset', async () => {
    const config = makeTestConfig();
    const ctx = await createApp({ config, forceMockAi: true });
    contexts.push(ctx);

    const loginRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { password: 'test-family-pass' },
    });
    expect(loginRes.statusCode).toBe(200);
    const cookie = loginRes.cookies[0]!;

    const pinRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/parent-pin',
      cookies: { [cookie.name]: cookie.value },
      payload: { pin: '4321' },
    });
    expect(pinRes.statusCode).toBe(200);
    const { pinToken } = pinRes.json() as { pinToken: string };

    // Wrong currentPin rejected
    const badRes = await ctx.app.inject({
      method: 'PUT',
      url: '/api/parent/security/credentials',
      cookies: { [cookie.name]: cookie.value },
      headers: { 'x-parent-pin-token': pinToken },
      payload: { currentPin: '0000', newPin: '8888' },
    });
    expect(badRes.statusCode).toBe(403);

    // Valid update changes both PIN and family password
    const okRes = await ctx.app.inject({
      method: 'PUT',
      url: '/api/parent/security/credentials',
      cookies: { [cookie.name]: cookie.value },
      headers: { 'x-parent-pin-token': pinToken },
      payload: {
        currentPin: '4321',
        newPin: '8866',
        newFamilyPassword: 'new-strong-password',
      },
    });
    expect(okRes.statusCode).toBe(200);
    expect(okRes.json()).toEqual({
      ok: true,
      updatedPin: true,
      updatedFamilyPassword: true,
    });

    // Old credentials rejected, new credentials accepted
    const oldLogin = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { password: 'test-family-pass' },
    });
    expect(oldLogin.statusCode).toBe(401);

    const newLogin = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { password: 'new-strong-password' },
    });
    expect(newLogin.statusCode).toBe(200);

    expect((await ctx.app.inject({
      method: 'GET', url: '/api/auth/me', cookies: { [cookie.name]: cookie.value },
    })).json().authenticated).toBe(false);
    const current = newLogin.cookies[0]!;
    const oldPin = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/parent-pin',
      cookies: { [current.name]: current.value },
      payload: { pin: '4321' },
    });
    expect(oldPin.statusCode).toBe(403);

    const newPin = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/parent-pin',
      cookies: { [current.name]: current.value },
      payload: { pin: '8866' },
    });
    expect(newPin.statusCode).toBe(200);

    // Normal seedDatabase does NOT overwrite parent-changed credentials
    seedDatabase(ctx.dbHandle.db, config);
    const stillNewPin = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/parent-pin',
      cookies: { [current.name]: current.value },
      payload: { pin: '8866' },
    });
    expect(stillNewPin.statusCode).toBe(200);

    // forceSyncCredentials: true resets back to config values
    seedDatabase(ctx.dbHandle.db, { ...config, forceSyncCredentials: true });
    const resetLogin = await ctx.app.inject({
      method: 'POST', url: '/api/auth/login', payload: { password: config.familyAccessPassword },
    });
    const restored = resetLogin.cookies[0]!;
    const resetPin = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/parent-pin',
      cookies: { [restored.name]: restored.value },
      payload: { pin: '4321' },
    });
    expect(resetPin.statusCode).toBe(200);
  });
});

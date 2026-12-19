import { afterEach, describe, expect, it } from 'vitest';
import { CompanionAgentSession } from '../agent/companionAgent.js';
import { createApp, type BuddyAppContext } from '../app.js';
import type { AppConfig } from '../config.js';
import { DebugTraceStore } from '../debug/debugStore.js';
import { setDebugSink } from '../debug/telemetryBus.js';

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

async function loginAndGetPinToken(ctx: BuddyAppContext) {
  const loginRes = await ctx.app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { password: 'test-family-pass' },
  });
  const cookie = loginRes.headers['set-cookie'] as string;

  const pinRes = await ctx.app.inject({
    method: 'POST',
    url: '/api/auth/parent-pin',
    headers: { cookie },
    payload: { pin: '4321' },
  });
  const { pinToken } = pinRes.json() as { pinToken: string };
  return { cookie, pinToken };
}

describe('Debug Telemetry Isolation & Parent Toggle', () => {
  const contexts: BuddyAppContext[] = [];

  afterEach(async () => {
    setDebugSink(null);
    while (contexts.length > 0) {
      const ctx = contexts.pop();
      if (ctx) await ctx.app.close();
    }
  });

  it('keeps production audit and capture off even with a parent PIN', async () => {
    const config = { ...makeTestConfig(), nodeEnv: 'production' };
    const ctx = await createApp({ config, forceMockAi: true });
    contexts.push(ctx);
    const { cookie, pinToken } = await loginAndGetPinToken(ctx);
    const headers = { cookie, 'x-parent-pin-token': pinToken };
    const dash = await ctx.app.inject({ url: '/api/parent/dashboard', headers });
    expect(dash.json().debugPanelAvailable).toBe(false);
    const toggle = await ctx.app.inject({
      method: 'PUT', url: '/api/parent/debug-panel', headers, payload: { enabled: true },
    });
    expect(toggle.statusCode).toBe(404);
    const audit = await ctx.app.inject({ url: '/api/parent/audit/sessions/test/messages', headers });
    expect(audit.statusCode).toBe(404);
  });

  it('defaults to disabled and returns 404 on debug routes until enabled by parent', async () => {
    const ctx = await createApp({ config: makeTestConfig(), forceMockAi: true });
    contexts.push(ctx);

    const meRes = await ctx.app.inject({ method: 'GET', url: '/api/auth/me' });
    expect(meRes.statusCode).toBe(200);
    expect(meRes.json()).toEqual({ authenticated: false, debugPanelEnabled: false });

    const { cookie, pinToken } = await loginAndGetPinToken(ctx);

    const tracesRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/debug/traces',
      headers: { cookie, 'x-parent-pin-token': pinToken },
    });
    expect(tracesRes.statusCode).toBe(404);
  });

  it('dynamically enables and disables LLM trace capture via parent console endpoint', async () => {
    const ctx = await createApp({ config: makeTestConfig(), forceMockAi: true });
    contexts.push(ctx);

    const { cookie, pinToken } = await loginAndGetPinToken(ctx);

    // Enable debug panel via Parent Console API
    const enableRes = await ctx.app.inject({
      method: 'PUT',
      url: '/api/parent/debug-panel',
      headers: { cookie, 'x-parent-pin-token': pinToken },
      payload: { enabled: true },
    });
    expect(enableRes.statusCode).toBe(200);
    expect(enableRes.json()).toEqual({ ok: true, enabled: true });

    const meRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { cookie, 'x-parent-pin-token': pinToken },
    });
    expect(meRes.json()).toEqual({ authenticated: true, debugPanelEnabled: true });

    for (const method of ['GET', 'DELETE'] as const) {
      expect((await ctx.app.inject({ method, url: '/api/debug/traces', headers: { cookie } })).statusCode).toBe(403);
    }
    expect((await ctx.app.inject({ method: 'GET', url: '/api/debug/stream', headers: { cookie } })).statusCode).toBe(403);
    const runtime = ctx.modelResolver.resolve('companion');
    const agent = new CompanionAgentSession({
      sessionId: 'sess_debug_test',
      systemPrompt: '你是调试测试伙伴。',
      history: [],
      runtime,
    });

    const turnResult = await agent.runTurn('恐龙为什么会灭绝？', {
      onExpression: () => {},
      onTextDelta: () => {},
    });
    expect(turnResult.fullText.length).toBeGreaterThan(0);

    const tracesRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/debug/traces',
      headers: { cookie, 'x-parent-pin-token': pinToken },
    });
    expect(tracesRes.statusCode).toBe(200);
    const body = tracesRes.json() as { traces: Array<Record<string, any>>; maxCapacity: number };
    expect(body.maxCapacity).toBe(200);
    expect(body.traces.length).toBeGreaterThanOrEqual(1);

    const latest = body.traces[0]!;
    expect(latest.slotId).toBe('companion');
    expect(latest.status).toBe('done');
    expect(latest.context?.systemPrompt).toContain('你是调试测试伙伴');
    expect(latest.rawOutputText.length).toBeGreaterThan(0);
    expect(typeof latest.ttftMs).toBe('number');
    expect(typeof latest.durationMs).toBe('number');

    const clearRes = await ctx.app.inject({
      method: 'DELETE',
      url: '/api/debug/traces',
      headers: { cookie, 'x-parent-pin-token': pinToken },
    });
    expect(clearRes.statusCode).toBe(200);

    const afterClear = await ctx.app.inject({
      method: 'GET',
      url: '/api/debug/traces',
      headers: { cookie, 'x-parent-pin-token': pinToken },
    });
    expect((afterClear.json() as { traces: unknown[] }).traces).toHaveLength(0);

    // Disable debug panel again
    const disableRes = await ctx.app.inject({
      method: 'PUT',
      url: '/api/parent/debug-panel',
      headers: { cookie, 'x-parent-pin-token': pinToken },
      payload: { enabled: false },
    });
    expect(disableRes.statusCode).toBe(200);
    expect(disableRes.json()).toEqual({ ok: true, enabled: false });

    const meAfterDisable = await ctx.app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { cookie, 'x-parent-pin-token': pinToken },
    });
    expect(meAfterDisable.json()).toEqual({ authenticated: true, debugPanelEnabled: false });

    const tracesAfterDisable = await ctx.app.inject({
      method: 'GET',
      url: '/api/debug/traces',
      headers: { cookie, 'x-parent-pin-token': pinToken },
    });
    expect(tracesAfterDisable.statusCode).toBe(404);
  });

  it('enforces ring buffer maxCapacity in DebugTraceStore', () => {
    const store = new DebugTraceStore(10);
    for (let i = 0; i < 15; i++) {
      store.handleEvent({
        type: 'llm.start',
        traceId: `t_${i}`,
        slotId: 'companion',
        providerName: 'Mock',
        modelId: 'mock-1',
        mode: 'mock',
        thinkingLevel: 'off',
        context: { systemPrompt: 'sys', systemPromptTokens: 1, messages: [] },
        startedAt: Date.now() + i,
      });
    }
    const list = store.listTraces();
    expect(list).toHaveLength(10);
    expect(list[0]!.id).toBe('t_14');
    expect(list[9]!.id).toBe('t_5');
    store.dispose();
  });

  it('guarantees business execution never fails even when debug sink throws', async () => {
    const ctx = await createApp({ config: makeTestConfig(), forceMockAi: true });
    contexts.push(ctx);

    const { cookie, pinToken } = await loginAndGetPinToken(ctx);
    await ctx.app.inject({
      method: 'PUT',
      url: '/api/parent/debug-panel',
      headers: { cookie, 'x-parent-pin-token': pinToken },
      payload: { enabled: true },
    });

    // Replace sink with a throwing sink to verify strict fault isolation
    setDebugSink(() => {
      throw new Error('Simulated debug telemetry crash');
    });

    const runtime = ctx.modelResolver.resolve('companion');
    const agent = new CompanionAgentSession({
      sessionId: 'sess_fault_isolation',
      systemPrompt: '你是容错测试伙伴。',
      history: [],
      runtime,
    });

    const res = await agent.runTurn('你好呀', {
      onExpression: () => {},
      onTextDelta: () => {},
    });
    expect(res.aborted).toBe(false);
    expect(res.fullText.length).toBeGreaterThan(0);
  });
});

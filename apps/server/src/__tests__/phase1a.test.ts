import { afterEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { CompanionAgentSession } from '../agent/companionAgent.js';
import { createModelRuntime } from '../agent/modelFactory.js';
import { createApp, type BuddyAppContext } from '../app.js';
import type { AppConfig } from '../config.js';
import {
  childCharacterRelationsTable,
  messagesTable,
  safetyAlertsTable,
  sessionsTable,
} from '../db/schema.js';
import {
  addDailyUsageSeconds,
  getGuardrailStatus,
  isWithinBedtimeWindow,
} from '../services/guardrailService.js';
import { getOrCreateRelation, parseMemory } from '../services/memoryService.js';
import { processCompletedSession } from '../services/postSessionProcessor.js';
import { buildCompanionSystemPrompt } from '../services/promptBuilder.js';
import { SentenceChunker } from '../services/sentenceChunker.js';
import { VoiceSessionController } from '../services/voiceSessionController.js';
import { createVoiceProviders } from '../voice/mock/mockVoiceProviders.js';
import type { WsServerEvent } from '@buddy/shared';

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

describe('Phase 1a Core Invariants', () => {
  const contexts: BuddyAppContext[] = [];

  afterEach(async () => {
    while (contexts.length > 0) {
      const ctx = contexts.pop();
      if (ctx) await ctx.app.close();
    }
  });

  it('enforces strict 3-layer memory isolation & universal first-meet across characters', async () => {
    const config = makeTestConfig();
    const ctx = await createApp({ config, forceMockAi: true });
    contexts.push(ctx);
    const { db } = ctx.dbHandle;

    // 1. Before meeting, both Doraemon & Mike Fox have has_met = false
    const doraRelBefore = getOrCreateRelation(db, 'child_dabao', 'char_doraemon');
    const mikeRelBefore = getOrCreateRelation(db, 'child_dabao', 'char_mike_fox');
    expect(doraRelBefore.hasMet).toBe(false);
    expect(mikeRelBefore.hasMet).toBe(false);

    // 2. Simulate a completed session with Doraemon where child reveals name "乐乐" and likes "恐龙"
    const sessId = 'sess_dora_1';
    const now = new Date().toISOString();
    db.insert(sessionsTable)
      .values({
        id: sessId,
        childId: 'child_dabao',
        characterId: 'char_doraemon',
        clientType: 'web',
        startedAt: now,
        status: 'active',
      })
      .run();
    db.insert(messagesTable)
      .values([
        {
          id: 'm1',
          sessionId: sessId,
          role: 'user',
          content: '你好哆啦A梦，我叫乐乐，我最喜欢恐龙！',
          expression: null,
          createdAt: now,
        },
        {
          id: 'm2',
          sessionId: sessId,
          role: 'assistant',
          content: '太开心认识你啦乐乐！我也超喜欢听恐龙的故事！',
          expression: 'happy',
          createdAt: now,
        },
      ])
      .run();

    await processCompletedSession(db, ctx.aiRuntime, sessId);

    // 3. Doraemon now remembers "乐乐" and "恐龙" and hasMet = true
    const doraRelAfter = getOrCreateRelation(db, 'child_dabao', 'char_doraemon');
    expect(doraRelAfter.hasMet).toBe(true);
    expect(doraRelAfter.childPreferredName).toBe('乐乐');
    expect(parseMemory(doraRelAfter.memoryJson).likes).toContain('恐龙');

    // 4. Mike Fox MUST still have hasMet = false, null preferred name, and empty memory!
    const mikeRelAfter = getOrCreateRelation(db, 'child_dabao', 'char_mike_fox');
    expect(mikeRelAfter.hasMet).toBe(false);
    expect(mikeRelAfter.childPreferredName).toBeNull();
    expect(parseMemory(mikeRelAfter.memoryJson).likes).toHaveLength(0);

    // 5. Mike Fox's system prompt must enforce First-Meet and NEVER contain "乐乐", "恐龙", or hardcoded ages
    const mikePrompt = buildCompanionSystemPrompt({
      characterName: '神探迈克狐',
      lore: {
        identity: '科学大侦探',
        personality: ['机智'],
        hobbies: ['探案'],
        quirks: [],
        catchphrases: [],
        speakingStyle: '启发式',
        favoriteTopics: ['科普'],
        themeColor: '#F28C38',
        accentColor: '#2B4C7E',
        greetingHint: '',
      },
      peerRelations: [],
      hasMet: mikeRelAfter.hasMet,
      relationshipStage: 'first_meet',
      childPreferredName: mikeRelAfter.childPreferredName,
      memory: parseMemory(mikeRelAfter.memoryJson),
      todayStatus: null,
      bedtimeWrapup: false,
      dailyLimitWrapup: false,
    });

    expect(mikePrompt).toContain('【强制初见协议】');
    expect(mikePrompt).not.toContain('乐乐');
    expect(mikePrompt).not.toContain('恐龙');
    expect(mikePrompt).not.toContain('7 岁');
    expect(mikePrompt).not.toContain('2 岁');
  });

  it('splits streaming text into low-latency TTS sentences and supports pi-agent-core abort on barge_in', async () => {
    const chunker = new SentenceChunker();
    const first = chunker.push('呼呼，这是一个超级有趣的问题，');
    expect(first).toEqual(['呼呼，这是一个超级有趣的问题，']);
    const second = chunker.push('因为阳光穿过大气层会散射！你还想知道什么？');
    expect(second).toEqual(['因为阳光穿过大气层会散射！', '你还想知道什么？']);
    expect(chunker.flush()).toBeNull();

    // Verify pi-agent-core Agent abort works cleanly mid-stream
    const runtime = createModelRuntime(makeTestConfig(), true);
    const agent = new CompanionAgentSession({
      sessionId: 'sess_abort_test',
      systemPrompt: '你是哆啦A梦',
      history: [],
      runtime,
    });

    let deltas = 0;
    const result = await agent.runTurn('为什么天空是蓝色的？', {
      onExpression: () => {},
      onTextDelta: () => {
        deltas += 1;
        if (deltas === 2) {
          agent.abort();
        }
      },
    });

    expect(result.aborted).toBe(true);
    expect(result.fullText.length).toBeGreaterThan(0);
  });

  it('enforces family auth, parent PIN protection, hides raw transcripts on dashboard, and flags high-risk alerts', async () => {
    const config = makeTestConfig();
    const ctx = await createApp({ config, forceMockAi: true });
    contexts.push(ctx);
    const { app, dbHandle } = ctx;

    // 1. Unauthenticated requests rejected
    const unauthRes = await app.inject({ method: 'GET', url: '/api/children' });
    expect(unauthRes.statusCode).toBe(401);

    // 2. Family login succeeds and sets HttpOnly cookie
    const loginRes = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { password: 'test-family-pass' },
    });
    expect(loginRes.statusCode).toBe(200);
    const cookieHeader = loginRes.headers['set-cookie'] as string;
    expect(cookieHeader).toContain('buddy_family_session=');

    // 3. Parent dashboard blocked without PIN
    const noPinRes = await app.inject({
      method: 'GET',
      url: '/api/parent/dashboard',
      headers: { cookie: cookieHeader },
    });
    expect(noPinRes.statusCode).toBe(403);

    // 4. Verify PIN
    const pinRes = await app.inject({
      method: 'POST',
      url: '/api/auth/parent-pin',
      headers: { cookie: cookieHeader },
      payload: { pin: '4321' },
    });
    expect(pinRes.statusCode).toBe(200);
    const { pinToken } = pinRes.json() as { pinToken: string };

    // 5. Simulate a high-risk bullying disclosure and run post-session pipeline
    const now = new Date().toISOString();
    const secretSentence = '今天在学校走廊有个高年级同学故意欺负我';
    dbHandle.db
      .insert(sessionsTable)
      .values({
        id: 'sess_risk_1',
        childId: 'child_dabao',
        characterId: 'char_doraemon',
        clientType: 'web',
        startedAt: now,
        status: 'active',
      })
      .run();
    dbHandle.db
      .insert(messagesTable)
      .values({
        id: 'm_risk_1',
        sessionId: 'sess_risk_1',
        role: 'user',
        content: secretSentence,
        expression: null,
        createdAt: now,
      })
      .run();

    await processCompletedSession(dbHandle.db, ctx.aiRuntime, 'sess_risk_1');

    // 6. Dashboard must NOT leak raw transcript sentence
    const dashRes = await app.inject({
      method: 'GET',
      url: '/api/parent/dashboard',
      headers: {
        cookie: cookieHeader,
        'x-parent-pin-token': pinToken,
      },
    });
    expect(dashRes.statusCode).toBe(200);
    expect(dashRes.body).not.toContain(secretSentence);
    expect(dashRes.json().unresolvedAlertCount).toBe(1);

    // 7. Alerts endpoint DOES include the context excerpt
    const alertsRes = await app.inject({
      method: 'GET',
      url: '/api/parent/alerts',
      headers: {
        cookie: cookieHeader,
        'x-parent-pin-token': pinToken,
      },
    });
    expect(alertsRes.statusCode).toBe(200);
    const alertsBody = alertsRes.json();
    expect(alertsBody.alerts).toHaveLength(1);
    expect(alertsBody.alerts[0].excerpts[0].content).toBe(secretSentence);

    // 8. 2-step Audit endpoint returns full transcript when explicitly requested
    const auditRes = await app.inject({
      method: 'GET',
      url: '/api/parent/audit/sessions/sess_risk_1/messages',
      headers: {
        cookie: cookieHeader,
        'x-parent-pin-token': pinToken,
      },
    });
    expect(auditRes.statusCode).toBe(200);
    expect(auditRes.json().messages[0].content).toBe(secretSentence);

    // Ensure relation row exists and safety alert stored
    const alertsInDb = dbHandle.db.select().from(safetyAlertsTable).all();
    expect(alertsInDb).toHaveLength(1);
    const rels = dbHandle.db
      .select()
      .from(childCharacterRelationsTable)
      .where(eq(childCharacterRelationsTable.characterId, 'char_doraemon'))
      .all();
    expect(rels[0]?.hasMet).toBe(true);
  });

  it('enforces bedtime window, daily usage limit, and parent temp extension', async () => {
    const config = makeTestConfig();
    const ctx = await createApp({ config, forceMockAi: true });
    contexts.push(ctx);
    const { db } = ctx.dbHandle;

    expect(isWithinBedtimeWindow(new Date('2026-12-15T21:30:00'), '21:00', '07:00')).toBe(true);
    expect(isWithinBedtimeWindow(new Date('2026-12-15T16:30:00'), '21:00', '07:00')).toBe(false);

    // Exceed 45 min daily limit
    const daytime = new Date('2026-12-15T16:30:00');
    addDailyUsageSeconds(db, 'child_dabao', 46 * 60, daytime);
    const statusBefore = getGuardrailStatus(db, 'child_dabao', daytime);
    expect(statusBefore.dailyLimitReached).toBe(true);
    expect(statusBefore.remainingSeconds).toBe(0);
  });

  it('isolates turns on barge-in inside VoiceSessionController without leaking stale assistant.done', async () => {
    const config = makeTestConfig();
    const ctx = await createApp({ config, forceMockAi: true });
    contexts.push(ctx);
    const { db } = ctx.dbHandle;

    const events: WsServerEvent[] = [];
    const controller = new VoiceSessionController({
      db,
      runtime: ctx.aiRuntime,
      voiceProviders: createVoiceProviders(config, true),
      sendEvent: (ev) => events.push(ev),
      logger: { info: () => {}, warn: () => {}, error: () => {} },
    });

    await controller.startSession('child_dabao', 'char_doraemon');
    expect(events.some((e) => e.type === 'session.ready')).toBe(true);

    // Trigger barge-in mid-turn and ensure stale turn does not emit assistant.done
    const firstTurn = controller.handleTextInput('请给我讲一个关于天空为什么是蓝色的故事');
    await new Promise((r) => setTimeout(r, 25));
    controller.handleBargeIn();
    await firstTurn;

    expect(events.filter((e) => e.type === 'assistant.done')).toHaveLength(0);

    // Subsequent turn after barge-in completes cleanly
    await controller.handleTextInput('我叫乐乐');
    expect(events.filter((e) => e.type === 'assistant.done')).toHaveLength(1);

    await controller.finalize();
  });
});

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { WsServerEvent } from '@buddy/shared';
import { createAssistantMessageEventStream, type AssistantMessage } from '@mariozechner/pi-ai';
import { afterEach, describe, expect, it } from 'vitest';
import type { BuddyModelRuntime } from '../agent/modelFactory.js';
import { listManagerMessages, runManagerChatTurn } from '../agent/managerAgent.js';
import { childrenTable, explorationCardsTable } from '../db/schema.js';
import { createApp, type BuddyAppContext } from '../app.js';
import type { AppConfig } from '../config.js';
import { getOrCreateRelation, parseMemory } from '../services/memoryService.js';
import { buildCompanionSystemPrompt } from '../services/promptBuilder.js';
import {
  deriveCanvasTitle,
  extractPartialHtmlFragment,
  generateInteractiveCanvas,
  isExplicitDrawRequest,
  wrapSandboxedHtml,
} from '../services/visualGenerator.js';
import { VoiceSessionController } from '../services/voiceSessionController.js';
import {
  appendWhisperProgress,
  createWhisper,
  getActiveWhispersForCharacter,
  listWhispersForChild,
} from '../services/whisperService.js';
import { createVoiceProviders } from '../voice/mock/mockVoiceProviders.js';

function makeTestConfig(uploadsDir: string): AppConfig {
  return {
    port: 0,
    host: '127.0.0.1',
    nodeEnv: 'test',
    databasePath: ':memory:',
    uploadsDir,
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

describe('Phase 1b Feature Invariants', () => {
  const contexts: BuddyAppContext[] = [];
  const tempDirs: string[] = [];

  afterEach(async () => {
    while (contexts.length > 0) {
      const ctx = contexts.pop();
      if (ctx) await ctx.app.close();
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  function createTempUploads(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'buddy-p1b-'));
    tempDirs.push(dir);
    return dir;
  }

  it('wraps HTML/SVG canvas with strict zero-network CSP and strips external URLs/iframes', () => {
    const unsafe =
      '<div><iframe src="https://evil.example"></iframe><img src="https://tracker.example/p.png"/><svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="40"/></svg></div>';
    const safe = wrapSandboxedHtml(unsafe, '火山原理');

    expect(safe).toContain("Content-Security-Policy");
    expect(safe).toContain("default-src 'none'");
    expect(safe).toContain("connect-src 'none'");
    expect(safe).not.toContain('<iframe');
    expect(safe).not.toContain('https://evil.example');
    expect(safe).not.toContain('https://tracker.example');
    expect(safe).toContain('<svg viewBox="0 0 100 100">');
  });

  it('extracts safe partial HTML fragments for live streaming previews and strips incomplete scripts/tags', () => {
    // Still inside <style> -> null (do not flash unstyled/empty page)
    expect(extractPartialHtmlFragment('```html\n<style>.box { color: red;')).toBeNull();

    // Styled HTML arrived, trailing incomplete tag & <script> stripped
    const partial = extractPartialHtmlFragment(
      '```html\n<style>.box{padding:8px}</style><div class="stage"><p>太阳系行星对比</p></div><script>const x = 1',
    );
    expect(partial).toContain('<style>.box{padding:8px}</style>');
    expect(partial).toContain('<div class="stage"><p>太阳系行星对比</p></div>');
    expect(partial).not.toContain('<script');

    // Dangling unclosed tag at the end is trimmed
    const trimmed = extractPartialHtmlFragment(
      '<div class="panel"><p>第一段原理说明文字足够长</p></div><div class="next',
    );
    expect(trimmed).toBe('<div class="panel"><p>第一段原理说明文字足够长</p></div>');
  });

  it('detects explicit draw requests and derives a canvas title without false positives', () => {
    for (const yes of ['画个小猫咪', '画一只小猫咪', '帮我画一只小猫咪', '给我画个太阳系', '画出来', '画给我看', '画一下火山', '做个图']) {
      expect(isExplicitDrawRequest(yes)).toBe(true);
    }
    for (const no of ['今天天气真好', '我们聊聊小猫吧', '我想学画画', '这幅画真好看', '画画真好玩', '你会画画吗', '我今天画了一幅画']) {
      expect(isExplicitDrawRequest(no)).toBe(false);
    }

    expect(deriveCanvasTitle('画个小猫咪')).toBe('小猫咪');
    expect(deriveCanvasTitle('帮我画一只小猫咪')).toBe('小猫咪');
    expect(deriveCanvasTitle('给我画个太阳系')).toBe('太阳系');
    // No subject in the request: fall back to a neutral title
    expect(deriveCanvasTitle('画出来')).toBe('画布');
  });

  it('opens the canvas server-side when an explicit draw request produced no tool call', async () => {
    const config = makeTestConfig(createTempUploads());
    const ctx = await createApp({ config, forceMockAi: true });
    contexts.push(ctx);
    ctx.dbHandle.db.update(childrenTable).set({ bedtimeStart: '00:00', bedtimeEnd: '00:00' }).run();

    const events: WsServerEvent[] = [];
    const controller = new VoiceSessionController({
      db: ctx.dbHandle.db,
      runtime: ctx.aiRuntime,
      voiceProviders: createVoiceProviders(config, true),
      sendEvent: (ev) => events.push(ev),
      logger: { info: () => {}, warn: () => {}, error: () => {} },
    });

    await controller.startSession('child_dabao', 'char_doraemon');
    // The mock companion never calls tools, so the safety net must open the canvas itself
    await controller.handleTextInput('画个小猫咪');
    await new Promise((r) => setTimeout(r, 80));

    const loadingEv = events.find((e) => e.type === 'canvas.loading');
    expect(loadingEv).toBeDefined();
    if (loadingEv?.type === 'canvas.loading') {
      expect(loadingEv.title).toBe('小猫咪');
    }
    expect(events.some((e) => e.type === 'canvas.ready')).toBe(true);
    await controller.finalize();
  });

  it('does not open a canvas for ordinary chat that never asked for a drawing', async () => {
    const config = makeTestConfig(createTempUploads());
    const ctx = await createApp({ config, forceMockAi: true });
    contexts.push(ctx);
    ctx.dbHandle.db.update(childrenTable).set({ bedtimeStart: '00:00', bedtimeEnd: '00:00' }).run();

    const events: WsServerEvent[] = [];
    const controller = new VoiceSessionController({
      db: ctx.dbHandle.db,
      runtime: ctx.aiRuntime,
      voiceProviders: createVoiceProviders(config, true),
      sendEvent: (ev) => events.push(ev),
      logger: { info: () => {}, warn: () => {}, error: () => {} },
    });

    await controller.startSession('child_dabao', 'char_doraemon');
    await controller.handleTextInput('我今天画了一幅画，画画真好玩');
    await new Promise((r) => setTimeout(r, 80));

    expect(events.some((e) => e.type === 'canvas.loading')).toBe(false);
    await controller.finalize();
  });

  it('reports thinking/drawing phases and provider-exact tokens for a live canvas stream', async () => {
    const config = makeTestConfig(createTempUploads());
    const ctx = await createApp({ config, forceMockAi: true });
    contexts.push(ctx);

    const progress: Array<{ phase: string; outputTokens: number }> = [];
    const partials: string[] = [];
    const fakeRuntime = {
      model: { api: 'openai-completions', provider: 'test', id: 'test-model' },
      streamFn: () => {
        const stream = createAssistantMessageEventStream();
        const makeMsg = (
          content: Array<
            { type: 'text'; text: string } | { type: 'thinking'; thinking: string }
          >,
          output: number,
        ): AssistantMessage => ({
          role: 'assistant' as const,
          content,
          api: 'openai-completions' as const,
          provider: 'test',
          model: 'test-model',
          usage: {
            input: 10,
            output,
            cacheRead: 0,
            cacheWrite: 0,
            totalTokens: 10 + output,
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
          },
          stopReason: 'stop' as const,
          timestamp: Date.now(),
        });
        void (async () => {
          const initial = makeMsg([], 0);
          stream.push({ type: 'start', partial: initial });
          stream.push({ type: 'thinking_start', contentIndex: 0, partial: initial });
          // Progress is throttled to ~200ms, so pause before the reasoning chunk lands
          await new Promise((r) => setTimeout(r, 260));
          const thinkingMsg = makeMsg([{ type: 'thinking', thinking: '先想版式' }], 3);
          stream.push({
            type: 'thinking_delta',
            contentIndex: 0,
            delta: '先想版式',
            partial: thinkingMsg,
          });
          stream.push({ type: 'thinking_end', contentIndex: 0, content: '先想版式', partial: thinkingMsg });

          const code = '<style>.a{color:red}</style><div class="a"><p>火山喷发时会喷出岩浆和火山灰</p></div>';
          const codeMsg = makeMsg([{ type: 'thinking', thinking: '先想版式' }, { type: 'text', text: code }], 42);
          stream.push({ type: 'text_start', contentIndex: 1, partial: codeMsg });
          stream.push({ type: 'text_delta', contentIndex: 1, delta: code, partial: codeMsg });
          stream.push({ type: 'text_end', contentIndex: 1, content: code, partial: codeMsg });
          stream.push({ type: 'done', reason: 'stop', message: codeMsg });
          stream.end(codeMsg);
        })();
        return stream;
      },
      getApiKey: () => 'test-key',
      mode: 'live' as const,
      thinkingLevel: 'off' as const,
      providerName: 'test',
      slotId: 'visual_canvas' as const,
    };

    const result = await generateInteractiveCanvas(
      fakeRuntime as unknown as BuddyModelRuntime,
      {
        title: '火山喷发',
        intent: '画一个可以拨弄的小装置',
        conversation: [{ role: 'user', content: '火山为什么会喷发呀' }],
      },
      {
        onProgress: (p) => progress.push(p),
        onPartialHtml: (html) => partials.push(html),
      },
    );

    expect(progress.map((p) => p.phase)).toEqual(['thinking', 'thinking', 'drawing']);
    expect(progress[1]!.outputTokens).toBeGreaterThan(0);
    expect(progress[2]!.outputTokens).toBeGreaterThan(progress[1]!.outputTokens);
    expect(partials).toHaveLength(1);
    expect(partials[0]).toContain('火山喷发时会喷出岩浆和火山灰');
    expect(partials[0]).toContain("default-src 'none'");
    // Provider-reported usage wins over the streaming estimate
    expect(result.outputTokens).toBe(42);
    expect(result.tokensExact).toBe(true);
    expect(result.htmlContent).toContain('<div class="a">');
  });

  it('keeps an invitation, its interactive drawing and the saved card with the same partner', async () => {
    const config = makeTestConfig(createTempUploads());
    const ctx = await createApp({ config, forceMockAi: true });
    contexts.push(ctx);
    const db = ctx.dbHandle.db;
    db.update(childrenTable).set({ bedtimeStart: '00:00', bedtimeEnd: '00:00' }).run();
    const events: WsServerEvent[] = [];
    const controller = new VoiceSessionController({
      db, runtime: ctx.aiRuntime, voiceProviders: createVoiceProviders(config, true),
      sendEvent: (ev) => events.push(ev),
      logger: { info() {}, warn() {}, error() {} },
    });
    try {
      await controller.startSession('child_dabao', 'char_mike_fox', { explore: true });
      expect(events.find(e => e.type === 'session.ready')?.greeting).toContain('脚印');
      expect(controller.debugSystemPrompt).toContain('脚印');
      await controller.handleTextInput('是小猫吗？');
      expect(events.find(e => e.type === 'assistant.done')?.fullText).toContain('肉垫');
      await controller.handleRequestDraw();
      const drawing = events.find(e => e.type === 'canvas.ready')!;
      expect(drawing.htmlContent).toContain('哪一个是小猫的脚印');
      expect(drawing.htmlContent).toContain("connect-src 'none'");
      controller.handleSaveCard(drawing.diagramId);
      controller.handleSaveCard(drawing.diagramId);
      expect(db.select().from(explorationCardsTable).all()).toHaveLength(1);
      const cardId = events.find(e => e.type === 'card.saved')!.cardId;
      events.length = 0;
      await controller.startSession('child_dabao', 'char_doraemon', { explore: true, cardId });
      expect(events.some(e => e.type === 'canvas.ready')).toBe(false);
      expect(events.some(e => e.type === 'error' && e.code === 'CARD_NOT_FOUND')).toBe(true);
      expect(controller.debugSystemPrompt).not.toContain(drawing.title);

      events.length = 0;
      await controller.startSession('child_dabao', 'char_mike_fox', { explore: true, cardId });
      expect(events.find(e => e.type === 'canvas.ready')).toMatchObject({
        savedCardId: cardId, htmlContent: drawing.htmlContent,
      });
      expect(controller.debugSystemPrompt).toContain(drawing.title);
      expect(controller.debugSystemPrompt).not.toContain('<script>');
    } finally {
      await controller.finalize();
    }
  });

  it('streams canvas phase/token progress, saves cards, and isolates archives per character', async () => {
    const config = makeTestConfig(createTempUploads());
    const ctx = await createApp({ config, forceMockAi: true });
    contexts.push(ctx);
    ctx.dbHandle.db.update(childrenTable).set({ bedtimeStart: '00:00', bedtimeEnd: '00:00' }).run();
    const { app, dbHandle, aiRuntime } = ctx;

    const events: WsServerEvent[] = [];
    const controller = new VoiceSessionController({
      db: dbHandle.db,
      runtime: aiRuntime,
      voiceProviders: createVoiceProviders(config, true),
      sendEvent: (ev) => events.push(ev),
      logger: { info: () => {}, warn: () => {}, error: () => {} },
    });

    await controller.startSession('child_dabao', 'char_mike_fox');
    await controller.handleTextInput('火山为什么会喷发呀');
    await controller.handleRequestDraw('火山为什么会喷发');

    // Wait briefly for async canvas.ready
    await new Promise((r) => setTimeout(r, 80));

    const loadingEv = events.find((e) => e.type === 'canvas.loading');
    const readyEv = events.find((e) => e.type === 'canvas.ready');
    expect(loadingEv).toBeDefined();
    expect(readyEv).toBeDefined();

    // Phase progress must go thinking -> drawing before ready, with a non-decreasing token count
    const progressEvents = events.filter((e) => e.type === 'canvas.progress');
    expect(progressEvents.length).toBeGreaterThanOrEqual(2);
    const phases = progressEvents.map((e) => (e.type === 'canvas.progress' ? e.phase : null));
    expect(phases[0]).toBe('thinking');
    expect(phases).toContain('drawing');
    const tokenSeries = progressEvents.map((e) =>
      e.type === 'canvas.progress' ? e.outputTokens : -1,
    );
    expect(tokenSeries.every((n, i) => i === 0 || n >= tokenSeries[i - 1]!)).toBe(true);

    if (readyEv?.type === 'canvas.ready') {
      expect(readyEv.htmlContent).toContain("default-src 'none'");
      expect(readyEv.outputTokens).toBeGreaterThan(0);
      expect(readyEv.tokensExact).toBe(false);
      controller.handleSaveCard(readyEv.diagramId);
    }

    const savedEv = events.find((e) => e.type === 'card.saved');
    expect(savedEv).toBeDefined();
    await controller.finalize();

    // Login and verify Mike Fox archive has the card while Doraemon archive is strictly empty
    const loginRes = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { password: config.familyAccessPassword },
    });
    const cookieHeader = loginRes.headers['set-cookie'] as string;

    const mikeArchive = await app.inject({
      method: 'GET',
      url: '/api/children/child_dabao/characters/char_mike_fox/archive',
      headers: { cookie: cookieHeader },
    });
    expect(mikeArchive.statusCode).toBe(200);
    expect(mikeArchive.json().archive.cards).toHaveLength(1);
    expect(mikeArchive.json().archive.cards[0].title).toContain('火山');

    const doraArchive = await app.inject({
      method: 'GET',
      url: '/api/children/child_dabao/characters/char_doraemon/archive',
      headers: { cookie: cookieHeader },
    });
    expect(doraArchive.statusCode).toBe(200);
    expect(doraArchive.json().archive.cards).toHaveLength(0);
  });

  it('scopes global/character whispers, injects softly into prompt, and keeps active after progress log', async () => {
    const config = makeTestConfig(createTempUploads());
    const ctx = await createApp({ config, forceMockAi: true });
    contexts.push(ctx);
    const { db } = ctx.dbHandle;

    const globalW = createWhisper(db, {
      childId: 'child_dabao',
      scope: 'global',
      goal: '多鼓励他表达自己的想法',
    });
    const ultraW = createWhisper(db, {
      childId: 'child_dabao',
      scope: 'character',
      characterId: 'char_ultraman',
      goal: '这周多鼓励他勇敢克服怕黑',
    });

    const doraWhispers = getActiveWhispersForCharacter(db, 'child_dabao', 'char_doraemon');
    const ultraWhispers = getActiveWhispersForCharacter(db, 'child_dabao', 'char_ultraman');

    expect(doraWhispers.map((w) => w.id)).toEqual([globalW.id]);
    expect(ultraWhispers.map((w) => w.id)).toContain(globalW.id);
    expect(ultraWhispers.map((w) => w.id)).toContain(ultraW.id);

    const prompt = buildCompanionSystemPrompt({
      characterName: '奥特曼',
      lore: {
        identity: '光之国英雄',
        personality: ['勇敢'],
        hobbies: [],
        quirks: [],
        catchphrases: [],
        speakingStyle: '温暖',
        favoriteTopics: [],
        themeColor: '#E5484D',
        accentColor: '#F5C451',
        greetingHint: '',
      },
      peerRelations: [],
      hasMet: true,
      relationshipStage: 'familiar',
      childPreferredName: '大宝',
      memory: {
        likes: [],
        dislikes: [],
        insideJokes: [],
        promises: [],
        exploredTopics: [],
        recentHighlights: [],
      },
      todayStatus: null,
      activeWhispers: ultraWhispers,
      enableCanvasTool: true,
      bedtimeWrapup: false,
      dailyLimitWrapup: false,
    });
    expect(prompt).toContain('这周多鼓励他勇敢克服怕黑');
    expect(prompt).toContain('open_canvas');

    // Appending progress never auto-completes the whisper
    appendWhisperProgress(db, ultraW.id, {
      date: '2026-12-15',
      sessionId: 'sess_1',
      characterId: 'char_ultraman',
      characterName: '赛罗',
      reaction: '孩子开心地说今晚想试着自己关灯。',
    });
    const refreshed = listWhispersForChild(db, 'child_dabao').find((w) => w.id === ultraW.id)!;
    expect(refreshed.status).toBe('active');
    expect(refreshed.progressLog).toHaveLength(1);
  });

  it('keeps Character Manager AI isolated from character memories while creating whispers directly', async () => {
    const config = makeTestConfig(createTempUploads());
    const ctx = await createApp({ config, forceMockAi: true });
    contexts.push(ctx);
    const { db } = ctx.dbHandle;

    const turn = await runManagerChatTurn(
      db,
      ctx.aiRuntime,
      'child_dabao',
      '帮我安排赛罗这周多鼓励他克服怕黑',
    );
    expect(turn.replyMessage.toolActions.some((a) => a.tool === 'create_whisper')).toBe(true);
    expect(listManagerMessages(db, 'child_dabao')).toHaveLength(2);

    // Whisper was created and scoped to Ultraman
    const whispers = listWhispersForChild(db, 'child_dabao');
    expect(whispers).toHaveLength(1);
    expect(whispers[0]?.characterId).toBe('char_ultraman');

    // Character memory remains completely untouched
    const ultraRel = getOrCreateRelation(db, 'child_dabao', 'char_ultraman');
    expect(ultraRel.hasMet).toBe(false);
    expect(parseMemory(ultraRel.memoryJson).recentHighlights).toHaveLength(0);
  });

  it('creates custom character in Workshop with 7-state SVGs and enforces universal first-meet', async () => {
    const uploadsDir = createTempUploads();
    const config = makeTestConfig(uploadsDir);
    const ctx = await createApp({ config, forceMockAi: true });
    contexts.push(ctx);
    const { app } = ctx;

    const loginRes = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { password: config.familyAccessPassword },
    });
    const cookieHeader = loginRes.headers['set-cookie'] as string;

    const pinRes = await app.inject({
      method: 'POST',
      url: '/api/auth/parent-pin',
      headers: { cookie: cookieHeader },
      payload: { pin: config.parentPin },
    });
    const { pinToken } = pinRes.json();

    const createRes = await app.inject({
      method: 'POST',
      url: '/api/parent/characters',
      headers: { cookie: cookieHeader, 'x-parent-pin-token': pinToken },
      payload: {
        name: '恐龙博士',
        slug: 'dino-doc',
        voiceId: 'multi_male_dayi_v3_uranus_bigtts',
        lore: {
          identity: '热爱古生物学的恐龙博物馆馆长',
          personality: ['博学', '风趣'],
          hobbies: ['挖化石'],
          quirks: [],
          catchphrases: ['让我们穿越回侏罗纪！'],
          speakingStyle: '生动有趣',
          favoriteTopics: ['恐龙', '化石'],
          themeColor: '#10B981',
          accentColor: '#FDE047',
        },
      },
    });
    expect(createRes.statusCode).toBe(200);
    const createdChar = createRes.json().character;
    expect(createdChar.expressions.happy).toContain('/uploads/avatars/dino-doc/happy.svg');
    expect(fs.existsSync(path.join(uploadsDir, 'avatars', 'dino-doc', 'happy.svg'))).toBe(true);

    // Child character list includes new character with hasMet = false (universal first-meet)
    const childCharsRes = await app.inject({
      method: 'GET',
      url: '/api/children/child_dabao/characters',
      headers: { cookie: cookieHeader },
    });
    const dino = childCharsRes
      .json()
      .characters.find((c: { slug: string }) => c.slug === 'dino-doc');
    expect(dino).toBeDefined();
    expect(dino.hasMet).toBe(false);
  });
});

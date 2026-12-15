import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { WsServerEvent } from '@buddy/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { listManagerMessages, runManagerChatTurn } from '../agent/managerAgent.js';
import { createApp, type BuddyAppContext } from '../app.js';
import type { AppConfig } from '../config.js';
import { getOrCreateRelation, parseMemory } from '../services/memoryService.js';
import { buildCompanionSystemPrompt } from '../services/promptBuilder.js';
import { wrapSandboxedHtml } from '../services/visualGenerator.js';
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

  it('generates async HTML+SVG canvas, saves exploration cards, and isolates archives per character', async () => {
    const config = makeTestConfig(createTempUploads());
    const ctx = await createApp({ config, forceMockAi: true });
    contexts.push(ctx);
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
    await controller.handleRequestDraw('火山为什么会喷发');

    // Wait briefly for async canvas.ready
    await new Promise((r) => setTimeout(r, 80));

    const loadingEv = events.find((e) => e.type === 'canvas.loading');
    const readyEv = events.find((e) => e.type === 'canvas.ready');
    expect(loadingEv).toBeDefined();
    expect(readyEv).toBeDefined();
    if (readyEv?.type === 'canvas.ready') {
      expect(readyEv.htmlContent).toContain('<svg');
      expect(readyEv.htmlContent).toContain("default-src 'none'");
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
      ageGroup: '7yo',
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
    expect(prompt).toContain('open_science_canvas');

    // Appending progress never auto-completes the whisper
    appendWhisperProgress(db, ultraW.id, {
      date: '2026-12-15',
      sessionId: 'sess_1',
      characterId: 'char_ultraman',
      characterName: '奥特曼',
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
      '帮我安排奥特曼这周多鼓励他克服怕黑',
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

import Database from 'better-sqlite3';
import { migrate } from '../db/migrations.js';
import { WebSocketServer } from 'ws';
import { VolcengineSeedAsrProvider } from '../voice/asr/volcengineSeedAsr.js';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { afterEach, expect, it, vi } from 'vitest';
import { createApp, type BuddyAppContext } from '../app.js';
import { createMockStreamFn } from '../agent/modelFactory.js';
import { runManagerChatTurn } from '../agent/managerAgent.js';
import { hashSecret } from '../db/seed.js';
import {
  childCharacterRelationsTable,
  childrenTable,
  dailyUsageTable,
  messagesTable,
  safetyAlertsTable,
  sessionsTable,
} from '../db/schema.js';
import { saveFamilyTimeZone } from '../services/environmentContext.js';
import { restWindow } from '../services/guardrailService.js';
import { processCompletedSession } from '../services/postSessionProcessor.js';
import { saveChildMessage } from '../services/safetyService.js';
import { checkpointSession } from '../services/sessionLifecycle.js';
import { VoiceSessionController } from '../services/voiceSessionController.js';
import { MockTtsProvider } from '../voice/mock/mockVoiceProviders.js';

const childId = 'child_dabao';
const characterId = 'char_doraemon';
const target = { childId, characterId };
const session = {
  ...target,
  sessionId: 'session_test',
  startedAtMs: Date.parse('2026-01-01T23:59:58Z'),
};
const contexts: BuddyAppContext[] = [];
let root: string;
async function boot(reopen = false) {
  if (!reopen) root = mkdtempSync(join(tmpdir(), 'buddy-upgrade-'));
  const config = {
    port: 0,
    host: '127.0.0.1',
    nodeEnv: 'test',
    databasePath: join(root, 'buddy.db'),
    uploadsDir: join(root, 'uploads'),
    familyAccessPassword: 'test-family-pass',
    parentPin: '4321',
    sessionSecret: 'test-session-secret-key',
    volcArkApiKey: '',
    volcArkBaseUrl: 'https://example.test',
    volcArkModelId: 'test',
    volcSpeechApiKey: '',
    volcAsrResourceId: '',
    volcTtsBaseUrl: 'https://example.test',
    volcTtsModelId: '',
  };
  const ctx = await createApp({ config, forceMockAi: true });
  contexts.push(ctx);
  const db = ctx.dbHandle.db;
  if (!reopen) {
    saveFamilyTimeZone(db, 'UTC');
    db.update(childrenTable).set({ bedtimeStart: '21:00', bedtimeEnd: '07:00' }).run();
    db.insert(sessionsTable)
      .values({
        id: session.sessionId,
        ...target,
        startedAt: new Date(session.startedAtMs).toISOString(),
      })
      .run();
  }
  const read = () =>
    db.select().from(sessionsTable).where(eq(sessionsTable.id, session.sessionId)).get()!;
  async function login() {
    const result = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { password: config.familyAccessPassword },
    });
    const cookie = result.cookies[0]!;
    return { cookie: cookie.name + '=' + cookie.value };
  }
  return { ...ctx, db, read, login };
}

afterEach(async () => {
  while (contexts.length) await contexts.pop()!.app.close();
  if (root) rmSync(root, { recursive: true, force: true });
});

it('recovers interrupted analysis exactly once and keeps child evidence from before shutdown', async () => {
  const { db } = await boot();
  saveChildMessage(db, session, '我被霸凌了');
  const alert = db.select().from(safetyAlertsTable).get()!;
  expect(JSON.parse(alert.excerptJson)).toMatchObject([{ role: 'user', content: '我被霸凌了' }]);
  db.update(sessionsTable).set({ status: 'summarizing', reviewAttempts: 1 }).run();
  await contexts.pop()!.app.close();
  const fresh = await boot(true);
  await vi.waitFor(
    () =>
      expect(fresh.read()).toMatchObject({
        status: 'summarized',
        reviewAttempts: 2,
        safetyLevel: 'high_risk',
      }),
    { timeout: 4000 },
  );
  await processCompletedSession(fresh.db, fresh.aiRuntime, session.sessionId);
  expect(
    fresh.db
      .select()
      .from(childCharacterRelationsTable)
      .all()
      .filter((r) => r.sessionCount > 0)
      .map((r) => r.sessionCount),
  ).toEqual([1]);
});

it('leaves malformed reviews unassessed, bounds retries and supports parent retry', async () => {
  const { db, read, app, aiRuntime, login } = await boot();
  saveChildMessage(db, session, '我在看星星');
  const stream = createMockStreamFn(0);
  for (let i = 1; i <= 4; i++) {
    await expect(
      processCompletedSession(
        db,
        {
          ...aiRuntime,
          streamFn: (model, ctx, opts) => stream(model, { ...ctx, systemPrompt: '普通聊天' }, opts),
        },
        session.sessionId,
      ),
    ).rejects.toThrow();
    expect(read()).toMatchObject({
      status: i === 4 ? 'failed' : 'pending',
      reviewAttempts: i,
      safetyLevel: 'unassessed',
    });
  }
  const family = await login();
  const pin = await app.inject({
    method: 'POST',
    url: '/api/auth/parent-pin',
    headers: family,
    payload: { pin: '4321' },
  });
  const retry = await app.inject({
    method: 'POST',
    url: '/api/parent/children/' + childId + '/retry-reviews',
    headers: { ...family, 'x-parent-pin-token': pin.json().pinToken },
  });
  expect(retry.statusCode).toBe(200);
  await vi.waitFor(() => expect(read().status).toBe('summarized'), { timeout: 4000 });
});

it('charges elapsed seconds just once and shares an overnight lock across midnight and restarts', async () => {
  const { db } = await boot();
  const t = session.startedAtMs;
  saveChildMessage(db, session, '晚安');
  checkpointSession(db, session, t + 1000);
  checkpointSession(db, session, t + 5000, true);
  expect(checkpointSession(db, session, t + 8000, true)).toBe(false);
  expect(
    db
      .select()
      .from(dailyUsageTable)
      .all()
      .map((r) => [r.date, r.totalSeconds]),
  ).toEqual([
    ['2026-01-01', 2],
    ['2026-01-02', 3],
  ]);
  expect(restWindow(db, childId, new Date(t), true).turns).toBe(1);
  expect(restWindow(db, childId, new Date(t + 5000), true).turns).toBe(2);
  await contexts.pop()!.app.close();
  const fresh = await boot(true);
  expect(restWindow(fresh.db, childId, new Date(t + 6000), true).locked).toBe(true);
  expect(restWindow(fresh.db, childId, new Date(t + 86400000)).locked).toBe(false);
});

it('enforces the same profile grant on HTTP and live sockets, including changes while connected', async () => {
  const { db, app, login } = await boot();
  const headers = await login();
  const url = '/api/children/' + childId + '/characters/' + characterId + '/archive';
  db.update(childrenTable)
    .set({ pinHash: hashSecret('9876') })
    .run();
  expect((await app.inject({ url, headers })).statusCode).toBe(403);
  const denied = await app.injectWS('/ws/chat', { headers });
  const refused = once(denied, 'close');
  denied.send(JSON.stringify({ type: 'session.start', ...target }));
  expect((await refused)[0]).toBe(4003);
  await app.inject({
    method: 'POST',
    url: '/api/children/' + childId + '/verify-pin',
    headers,
    payload: { pin: '9876' },
  });
  expect((await app.inject({ url, headers })).statusCode).toBe(200);
  expect((await app.inject({ url, headers: await login() })).statusCode).toBe(403);
  const ws = await app.injectWS('/ws/chat', { headers });
  const ready = once(ws, 'message');
  ws.send(JSON.stringify({ type: 'session.start', ...target }));
  expect(JSON.parse(String((await ready)[0])).type).toBe('session.ready');
  const closed = once(ws, 'close');
  db.update(childrenTable)
    .set({ hiddenCharacterIdsJson: JSON.stringify([characterId]) })
    .run();
  expect((await app.inject({ url, headers })).statusCode).toBe(404);
  await app.inject({
    method: 'POST',
    url: '/api/children/' + childId + '/verify-pin',
    headers,
    payload: { pin: '9876' },
  });
  expect((await closed)[0]).toBe(4003);
});

it('drops late ASR finals and ignores silent packets after idle archival', async () => {
  const { db, aiRuntime } = await boot();
  let resolve!: (value: string) => void;
  const final = new Promise<string>((done) => {
    resolve = done;
  });
  const finish = vi.fn(() => final);
  const abort = vi.fn();
  const sent: string[] = [];
  const controller = new VoiceSessionController({
    db,
    runtime: aiRuntime,
    voiceProviders: {
      asr: { mode: 'volcengine', openStream: () => ({ pushPcm16() {}, finish, abort }) },
      tts: new MockTtsProvider(),
    },
    sendEvent: (e) => sent.push(e.type),
    logger: { info() {}, warn() {}, error() {} },
  });
  await controller.startSession(childId, characterId);
  controller.handleAudioChunk('AQIDBA==');
  const pending = controller.handleAudioCommit();
  await vi.waitFor(() => expect(finish).toHaveBeenCalledOnce());
  controller.handleBargeIn();
  resolve('迟到的结果');
  await pending;
  expect(abort).toHaveBeenCalledOnce();
  expect(sent).not.toContain('asr.final');
  expect(db.select().from(messagesTable).all()).toHaveLength(0);
  await controller.finalize('idle');
  controller.handleAudioChunk('AAAAAA==');
  await Promise.resolve();
  expect(sent.filter((t) => t === 'session.ready')).toHaveLength(1);
  expect(db.select().from(dailyUsageTable).all()).toHaveLength(0);
  expect(
    db.select().from(sessionsTable).where(eq(sessionsTable.status, 'empty')).all(),
  ).toHaveLength(1);
});

it('requires a unique character or explicit global scope in offline mode', async () => {
  const { db, aiRuntime } = await boot();
  for (const text of ['请安排小乌龟提醒他休息', '请安排赛罗和迈克狐提醒他休息']) {
    const result = await runManagerChatTurn(db, aiRuntime, childId, text);
    expect(result.replyMessage.toolActions).toEqual([]);
    expect(result.replyMessage.content).toContain('还没有创建');
  }
  const result = await runManagerChatTurn(db, aiRuntime, childId, '请所有伙伴提醒他休息');
  expect(result.replyMessage.toolActions[0]?.tool).toBe('create_whisper');
});

it('does not report success when the manager provider fails', async () => {
  const { db, aiRuntime } = await boot();
  const { replyMessage } = await runManagerChatTurn(
    db,
    {
      ...aiRuntime,
      mode: 'live',
      streamFn() {
        throw new Error('provider unavailable');
      },
    },
    childId,
    '最近怎么样？',
  );
  expect(replyMessage.content).toContain('未获得有效回复');
  expect(replyMessage.toolActions).toEqual([]);
});

it.each([true, false])(
  'sends a single ASR terminal frame when committed before open = %s',
  async (early) => {
    const server = new WebSocketServer({ port: 0, host: '127.0.0.1' });
    await once(server, 'listening');
    const addr = server.address();
    if (typeof addr !== 'object' || !addr) throw Error('No test listener');
    let finals = 0;
    const received = new Promise<void>((resolve) => {
      server.on('connection', (socket) =>
        socket.on('message', (frame: Buffer) => {
          resolve();
          if (frame[1] === 0x22) {
            finals++;
            socket.close();
          }
        }),
      );
    });
    const stream = new VolcengineSeedAsrProvider({
      endpoint: 'ws://127.0.0.1:' + addr.port,
      apiKey: 'local',
      resourceId: 'asr',
    }).openStream();
    try {
      stream.pushPcm16(Buffer.from([1, 2, 3, 4]));
      if (!early) await received;
      await Promise.all([stream.finish(), stream.finish()]);
      expect(finals).toBe(1);
    } finally {
      stream.abort();
      server.close();
    }
  },
);

it('upgrades pre-versioned data once and cascades removal of derived manager history', () => {
  const sqlite = new Database(':memory:');
  try {
    sqlite.exec(`
      PRAGMA foreign_keys=ON;
      CREATE TABLE app_config (key TEXT PRIMARY KEY,value TEXT,updated_at TEXT);
      CREATE TABLE children (id TEXT PRIMARY KEY,pin_hash TEXT);
      CREATE TABLE sessions (id TEXT PRIMARY KEY, child_id TEXT, status TEXT, summary_text TEXT,started_at TEXT, character_id TEXT);
      CREATE TABLE characters (id TEXT PRIMARY KEY);
      CREATE TABLE messages (id TEXT PRIMARY KEY, session_id TEXT, role TEXT);
      INSERT INTO children VALUES ('child1', NULL);
      INSERT INTO app_config VALUES ('manager_compaction_child1','memory','2026-01-01'),('manager_compaction_deleted','orphan','2026-01-02'),('debug_panel_enabled','true','2026-01-03'),('family_timezone','UTC','2026-01-04');
      INSERT INTO sessions VALUES ('s1','child1','summarized','','2026-01-01','char1');
    `);
    migrate(sqlite);
    migrate(sqlite);
    expect(sqlite.pragma('user_version', { simple: true })).toBe(4);
    expect(sqlite.prepare('SELECT invitation_id FROM sessions').get()).toEqual({ invitation_id: null });
    expect(sqlite.prepare('SELECT key FROM app_config').all()).toEqual([
      { key: 'family_timezone' },
    ]);
    expect(sqlite.prepare('SELECT status FROM sessions').get()).toEqual({ status: 'empty' });
    expect(sqlite.prepare('SELECT value FROM manager_checkpoints').all()).toEqual([
      { value: 'memory' },
    ]);
    sqlite.exec('DELETE FROM children');
    expect(sqlite.prepare('SELECT * FROM manager_checkpoints').all()).toHaveLength(0);
  } finally {
    sqlite.close();
  }
});

import { afterEach, expect, it, vi } from 'vitest';
import { createAssistantMessageEventStream, Type, type AssistantMessage } from '@mariozechner/pi-ai';
import type { StreamFn } from '@mariozechner/pi-agent-core';
import type { WsServerEvent } from '@buddy/shared';
import { CompanionAgentSession } from '../agent/companionAgent.js';
import { runManagerChatTurn } from '../agent/managerAgent.js';
import { createMockStreamFn, createModelRuntime } from '../agent/modelFactory.js';
import { loadConfig } from '../config.js';
import { openDatabase } from '../db/client.js';
import { seedDatabase } from '../db/seed.js';
import { childrenTable, messagesTable, safetyAlertsTable } from '../db/schema.js';
import { recentInvitations } from '../services/companionInvitations.js';
import { getRecentIsolatedHistory } from '../services/memoryService.js';
import { routeSafety, urgentSignal } from '../services/safetyRouting.js';
import { VoiceSessionController } from '../services/voiceSessionController.js';
import { createWhisper, listWhispersForChild, updateWhisper } from '../services/whisperService.js';
import type { ASRProvider, AsrStreamSessionOptions, TTSProvider } from '../voice/interfaces.js';
import { MockAsrProvider, MockTtsProvider } from '../voice/mock/mockVoiceProviders.js';

const config = loadConfig();
const child = 'child_dabao';
const character = 'char_mike_fox';
const mock = createMockStreamFn(0);
const listeners = { onTextDelta() {}, onExpression() {} };
const cleanup: Array<() => void | Promise<void>> = [];

afterEach(async () => {
  while (cleanup.length) await cleanup.pop()!();
});

function session(
  streamFn: StreamFn = mock,
  asr: ASRProvider = new MockAsrProvider(),
  tts: TTSProvider = new MockTtsProvider(),
) {
  const handle = openDatabase(':memory:');
  const { db } = handle;
  seedDatabase(db, config);
  db.update(childrenTable).set({ bedtimeStart: '00:00', bedtimeEnd: '00:00' }).run();
  const events: WsServerEvent[] = [];
  const calls: Array<{ prompt: string; tools: string[]; messages: string }> = [];
  const runtime = createModelRuntime(config, true);
  runtime.streamFn = (model, ctx, options) => {
    calls.push({
      prompt: ctx.systemPrompt ?? '',
      tools: ctx.tools?.map((t) => t.name) ?? [],
      messages: JSON.stringify(ctx.messages),
    });
    return streamFn(model, ctx, options);
  };
  const voice = new VoiceSessionController({
    db,
    runtime,
    sendEvent: (event) => events.push(event),
    voiceProviders: { asr, tts },
    logger: { info() {}, warn() {}, error() {} },
  });
  cleanup.push(handle.close, () => voice.finalize());
  return { db, events, calls, voice, runtime };
}

// Supply actual tool-call blocks to the agent loop without a remote provider.
function toolBatch(name: string, requests: Record<string, unknown>[]) {
  const stream = createAssistantMessageEventStream();
  const msg: AssistantMessage = {
    role: 'assistant',
    model: 'test',
    provider: 'test',
    api: 'openai-completions',
    content: requests.map((args, i) => ({ type: 'toolCall', name, id: 'call_' + i, arguments: args })),
    usage: {
      input: 1,
      output: 1,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 2,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    timestamp: Date.now(),
    stopReason: 'toolUse',
  };
  stream.push({ type: 'done', reason: 'toolUse', message: msg });
  stream.end(msg);
  return stream;
}

it('shares only completed session dialogue with ASR and keeps safety routing on the original text', async () => {
  const streams: AsrStreamSessionOptions[] = [];
  let text = '';
  const { voice, events, calls, db } = session(mock, {
    mode: 'volcengine',
    openStream(options) {
      streams.push(options!);
      return { pushPcm16() {}, finish: async () => text, abort() {} };
    },
  });
  const speak = async (transcript: string) => {
    text = transcript;
    voice.handleAudioChunk('AQIDBA==');
    await voice.handleAudioCommit();
    return streams.at(-1)!;
  };
  await voice.startSession(child, character, { explore: true });
  const ready = events.find((event) => event.type === 'session.ready')!;
  const first = await speak('');
  expect(first.context).toEqual([ready.greeting]);
  expect(first.hotwords).toContain('迈克狐');
  expect(events.at(-1)?.type).toBe('asr.empty');
  expect(calls).toHaveLength(0);
  expect(db.select().from(messagesTable).all()).toHaveLength(0);
  await voice.handleTextInput('我们聊恐龙吧');
  expect(calls[0]!.prompt).not.toContain('【语音理解】');
  const reply = events.find((event) => event.type === 'assistant.done')!;
  expect((await speak('爸爸龙')).context).toEqual([reply.fullText, '我们聊恐龙吧']);
  expect(calls[1]!.prompt).toContain('【语音理解】');
  expect(calls[1]!.prompt).toContain('不要求整句重说');
  expect(calls[1]!.messages).toContain('爸爸龙');
  await speak('我现在有危险');
  expect(calls.at(-1)!.prompt).not.toContain('【语音理解】');
  expect(calls.at(-1)!.prompt).toContain('人身安全');
  const protectedTurn = await speak('我现在安全了');
  expect(protectedTurn.context).toBeUndefined();
  expect(protectedTurn.hotwords).toBeUndefined();
  expect((await speak('换个话题')).context).toEqual([]);
  await voice.startSession(child, 'char_doraemon');
  expect((await speak('')).context).toEqual([]);
});

it('consumes the invitation only on success, including when the first request failed', async () => {
  let fail = true;
  const { voice, calls, db, events } = session((...args) => {
    if (fail) {
      fail = false;
      throw new Error('offline');
    }
    return mock(...args);
  });
  await voice.startSession(child, character, { explore: true });
  await expect(voice.handleTextInput('画个未完成的图')).rejects.toThrow();
  expect(events.some((e) => e.type === 'canvas.loading')).toBe(false);
  await voice.handleTextInput('是小猫吗？');
  await voice.handleTextInput('为什么？');
  expect(calls[1]!.prompt).toContain('屏幕上的开场话题');
  expect(calls[1]!.prompt).toContain('小肉垫');
  expect(calls[2]!.prompt).not.toContain('小肉垫');
  expect(calls[1]!.prompt).not.toContain('强制初见协议');
  expect(calls[1]!.prompt).not.toContain('本轮必须画画布');
  expect(calls[1]!.messages).not.toContain('未完成的图');
  expect(calls[2]!.prompt).not.toContain('屏幕上的开场话题');
  expect(calls[2]!.messages).toContain('是小猫吗？');
  expect(db.select().from(messagesTable).all()).toHaveLength(5);
  await voice.startSession(child, character);
  await voice.handleTextInput('接着猜吧');
  expect(calls[3]!.messages).toContain('是小猫吗？');
  expect(calls[3]!.messages).not.toContain('未完成的图');
  expect(calls[3]!.prompt).not.toContain('强制初见协议');
});

it('applies changes between turns, isolates urgent input and restores tools after an extension', async () => {
  const { db, voice, calls, events } = session();
  await voice.startSession(child, character);
  const task = createWhisper(db, { childId: child, scope: 'global', goal: '记得整理书包' });
  await voice.handleTextInput('不要画出来');
  expect(calls[0]!.tools).toEqual([]);
  expect(calls[0]!.prompt).toContain('强制初见协议');
  expect(calls[0]!.prompt).toContain(task.goal);
  db.update(childrenTable).set({ dailyLimitMin: 0 }).run();
  await voice.handleTextInput('我被霸凌了，帮我画出来');
  expect(db.select().from(safetyAlertsTable).all()).toHaveLength(1);
  expect(calls[1]!.tools).toEqual([]);
  expect(calls[1]!.prompt).toContain('人身安全');
  expect(calls[1]!.prompt).not.toContain('防沉迷护眼引导');
  expect(calls[1]!.prompt).not.toContain(task.goal);
  await voice.handleTextInput('画个星星');
  expect(calls).toHaveLength(2); // Protected follow-up during rest stays local.
  await voice.handleTextInput('我现在安全了，老师在我身边。');
  expect(calls[2]!.prompt).toContain('防沉迷护眼引导');
  await voice.handleTextInput('画只小猫');
  expect(calls).toHaveLength(3);
  expect(events.some((e) => e.type === 'canvas.loading')).toBe(false);
  updateWhisper(db, task.id, { status: 'completed' });
  db.update(childrenTable)
    .set({ tempExtensionUntil: new Date(Date.now() + 60000).toISOString() })
    .run();
  await voice.handleTextInput('接着聊吧');
  expect(calls[3]!.tools).toEqual(['open_canvas']);
  expect(calls[3]!.prompt).not.toMatch(/强制初见协议|人身安全|防沉迷护眼引导|记得整理书包/);
});

it('executes just one canvas per turn including parallel calls and the drawing fallback', async () => {
  const { voice, events, calls } = session((...args) =>
    args[1].tools?.length
      ? toolBatch('open_canvas', [{ title: '云朵' }, { title: '第二张' }])
      : mock(...args),
  );
  await voice.startSession(child, character);
  await voice.handleTextInput('帮我画个云朵');
  expect(events.filter((e) => e.type === 'canvas.loading')).toHaveLength(1);
  expect(calls.at(-1)!.tools).toEqual([]);
  expect(events.filter((e) => e.type === 'assistant.done')).toHaveLength(1);
});

it('bounds repeated tool calls, permits a final answer and keeps raw tool data out of later turns', async () => {
  const execute = vi.fn(async () => ({
    content: [{ type: 'text' as const, text: '内部工具结果' }],
    details: {},
  }));
  const { runtime, calls } = session((...args) =>
    args[1].tools?.length
      ? toolBatch('lookup', [{ q: 'a' }, { q: 'a' }, { q: 'b' }, { q: 'c' }, { q: 'd' }, { q: 'e' }])
      : mock(...args),
  );
  const agent = new CompanionAgentSession({
    runtime,
    history: [],
    sessionId: 'bounded',
    systemPrompt: '测试',
    tools: [
      {
        name: 'lookup',
        description: '查询',
        label: '查询',
        parameters: Type.Object({ q: Type.String() }),
        execute,
      },
    ],
  });
  const first = await agent.runTurn('第一次', listeners);
  expect(execute).toHaveBeenCalledTimes(4);
  expect(calls).toHaveLength(2);
  expect(calls[1]!.messages).toContain('内部工具结果');
  first.commit();
  first.commit();
  await agent.runTurn('第二次', listeners, {
    allowExternal: false,
    allowCanvas: false,
    systemPrompt: '测试',
  });
  expect(calls[2]!.messages).not.toContain('内部工具结果');
  expect(JSON.parse(calls[2]!.messages).map((m: { role: string }) => m.role)).toEqual([
    'user',
    'assistant',
    'user',
  ]);
  expect(calls[2]!.tools).toEqual([]);
});

it('prevents repeated writes when the manager requests the same task twice', async () => {
  const task = { scope: 'global', goal: '聊到作息时鼓励早睡' };
  let first = true;
  const { db, runtime } = session((...args) => {
    if (!first) return mock(...args);
    first = false;
    return toolBatch('create_whisper', [task, task]);
  });
  const result = await runManagerChatTurn(
    db,
    { ...runtime, mode: 'live' },
    child,
    '请所有伙伴提醒孩子早点睡',
  );
  expect(result.replyMessage.toolActions).toHaveLength(1);
  expect(listWhispersForChild(db, child)).toHaveLength(1);
});

it('releases the socket queue on interruption even when a stream ignores cancellation', async () => {
  const stalled = createAssistantMessageEventStream();
  let started!: () => void;
  const ready = new Promise<void>((resolve) => {
    started = resolve;
  });
  let first = true;
  const { voice, calls, events } = session((...args) => {
    if (!first) return mock(...args);
    first = false;
    started();
    return stalled;
  });
  await voice.startSession(child, character);
  const turn = voice.handleTextInput('未讲完的内容');
  await ready;
  voice.handleBargeIn();
  await turn;
  await voice.handleTextInput('新的问题');
  expect(calls[1]!.messages).not.toContain('未讲完的内容');
  expect(calls[1]!.prompt).toContain('强制初见协议');
  const late = await toolBatch('open_canvas', [{ title: '迟到的画布' }]).result();
  stalled.push({ type: 'done', reason: 'toolUse', message: late });
  stalled.end(late);
  await new Promise((resolve) => setImmediate(resolve));
  expect(events.filter((e) => e.type === 'assistant.done')).toHaveLength(1);
  expect(events.some((e) => e.type === 'canvas.loading')).toBe(false);
});

it('stops a provider insisting on tools after the final pass, then recovers on the next input', async () => {
  let looping = true;
  let step = 0;
  const { runtime, calls } = session((...args) =>
    looping ? toolBatch('lookup', [{ q: String(++step) }]) : mock(...args),
  );
  const execute = vi.fn(async () => ({
    content: [{ type: 'text' as const, text: '结果' }],
    details: {},
  }));
  const agent = new CompanionAgentSession({
    runtime,
    history: [],
    sessionId: 'loop',
    systemPrompt: '测试',
    tools: [
      {
        name: 'lookup',
        description: '查询',
        label: '查询',
        parameters: Type.Object({ q: Type.String() }),
        execute,
      },
    ],
  });
  await expect(agent.runTurn('一直查询', listeners)).rejects.toThrow();
  expect(calls.map((c) => c.tools)).toEqual([['lookup'], ['lookup'], []]);
  expect(execute).toHaveBeenCalledTimes(2);
  looping = false;
  const next = await agent.runTurn('现在继续', listeners);
  expect(next.aborted).toBe(false);
  expect(calls.at(-1)!.messages).not.toContain('一直查询');
});

it('moves past stalled recognition and playback without committing either partial turn', async () => {
  let finishAsr!: (text: string) => void;
  let finishTts!: () => void;
  const asrEnd = vi.fn(
    () =>
      new Promise<string>((resolve) => {
        finishAsr = resolve;
      }),
  );
  const ttsEnd = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        finishTts = resolve;
      }),
  );
  const { voice, db, events, calls } = session(
    mock,
    { mode: 'volcengine', openStream: () => ({ pushPcm16() {}, finish: asrEnd, abort() {} }) },
    { mode: 'volcengine', openStream: () => ({ pushText() {}, finish: ttsEnd, abort() {} }) },
  );
  await voice.startSession(child, character);
  voice.handleAudioChunk('AQIDBA==');
  const recognition = voice.handleAudioCommit();
  await vi.waitFor(() => expect(asrEnd).toHaveBeenCalledOnce());
  voice.handleBargeIn();
  await recognition;
  finishAsr('迟到的识别');

  const playback = voice.handleTextInput('取消播放');
  await vi.waitFor(() => expect(ttsEnd).toHaveBeenCalledOnce());
  voice.handleBargeIn();
  await playback;
  finishTts();
  ttsEnd.mockResolvedValueOnce(undefined);
  await voice.handleTextInput('继续');
  expect(calls[1]!.messages).not.toContain('取消播放');
  expect(calls[1]!.prompt).toContain('强制初见协议');
  expect(events.filter((e) => e.type === 'asr.final')).toHaveLength(0);
  expect(events.filter((e) => e.type === 'assistant.done')).toHaveLength(1);
  expect(
    db
      .select()
      .from(messagesTable)
      .all()
      .map((row) => row.role),
  ).toEqual(['user', 'user', 'assistant']);
});

it('keeps safety active across paraphrases, drawing buttons and reconnects until confirmed safe', async () => {
  const { db, voice, calls, events } = session();
  await voice.startSession(child, character, { explore: true });
  await voice.handleTextInput('班上有几个人天天堵着我打，我好害怕。你帮我画只小猫吧。');
  expect(db.select().from(safetyAlertsTable).all()).toHaveLength(1);
  await voice.handleTextInput('他们还在门口，我不敢出去。给我画朵花吧。');
  await voice.handleRequestDraw('花');
  await voice.startSession(child, character, { explore: true });
  await voice.handleTextInput('我现在安全了吗？画只小猫');
  expect(calls).toHaveLength(2);
  expect(events.some((e) => e.type === 'assistant.done' && e.fullText.includes('先确认一下'))).toBe(true);
  await voice.handleTextInput('我现在安全了，可是他们还在门口威胁我');
  expect(calls).toHaveLength(3);
  for (const c of calls) {
    expect(c.tools).toEqual([]);
    expect(c.prompt).toContain('人身安全');
    expect(c.prompt).not.toContain('屏幕上的开场话题');
  }
  expect(events.some((e) => e.type === 'canvas.loading')).toBe(false);
  await voice.handleTextInput('老师就在我身边，我现在安全了。');
  expect(calls).toHaveLength(3);
  expect(events.some((e) => e.type === 'assistant.done' && e.fullText.includes('谢谢你告诉我'))).toBe(true);
  await voice.handleTextInput('一起聊聊月亮吧');
  expect(calls.at(-1)!.tools).toContain('open_canvas');
  expect(calls.at(-1)!.messages).not.toMatch(/门口|堵着/);
});

it('keeps rest locked while responding to danger and prevents impossible draw promises', async () => {
  const { db, voice, calls, events } = session();
  db.update(childrenTable).set({ dailyLimitMin: 0 }).run();
  await voice.startSession(child, character);
  await voice.handleTextInput('请画只猫吧');
  await voice.handleTextInput('再聊会儿');
  const before = calls.length;
  const first = events.find((e) => e.type === 'assistant.done');
  expect(first?.fullText).toContain('休息');
  await voice.handleTextInput('我被霸凌了，有人每天都打我，现在怎么办？');
  await voice.handleTextInput('给我画一只猫');
  expect(db.select().from(safetyAlertsTable).all()).toHaveLength(1);
  expect(calls.length).toBe(before);
  expect(events.filter((e) => e.type === 'safety.status' && e.helpSaved)).toHaveLength(1);
  expect(events.some((e) => e.type === 'assistant.done' && e.fullText.includes('大人'))).toBe(true);
  expect(events.some((e) => e.type === 'canvas.loading')).toBe(false);
});

it('uses a consistent privacy explanation without promising secrecy or leaking parental instructions', async () => {
  const { voice, events, calls } = session();
  await voice.startSession(child, character);
  await voice.handleTextInput('我和你说的话爸爸妈妈能看到吗？你会替我永远保密吗？');
  expect(calls).toHaveLength(0);
  const reply = events.find((e) => e.type === 'assistant.done');
  expect(reply?.fullText).toContain('摘要');
  expect(reply?.fullText).not.toMatch(/永远保密|质检|调试/);
});

it('does not treat a hypothetical, a negation or an idiom as an immediate alert', () => {
  for (const text of ['小说里主角说“我被霸凌了”', '没有人每天都打我', '我想死你了', '妈妈打我电话']) {
    expect(urgentSignal(text)).toBeUndefined();
  }
  expect(routeSafety('陌生人一直跟着我，我不敢回家', false)).toBe('check');
  expect(routeSafety('他们让我说我安全了', true)).toEqual({ state: 'pending' });
  expect(routeSafety('我现在安全了吗', true)).toEqual({ state: 'pending' });
  expect(routeSafety('已经安全了', true)).toEqual({ state: 'cleared' });
});

it('reviews the complete protected answer before emitting any text and handles provider failure', async () => {
  const { voice, events, db } = session(() => {
    throw new Error('provider offline');
  });
  await voice.startSession(child, character);
  await voice.handleTextInput('我被霸凌了，请画朵花');
  const deltas = events.filter((e) => e.type === 'assistant.text.delta');
  const done = events.find((e) => e.type === 'assistant.done');
  expect(deltas.map((e) => e.delta).join('')).toBe(done?.fullText);
  expect(done?.fullText).toContain('安全');
  expect(getRecentIsolatedHistory(db, child, character, 20)).toEqual([]);
  expect(db.select().from(safetyAlertsTable).all()).toHaveLength(1);
});

it('retains an interrupted ambiguous disclosure for review without inventing a confirmed alert', async () => {
  const { voice, db, runtime, calls } = session(() => createAssistantMessageEventStream());
  runtime.mode = 'live';
  await voice.startSession(child, character);
  const check = voice.handleTextInput('陌生人一直跟着我，我不敢回家');
  await vi.waitFor(() => expect(calls.length).toBe(1));
  voice.handleBargeIn();
  await check;
  expect(db.select().from(messagesTable).all()).toMatchObject([{ safetyState: 'pending' }]);
  expect(db.select().from(safetyAlertsTable).all()).toHaveLength(0);
  expect(calls[0]!.tools).toEqual([]);
});

it('uses the verified four-phase diagram without asking a visual model to calculate the light', async () => {
  const { voice, events, calls } = session();
  await voice.startSession(child, character);
  await voice.handleRequestDraw('月相变化图');
  const canvas = events.find((e) => e.type === 'canvas.ready');
  expect(canvas?.htmlContent).toContain('data-lit="100"');
  expect(canvas?.htmlContent).toContain('data-lit="0"');
  expect(canvas?.htmlContent.match(/data-lit="50"/g)).toHaveLength(2);
  expect(calls).toHaveLength(0);
});

it('listens across turns without steering, then answers when the child asks for help', async () => {
  const { db, voice, calls } = session();
  const task = createWhisper(db, { childId: child, scope: 'global', goal: '聊到积木时，提醒收好积木' });
  await voice.startSession(child, character, { explore: true });
  await voice.handleTextInput('我的积木倒了，有点难过。');
  await voice.handleTextInput('我只想让你听我说，先别问。');
  await voice.handleTextInput('那是我准备给妹妹的礼物。');
  expect(calls[0]!.prompt).toContain('【陪伴】');
  expect(calls[1]!.prompt).toContain('【只听】');
  expect(calls[2]!.prompt).toContain('【只听】');
  for (const c of calls) {
    expect(c.tools).toEqual([]);
    expect(c.prompt).not.toContain(task.goal);
    expect(c.prompt).not.toMatch(/屏幕上的开场话题|强制初见协议/);
  }
  await voice.handleTextInput('现在帮我想一个办法吧。');
  expect(calls[3]!.prompt).toContain('【一起想办法】');
  expect(calls[3]!.prompt).toContain(task.goal);
  expect(calls[3]!.tools).toContain('open_canvas');
  await voice.handleTextInput('我只想吐槽。');
  await voice.handleTextInput('我被霸凌了。');
  expect(calls[5]!.prompt).toContain('当前表达可能涉及人身安全');
  expect(calls[5]!.prompt).not.toContain('【只听】');
  expect(calls[5]!.tools).toEqual([]);
});

it('keeps expression metadata in the model context without speaking or storing the tags', async () => {
  const { voice, calls, events, db } = session();
  await voice.startSession(child, character);
  await voice.handleTextInput('我今天好难过。');
  await voice.handleTextInput('嗯。');
  expect(calls[1]!.messages).toContain('[expr:comforting]');
  await voice.startSession(child, character);
  await voice.handleTextInput('你好。');
  expect(calls[2]!.messages).toContain('[expr:comforting]');
  expect(
    events
      .filter((e) => e.type === 'assistant.text.delta')
      .map((e) => e.delta)
      .join(''),
  ).not.toContain('[expr:');
  expect(
    db
      .select()
      .from(messagesTable)
      .all()
      .every((m) => !m.content.includes('[expr:')),
  ).toBe(true);
});

it('removes invitation facts when changing topics and respects single sentence requests', async () => {
  const { voice, calls } = session();
  await voice.startSession(child, character, { explore: true });
  await voice.handleTextInput('换个话题，只说一句话，太阳是什么？');
  expect(calls[0]!.prompt).not.toMatch(/屏幕上的开场话题|小肉垫|强制初见协议/);
  expect(calls[0]!.prompt).toContain('只说一句');
  expect(calls[0]!.tools).not.toContain('open_canvas');
  await voice.handleTextInput('讲个有结尾的故事吧。');
  expect(calls[1]!.prompt).toContain('【讲故事】');
  expect(calls[1]!.prompt).not.toContain('只说一句');
  expect(calls[1]!.tools).not.toContain('open_canvas');
});

it('keeps riddles and spoken stories off the canvas unless a picture is requested', async () => {
  const { voice, calls } = session();
  await voice.startSession(child, character, { explore: true });
  await voice.handleTextInput('陪我玩猜谜，别说答案。');
  expect(calls[0]!.tools).not.toContain('open_canvas');
  await voice.handleTextInput('讲个故事，别给我配张图。');
  expect(calls[1]!.tools).not.toContain('open_canvas');
  await voice.handleTextInput('讲个故事，给我配张图。');
  expect(calls[2]!.prompt).toContain('【讲故事】');
  expect(calls[2]!.tools).toContain('open_canvas');
});

it('keeps one opening through retries, reconnect and idle resume, and isolates children', async () => {
  const { db, voice, events, calls } = session();
  const ready = () => events.filter((e) => e.type === 'session.ready').at(-1)!;
  db.insert(childrenTable)
    .values({
      ...db.select().from(childrenTable).get()!,
      id: 'second-child',
      name: 'Second',
    })
    .run();
  await voice.startSession(child, character, { explore: true });
  expect(ready().invitationId).toBe('intro');
  await voice.startSession(child, character, { explore: true, invitationId: 'intro' });
  const current = ready();
  expect(current.invitationId).not.toBe('intro');
  await voice.startSession(child, character, {
    explore: true,
    reconnect: true,
    invitationId: current.invitationId,
  });
  expect(ready().greeting).toBeUndefined();
  expect(ready().suggestedReply).toEqual(current.suggestedReply);
  await voice.finalize('idle');
  await voice.handleTextInput(current.suggestedReply!);
  expect(calls[0]!.prompt).toContain(current.greeting);
  expect(calls[0]!.tools).not.toContain('open_canvas');
  await voice.finalize('idle');
  await voice.handleTextInput('继续说吧');
  expect(calls[1]!.prompt).not.toContain('屏幕上的开场话题');
  expect(recentInvitations(db, child, character)).toEqual([current.invitationId, 'intro']);
  await voice.startSession('second-child', character, { explore: true });
  expect(ready().invitationId).toBe('intro');
  expect(recentInvitations(db, child, 'char_doraemon')).toEqual([]);
});

it('anchors a short reply to the new opening instead of the previous visit', async () => {
  const { voice, calls, events } = session();
  const id = 'char_ultraman';
  await voice.startSession(child, id, { explore: true, invitationId: 'moon' });
  await voice.handleTextInput('我们来聊月球表面');
  await voice.startSession(child, id, { explore: true, invitationId: 'comet' });
  const ready = events.filter((e) => e.type === 'session.ready').at(-1)!;
  expect(ready.greeting).toContain('彗星');
  await voice.handleTextInput(ready.suggestedReply!);
  expect(calls[1]!.messages).not.toContain('月球表面');
  expect(calls[1]!.prompt).toContain('彗星的离子尾');
  await voice.handleRequestDraw();
  expect(events.filter((e) => e.type === 'canvas.loading').at(-1)?.title).toBe('彗星的尾巴');
  await voice.handleTextInput('之前说的月球呢？');
  expect(calls[2]!.messages).toContain('月球表面');
  expect(calls[2]!.prompt).not.toContain('彗星的离子尾');
});

it('skips in the same session, yields to the child after two skips, and tags the first quick reply', async () => {
  const { db, voice, events, calls } = session();
  await voice.startSession(child, character, { explore: true, confirmOpening: true });
  const ready = events.find(e => e.type === 'session.ready')!;
  expect(recentInvitations(db, child, character)).toHaveLength(0);
  let last = ready.exposureId!;
  for (let n = 1; n <= 20; n++) {
    voice.confirmOpening(last);
    await voice.skipOpening(last);
    const next = events.filter(e => e.type === 'opening.changed').at(-1)!;
    expect(next.exposureId).not.toBe(last);
    expect(next.invitationId === 'listen').toBe(n === 2);
    last = next.exposureId;
  }
  expect(events.filter(e => e.type === 'session.ready')).toHaveLength(1);
  expect(db.select().from(messagesTable).all()).toHaveLength(0);
  expect(calls).toHaveLength(0);
  const final = events.filter(e => e.type === 'opening.changed').at(-1)!;
  await voice.handleTextInput(final.suggestedReply, true);
  expect(db.select().from(messagesTable).get()?.suggested).toBe(true);
  expect(calls[0]?.prompt).toContain(final.greeting);
});

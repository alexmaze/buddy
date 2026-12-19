import type { EventEmitter } from 'node:events';
import zlib from 'node:zlib';
import { DEFAULT_ASR_ENDPOINT } from '@buddy/shared';
import { expect, it, vi } from 'vitest';
import { asrHints, rememberAsrTurn } from '../services/asrHints.js';
import { VolcengineSeedAsrProvider } from '../voice/asr/volcengineSeedAsr.js';

let socket: EventEmitter;
let sent: Buffer[];
vi.mock('ws', async () => {
  const { EventEmitter } = await import('node:events');
  return {
    default: class extends EventEmitter {
      static OPEN = 1;
      readyState = 1;
      constructor() {
        super();
        socket = this;
        sent = [];
      }
      send(data: Buffer) {
        sent.push(data);
      }
      close() {
        this.readyState = 3;
      }
    },
  };
});

function respond(text: string, final = false) {
  const payload = zlib.gzipSync(JSON.stringify({ result: { text } }));
  const header = Buffer.alloc(12);
  header.set([0x11, final ? 0x93 : 0x91, 0x11, 0]);
  header.writeInt32BE(final ? -2 : 1, 4);
  header.writeUInt32BE(payload.length, 8);
  socket.emit('message', Buffer.concat([header, payload]));
}

const question = '你喜欢霸王龙还是三角龙呀？';
function open(endpoint = DEFAULT_ASR_ENDPOINT) {
  const onPartial = vi.fn();
  const stream = new VolcengineSeedAsrProvider({
    endpoint,
    apiKey: 'test',
    resourceId: 'test',
  }).openStream({ ...asrHints('迈克狐', [question, '我想听恐龙的故事']), onPartial });
  socket.emit('open');
  const { request } = JSON.parse(zlib.gunzipSync(sent[0]!.subarray(8)).toString());
  return { request, stream, onPartial };
}

it('sends combined hotwords and latest-first dialogue, then uses the revised final text', async () => {
  const { request, stream, onPartial } = open();
  expect(request.enable_nonstream).toBe(true);
  expect(JSON.parse(request.corpus.context)).toEqual({
    hotwords: [{ word: '迈克狐' }, { word: '霸王龙' }, { word: '三角龙' }],
    context_type: 'dialog_ctx',
    context_data: [{ text: question }, { text: '我想听恐龙的故事' }],
  });
  respond('爸爸龙');
  expect(onPartial).toHaveBeenCalledWith('爸爸龙');
  const final = stream.finish();
  respond('霸王龙', true);
  expect(await final).toBe('霸王龙');
  expect(onPartial).toHaveBeenCalledTimes(1);
});

it('does not turn an explicitly retracted partial into a child message', async () => {
  const { stream } = open();
  respond('噪声');
  const final = stream.finish();
  respond('', true);
  expect(await final).toBe('');
});

it('keeps custom endpoints on their existing protocol without sharing conversation history', () => {
  const { request, stream } = open('wss://example.org/api/v3/sauc/bigmodel_async');
  expect(request).toEqual({ model_name: 'bigmodel', enable_itn: true, enable_punc: true });
  stream.abort();
});

it('bounds history and avoids reinforcing unconfirmed names from the child transcript', () => {
  let lines: string[] = [];
  for (let i = 0; i < 4; i++) {
    lines = rememberAsrTurn(lines, '我说的是“爸爸龙”' + i, '好'.repeat(100) + '《恐龙百科》' + i);
  }
  const hints = asrHints('迈克狐', lines);
  expect(hints.context).toHaveLength(6);
  expect(hints.context?.[0]).toHaveLength(64);
  expect(hints.context?.[0]).toMatch(/《恐龙百科》3$/u);
  expect(hints.context?.at(-1)).toBe('我说的是“爸爸龙”1');
  expect(hints.hotwords).toEqual(['迈克狐', '恐龙百科']);
  expect(asrHints('迈克狐', lines, question, '恐龙世界')).toEqual({
    context: [question],
    hotwords: ['迈克狐', '恐龙世界', '霸王龙', '三角龙'],
  });
});

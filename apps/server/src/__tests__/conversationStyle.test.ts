import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';
import { loadConfig } from '../config.js';
import { openDatabase } from '../db/client.js';
import { charactersTable } from '../db/schema.js';
import { seedDatabase } from '../db/seed.js';
import { conversationStyle } from '../services/conversationStyle.js';

it.each([
  ['只听我说，别出主意。', 'listen'],
  ['这次又没搭好，我很难过。', 'comfort'],
  ['我很难过，怎么办？', 'advice'],
  ['为什么小狗会害怕打雷？', 'answer'],
  ['陪我玩猜谜，你出题', 'play'],
  ['不想玩猜谜了。', 'pause'],
  ['我不想猜了，拜拜。', 'goodbye'],
  ['给我讲个关于迷路的故事。', 'story'],
  ['今天老师讲了个故事。', 'chat'],
])('recognizes a conversational cue in %s', (text, kind) => {
  expect(conversationStyle(text).kind).toBe(kind);
});

it('gives space after a question, while allowing an invited question and detailed answers', () => {
  const previous = { listeningOnly: false, lastReplyAskedQuestion: true };
  expect(conversationStyle('是在公园里。', previous).instruction).toContain('不向对方提问');
  expect(conversationStyle('你再考考我。', previous).instruction).not.toContain('不向对方提问');
  expect(conversationStyle('不要只说一句，详细讲讲。').oneSentence).toBe(false);
  expect(conversationStyle('先听我说，别问。').instruction).toContain('不向对方提问');
});

it('updates only unchanged starter fields, keeps family edits and never revives a deleted partner', () => {
  const handle = openDatabase(':memory:');
  const config = { ...loadConfig(), forceSyncCredentials: false };
  const { db } = handle;
  try {
    seedDatabase(db, config);
    const where = eq(charactersTable.id, 'char_mike_fox');
    const read = () => db.select().from(charactersTable).where(where).get()!;
    const current = JSON.parse(read().loreJson);
    const edited = {
      ...current,
      personality: ['机智冷静', '风度翩翩', '好奇心极强', '善于苏格拉底式启发追问'],
      speakingStyle: '说话像一位安静的园丁。',
      greetingHints: [],
      catchphrases: ['一起看花吧。'],
    };
    db.update(charactersTable)
      .set({ loreJson: JSON.stringify(edited), voiceId: 'family-voice' })
      .where(where)
      .run();
    db.delete(charactersTable).where(eq(charactersTable.id, 'char_ultraman')).run();
    seedDatabase(db, config);
    expect(JSON.parse(read().loreJson)).toEqual({ ...edited, personality: current.personality });
    expect(read().voiceId).toBe('family-voice');
    const updated = read().loreJson;
    seedDatabase(db, config);
    expect(read().loreJson).toBe(updated);
    expect(db.select().from(charactersTable).where(eq(charactersTable.id, 'char_ultraman')).get()).toBeUndefined();
  } finally {
    handle.close();
  }
});

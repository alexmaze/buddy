import { scenes } from './scenes.js';
import { createHash } from 'node:crypto';
import type { CharacterLore, OpeningSettings } from '@buddy/shared';
import { sql } from 'drizzle-orm';
import type { BuddyDB } from '../../db/client.js';
import type { charactersTable } from '../../db/schema.js';
import { invitationOptions, type Opening } from '../companionInvitations.js';

export type Partner = Pick<typeof charactersTable.$inferSelect, 'id' | 'slug' | 'loreJson' | 'name'>;
export type Offer = Opening & { topic: string; angle: string; activity: string; threadId?: string };
export const DAY = 86400000;
export const settingsKey = 'opening_settings_v1';
export function settings(db: BuddyDB): OpeningSettings {
  const row = db.get<{ value: string }>(sql`SELECT value FROM app_config WHERE key=${settingsKey}`);
  let raw: Partial<OpeningSettings> | undefined;
  try {
    raw = row && JSON.parse(row.value);
  } catch {
    return { rotation: false, continuation: false, generation: false };
  }
  return {
    rotation: raw?.rotation !== false,
    continuation: raw?.continuation !== false,
    generation: raw?.generation === true,
  };
}
export function version(ch: Partner) {
  return createHash('sha256')
    .update(JSON.stringify([ch.name, ch.slug, ch.loreJson]))
    .digest('hex')
    .slice(0, 20);
}
export function normalize(text: string) {
  return text
    .normalize('NFKC')
    .replace(/^(?:咦|队友|来吧|嘿|你好)[，！,！\s]+/u, '')
    .replace(/[\p{P}\p{Z}\s]/gu, '')
    .toLowerCase();
}
export function fingerprint(text: string) {
  return createHash('sha256').update(normalize(text)).digest('hex');
}
export function similar(left: string, right: string) {
  const pairs = (s: string) => new Set([...normalize(s).matchAll(/(?=(..))/gu)].map((m) => m[1]!));
  const a = pairs(left),
    b = pairs(right);
  if (!a.size || !b.size) return left === right;
  let hits = 0;
  for (const word of a) if (b.has(word)) hits++;
  return (2 * hits) / (a.size + b.size) >= 0.68;
}

// Shared ideas are deliberately independent of every family's prompts and profiles.
export const worlds: Array<[string, string, RegExp]> = [
  ['building', '积木城堡', /积木|城堡|搭建/],
  ['space', '月亮车站', /月亮|月球|太空|宇宙/],
  ['ocean', '珊瑚小镇', /海底|珊瑚|大海|海洋/],
  ['animal', '松鼠旅馆', /动物|松鼠|森林/],
  ['music', '音符剧场', /音乐|唱歌|声音|钢琴/],
  ['travel', '纸船码头', /出游|旅行|小船/],
  ['art', '彩笔街', /画画|美术|颜色/],
  ['garden', '花瓣花园', /花朵|种子|花园/],
  ['dinosaur', '恐龙乐园', /恐龙|化石/],
  ['robot', '机器人修理铺', /机器人|机械|机器/],
  ['weather', '雨滴邮局', /下雨|雨滴|天气/],
  ['train', '小火车站', /火车|高铁/],
  ['food', '面包工坊', /面包|早餐|烘焙/],
  ['sport', '弹跳球场', /运动|跑步|球场/],
  ['book', '翻页图书馆', /读书|漫画|绘本/],
  ['snow', '雪人村', /雪人|下雪|冬天/],
  ['light', '萤火虫灯塔', /光影|灯光|萤火虫/],
  ['sky', '风筝机场', /风筝|飞行|飞机/],
  ['toy', '玩具仓库', /玩具|布偶/],
  ['time', '钟表小屋', /时间|钟表|时钟/],
];
export const activities = [
  '编个故事',
  '一起设计',
  '找找线索',
  '起个名字',
  '来做选择',
  '想象一下',
  '接一句',
  '聊一会儿',
];
const prompts: Array<[string, string, string]> = [
  ['的神秘客人', '今天，@来了位客人。只见一顶小帽子在空中飘。', '帽子下面是谁？'],
  ['要开张啦', '假如明天@开张，你想在门口摆个什么标志？', '挂一盏会笑的灯！'],
  ['的半张地图', '我画了张@的地图，可有一半被墨水盖住了。', '有路能绕过去吗？'],
  ['的新朋友', '故事里有只住在@的小龙，还差一个响亮的名字。', '就叫它咕噜吧！'],
  ['的新路', '去@能坐气球，也能骑蜗牛。你选哪一个？', '慢慢骑蜗牛！'],
  ['变小了', '要是@变得只有手心那么大，我想拿一个纸盒子安顿它。', '还得开个小窗户。'],
  ['的故事接龙', '我先讲一句。@的钟敲了三下，所有东西都飘了起来。', '一双靴子飞得最高！'],
  ['的明信片', '要给@写张明信片，你会在上面画什么？', '画一片彩色的云。'],
];
// Local fallback scenes work without a provider. Each story premise has its own
// activity, and the selector also cools down the premise across different worlds.
const variants: Array<[string, string, string]> = [
  ['的奇妙包裹', '@收到一个会打呼噜的包裹，寄件人画了一颗星。', '里面睡着什么？'],
  ['缺一座桥', '想象一下，@门前多了条小河。咱们搭座怎样的桥？', '用彩虹当桥面。'],
  ['的谜样脚印', '@门口有两行脚印，一行大一行小。先看看哪个细节？', '看看它们往哪走。'],
  ['的小报', '我想给@办一张小报，报纸叫什么好呢？', '叫奇妙日报吧。'],
  ['的节日', '在@办个节日吧！是反着说话节，还是睡衣节？', '睡衣节！'],
  ['的奇妙夜晚', '要是@有一扇门能通往梦里，你想去哪儿走走？', '去看看星星。'],
  ['的彩色信封', '故事接龙开始。@的信箱里，有封信正慢慢变成一只鸟。', '它衔来一颗种子。'],
  ['的一天', '如果可以在@待上一天，最想试试什么？', '你先说说看。'],
];
const originals = worlds.flatMap(([topic, , match]) =>
  scenes[topic]!.map(([key, activity, title, opening, reply]): Offer => ({
    id: 'scene-' + topic + '-' + key,
    topic,
    match,
    activity,
    angle: topic + '/scene-' + key,
    title,
    opening,
    reply,
    action: activity,
    question: title,
    scene: 'custom',
  })),
);
const local = worlds.flatMap(([topic, world, match]) =>
  [prompts, variants].flatMap((list, n) =>
    list.map(([suffix, line, reply], i): Offer => ({
      id: `local-${topic}-${n}-${i}`,
      topic,
      match,
      activity: activities[i]!,
      angle: `${topic}/local-${n}-${i}`,
      scene: 'custom',
      title: world + suffix,
      question: world + suffix,
      action: activities[i]!,
      opening: line.replace('@', world),
      reply,
    })),
  ),
);
const staticTopics: Record<string, string> = {
  dew: 'weather',
  fossil: 'dinosaur',
  ice: 'snow',
  shadow: 'light',
  radio: 'music',
  alien: 'space',
  pocket: 'robot',
  tiny: 'building',
  moon: 'space',
  comet: 'space',
  ship: 'space',
  planet: 'space',
  rain: 'weather',
  door: 'ocean',
  dino: 'dinosaur',
  toast: 'food',
  comic: 'book',
  sound: 'music',
  team: 'sport',
  badge: 'art',
  moth: 'animal',
  blocks: 'building',
};
export function builtins(ch: Partner): Offer[] {
  return invitationOptions(ch.slug, JSON.parse(ch.loreJson) as CharacterLore).map((o) => ({
    ...o,
    angle: o.id,
    topic:
      o.id === 'intro'
        ? { space: 'space', cloud: 'weather', tracks: 'animal', custom: 'intro' }[o.scene]
        : (staticTopics[o.id] ?? o.id),
    activity: o.action,
  }));
}
export type Candidate = {
  id: string;
  direction: string;
  topic: string;
  activity: string;
  question: string;
  opening: string;
  reply: string;
};
export function catalog(db: BuddyDB, ch: Partner, now: number) {
  const approved =
    db.all<Candidate>(sql`SELECT id,direction,topic,activity,question,opening,reply FROM opening_candidates
    WHERE character_id=${ch.id} AND version=${version(ch)} AND status='approved' AND expires_at>${now}`);
  const drafts = approved.map((d): Offer => ({
    ...d,
    angle: d.direction,
    action: d.activity,
    title: worlds.find((w) => w[0] === d.topic)?.[1] ?? '想象世界',
    scene: 'custom',
    match: worlds.find((w) => w[0] === d.topic)?.[2] ?? /(?!)/,
  }));
  return [...builtins(ch), ...drafts, ...originals, ...local];
}

import { getInvitation, type CharacterLore, type CharacterMemory, type Invitation } from '@buddy/shared';
import { and, desc, eq, isNotNull, sql } from 'drizzle-orm';
import type { BuddyDB } from '../db/client.js';
import { sessionsTable } from '../db/schema.js';
import { getFamilyTimeZone, getZonedDateParts } from './environmentContext.js';
import { pickGreetingHint } from './memoryService.js';

type Period = 'morning' | 'day' | 'evening';
export type Opening = Invitation & { id: string; match: RegExp; period?: Period };

function cue(
  id: string,
  match: RegExp,
  title: string,
  question: string,
  action: string,
  opening: string,
  reply: string,
  period?: Period,
): Opening {
  return { id, match, title, question, action, opening, reply, period, scene: 'custom' };
}

// All text visible on a shared screen is authored here. A memory can influence
// the choice of topic but cannot be interpolated into an invitation or a tool call.
const partners: Partial<Record<string, Opening[]>> = {
  doraemon: [
    cue(
      'pocket',
      /道具|四维口袋|发明/,
      '找东西的小铃铛',
      '口袋里有个新道具',
      '试试道具',
      '咦，口袋里有个找东西的小铃铛。你想让它先找什么？',
      '找找丢掉的袜子！',
    ),
    cue(
      'toast',
      /早餐|面包|铜锣烧/,
      '会变形的早餐',
      '早餐可以变个样',
      '一起变魔术',
      '要是有个变形烤面包机，我想把早餐烤成小熊的样子。',
      '我想要猫咪形状的面包！',
      'morning',
    ),
    cue(
      'tiny',
      /积木|城堡|搭建|房子/,
      '住进积木城堡',
      '要是我们变小了…',
      '走进城堡',
      '我找到缩小灯啦！要是小到能住进积木城堡，第一间屋子留给谁呀？',
      '留给你呀！',
    ),
    cue(
      'rain',
      /雨|声音|音乐|窗边/,
      '装雨声的小瓶子',
      '把雨声装进瓶子里',
      '听个故事',
      '有个小瓶子，打开就能听到上次下雨的声音。有一天，里面传来了敲门声。',
      '然后呢？',
      'evening',
    ),
    cue(
      'comic',
      /漫画|画画|故事/,
      '跑出漫画的小鱼',
      '漫画里的小鱼跑啦',
      '接着编',
      '我正翻漫画呢，一条小鱼游出了书页，钻进了我的茶杯里。',
      '带它去小河吧！',
    ),
    cue(
      'door',
      /旅行|大海|海底|海洋|鱼/,
      '海底的任意门',
      '门后传来了海浪声',
      '打开看看',
      '我把任意门开了一条缝，一只小螃蟹递过来一张请帖。',
      '请我们去哪里？',
      'day',
    ),
    cue(
      'share',
      /朋友|心情|开心|放学/,
      '收藏今天的小事',
      '今天想说点什么？',
      '聊一会儿',
      '今天先把道具收起来。开心的、烦心的，都可以慢慢跟我说。',
      '你先说说今天的事吧。',
    ),
    cue(
      'dino',
      /恐龙|化石|三角龙/,
      '恐龙的午餐盒',
      '给小恐龙准备午餐',
      '打开饭盒',
      '假如时光机把我们送到一只小三角龙身边，饭盒里该带什么呢？',
      '带一大盒叶子！',
    ),
  ],
  'mike-fox': [
    cue(
      'dew',
      /露珠|水滴|树叶/,
      '叶尖上的水珠',
      '没下雨，叶子却湿了',
      '找找线索',
      '清早，叶尖上挂满小水珠，可昨晚没下雨。这些水从哪儿来呢？',
      '是露水吗？',
      'morning',
    ),
    cue(
      'fossil',
      /恐龙|化石|岩石|矿石/,
      '石头里的贝壳',
      '山顶发现了贝壳化石',
      '追查来历',
      '在高高的山上发现了贝壳化石。这个地方很久以前会是什么样？',
      '以前是海吗？',
    ),
    cue(
      'shadow',
      /影子|阳光|光线/,
      '影子的长短',
      '影子怎么变短了？',
      '比比影子',
      '同一根旗杆，早上的影子很长，到了中午却短了。旗杆可没动。',
      '是太阳的位置变了吗？',
      'day',
    ),
    cue(
      'moth',
      /蝴蝶|昆虫|动物|飞蛾/,
      '夜访的小飞虫',
      '窗外来了一位小客人',
      '观察一下',
      '窗外有只长着两对翅膀的小虫。光凭这一点，能断定它是蝴蝶吗？',
      '也可能是飞蛾！',
      'evening',
    ),
    cue(
      'mystery',
      /推理|谜|探案|笔记/,
      '倒着写的纸条',
      '一封反着写的信',
      '破译纸条',
      '笔记本里夹着一张纸条，每个字都左右反了。我想借一样东西读读它。',
      '试试镜子！',
    ),
    cue(
      'sound',
      /音乐|声音|回声/,
      '山谷里的回声',
      '山谷里还有谁？',
      '听听回声',
      '我在山谷里喊了一声“早”，过了一小会儿，又听到一个“早”。',
      '那是回声吧？',
    ),
    cue(
      'case',
      /学校|朋友|分享|开心/,
      '今天的新发现',
      '今天轮到你当侦探',
      '分享发现',
      '今天我把放大镜递给你。再小的发现，我也愿意听。',
      '你先分享一个吧。',
    ),
    cue(
      'ice',
      /冰|实验|水杯|红茶/,
      '杯子外面的水',
      '冰水杯在冒汗？',
      '查个究竟',
      '我把冰水杯外面擦干了。过了一会儿，杯壁上又冒出了小水珠。',
      '杯子漏水了吗？',
    ),
  ],
  ultraman: [
    cue(
      'moon',
      /月亮|月相|月球/,
      '月相变化',
      '月亮为什么会变弯？',
      '看月亮',
      '队友，从地球上看，月亮有时像小船，有时像圆盘。它真的变形了吗？',
      '是光照的原因吗？',
      'evening',
    ),
    cue(
      'ship',
      /飞船|战舰|积木|搭建|修理/,
      '设计一艘小飞船',
      '飞船还空着一个舱',
      '一起改装',
      '飞船上还空着一个舱。队友，这次由你决定它的用途！',
      '建个游戏室吧！',
    ),
    cue(
      'badge',
      /画画|徽章|徽记|设计/,
      '我们的队徽',
      '小队缺一枚新徽章',
      '设计队徽',
      '我在画咱们的队徽，正中间给你留了个位置。放什么图案？',
      '一道闪电！',
    ),
    cue(
      'comet',
      /彗星|星星|宇宙|太空/,
      '彗星的尾巴',
      '彗星拖着一条长尾巴',
      '追踪彗星',
      '看，彗星的尾巴可不总是跟在身后。它和太阳有什么关系？',
      '会背对太阳吗？',
    ),
    cue(
      'planet',
      /星球|行星|火星|矿石/,
      '给星球起名字',
      '发现一颗无名星球',
      '给它取名',
      '假如我们发现一颗满地都是蓝色石头的星球，我想叫它蓝莓星。你呢？',
      '我叫它蓝宝石星！',
    ),
    cue(
      'team',
      /运动|比赛|训练|跑步/,
      '太空接力赛',
      '去月球跑接力',
      '一起训练',
      '训练场搬到月球啦！穿着同样的装备，在那儿跳起来会有什么不同？',
      '能跳得更高吗？',
      'morning',
    ),
    cue(
      'radio',
      /朋友|学校|开心|心情/,
      '队友的休息站',
      '今天的频道留给你',
      '随便聊聊',
      '收到你的信号了，队友。今天不用出任务，我听你说。',
      '说说你今天的巡航吧。',
    ),
    cue(
      'alien',
      /故事|外星|旅行|冒险/,
      '太空里的敲门声',
      '飞船外有客人',
      '听个故事',
      '巡航到一半，舷窗外飘来一只戴着头盔的小企鹅。它举着一张地图。',
      '地图上画了什么？',
      'day',
    ),
  ],
};

const common = [
  cue(
    'nest',
    /动物|小鸟|自然/,
    '小鸟的新家',
    '给小鸟造个家',
    '一起设计',
    '如果要在大树上给小鸟造个家，你想用什么材料？',
    '找些小树枝！',
    'morning',
  ),
  cue(
    'dragon',
    /恐龙|故事/,
    '迷路的小恐龙',
    '小恐龙迷路了',
    '编个故事',
    '故事里，一只迷路的小恐龙发现了一串会发光的脚印。',
    '它跟上去了吗？',
  ),
  cue(
    'music',
    /音乐|唱歌|节奏/,
    '雨滴乐队',
    '窗台上有支乐队',
    '听听看',
    '雨滴敲在窗户上，嗒、嗒、嗒。要是给它配个声音呢？',
    '来点鼓声！',
  ),
  cue(
    'book',
    /画画|颜色|漫画/,
    '会动的画',
    '画里藏着一个世界',
    '一起想象',
    '如果画在纸上的东西会动，你会先画什么？',
    '一只会飞的小猫！',
    'day',
  ),
  cue(
    'talk',
    /朋友|分享|心情/,
    '今天的小发现',
    '留一点时间聊聊天',
    '随便聊聊',
    '很高兴见到你。今天想从哪件小事说起都可以。',
    '你先说吧。',
  ),
  cue(
    'riddle',
    /猜谜|游戏|谜语/,
    '身边的小谜语',
    '猜猜身边的小东西',
    '猜个谜',
    '我想了一个谜语。它有许多齿，天天帮头发排队。',
    '是梳子吗？',
  ),
  cue(
    'stars',
    /星星|宇宙|太空/,
    '星星连成的图案',
    '把星星连成画',
    '连一连',
    '如果可以把天上的星星连起来，你想连成什么形状？',
    '一条大鲸鱼！',
    'evening',
  ),
  cue(
    'blocks',
    /积木|搭建|房子/,
    '积木小镇',
    '搭一座自己的小镇',
    '一起搭',
    '有一大箱积木，可以搭一座小镇。第一栋房子拿来做什么？',
    '开一家面包店！',
  ),
];

export function invitationOptions(slug: string, lore: CharacterLore): Opening[] {
  const original = getInvitation(slug, lore);
  const topics = Object.hasOwn(partners, slug) ? partners[slug] : undefined;
  const match = { cloud: /云朵|白云/, tracks: /脚印/, space: /土星/, custom: /(?!)/ }[original.scene];
  return [
    { ...original, id: 'intro', match },
    ...(topics ?? common),
    cue(
      'free-chat',
      /(?!)/,
      '今日小事',
      '今天想聊什么？',
      '聊一会儿',
      '我在呢。今天聊什么，由你来选。',
      '你来开个头吧。',
    ),
    cue(
      'free-play',
      /(?!)/,
      '想象小剧场',
      '故事由你开头',
      '一起编',
      '你随便说一个词，我来把它编进故事里。',
      '试试“彩虹”吧！',
    ),
  ];
}

const details: Record<string, string> = {
  moon: '月球本身不发光，通常有一半被太阳照亮。随着它绕地球运行，我们看到的亮面比例会改变。',
  comet: '彗星的离子尾大致背向太阳，尘埃尾可以弯曲。尾巴不一定在彗星前进方向的正后方。',
  team: '月球表面引力约为地球的六分之一，同样起跳速度能跳得更高。',
  dew: '空气中的水蒸气遇冷凝结成露珠。',
  fossil: '海生贝壳化石提示这里可能曾是海底，后来的地壳运动能把岩层抬高。',
  ice: '空气中的水蒸气遇到冷杯壁凝结成水滴。',
  shadow: '太阳在天空中越高，竖直旗杆的影子越短。',
  moth: '有两对翅膀不足以判断种类，飞蛾和蝴蝶都有这种特征。',
};

export function openingHint(item: Opening) {
  if (['rain', 'comic', 'door', 'alien', 'dragon', 'free-play'].includes(item.id)) {
    return '这是一起编的虚构故事。用两三句接着讲出新情节，直接讲故事中出现的细节，不要求对方看图或提供信息。';
  }
  return details[item.id];
}

const RECENT_LIMIT = 6;

export function recentInvitations(db: BuddyDB, childId: string, characterId: string) {
  return db
    .select({ id: sessionsTable.invitationId })
    .from(sessionsTable)
    .where(
      and(
        eq(sessionsTable.childId, childId),
        eq(sessionsTable.characterId, characterId),
        isNotNull(sessionsTable.invitationId),
      ),
    )
    .orderBy(desc(sessionsTable.startedAt), sql`rowid desc`)
    .limit(RECENT_LIMIT)
    .all()
    .map((row) => row.id!);
}

export function chooseInvitation(
  options: Opening[],
  context: {
    childId: string;
    characterId: string;
    hasMet: boolean;
    memory: CharacterMemory;
    status: string | null;
    recent: string[];
    now: ReturnType<typeof getZonedDateParts>;
    requestedId?: string;
  },
): Opening {
  const { memory, recent, hasMet, now, requestedId } = context;
  const eligible = options.filter(
    (item) => !item.id.startsWith('free-') && !memory.dislikes.some((t) => item.match.test(t)),
  );
  // If preferences leave a small pool, relax the oldest exclusion first.
  const pool = eligible.length >= 2 ? eligible : options.filter((item) => item.id.startsWith('free-'));
  // Also skip the former fixed opener while upgrading an existing friendship.
  const shown = hasMet && recent.length < RECENT_LIMIT ? [...recent, 'intro'] : recent;
  const excluded = new Set(shown.slice(0, pool.length - 1));
  const available = pool.filter((o) => !excluded.has(o.id));
  const requested = available.find((o) => o.id === requestedId);
  if (requested) return requested;
  if (!hasMet && !recent.length && available[0]?.id === 'intro') return available[0];

  const period = now.hour < 5 || now.hour >= 18 ? 'evening' : now.hour < 12 ? 'morning' : 'day';
  const last = [memory.recentHighlights.at(-1), memory.exploredTopics.at(-1)].join(' ');
  const score = (item: Opening) =>
    (item.match.test(last) ? 6 : 0) +
    (memory.likes.some((t) => item.match.test(t)) ? 4 : 0) +
    (item.match.test(context.status ?? '') ? 2 : 0) +
    (item.period === period ? 2 : item.period ? -1 : 0);
  const best = Math.max(...available.map(score));
  const ties = available.filter((item) => score(item) === best);
  const key = pickGreetingHint(
    ties.map((o) => o.id),
    context.characterId,
    now.dateStr,
    [context.childId, ...recent].join('|'),
  );
  return ties.find((o) => o.id === key)!;
}

export function invitationClock(db: BuddyDB) {
  return getZonedDateParts(new Date(), getFamilyTimeZone(db));
}

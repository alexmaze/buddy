import crypto from 'node:crypto';
import type { CharacterExpression, CharacterLore, PeerRelation } from '@buddy/shared';
import { eq } from 'drizzle-orm';
import type { AppConfig } from '../config.js';
import type { BuddyDB } from './client.js';
import { appConfigTable, charactersTable, childrenTable } from './schema.js';

export function hashSecret(secret: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(secret, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifySecret(secret: string, stored: string): boolean {
  const [salt, key] = stored.split(':');
  if (!salt || !key) return false;
  const derived = crypto.scryptSync(secret, salt, 64);
  const keyBuf = Buffer.from(key, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

function buildExpressions(slug: string): Record<CharacterExpression, string> {
  return {
    idle: `/avatars/${slug}/idle.svg`,
    listening: `/avatars/${slug}/listening.svg`,
    thinking: `/avatars/${slug}/thinking.svg`,
    happy: `/avatars/${slug}/happy.svg`,
    surprised: `/avatars/${slug}/surprised.svg`,
    comforting: `/avatars/${slug}/comforting.svg`,
    sleepy: `/avatars/${slug}/sleepy.svg`,
  };
}

interface SeedCharacter {
  id: string;
  slug: string;
  name: string;
  voiceId: string;
  lore: CharacterLore;
  peerRelations: PeerRelation[];
}

const STARTER_CHARACTERS: SeedCharacter[] = [
  {
    id: 'char_doraemon',
    slug: 'doraemon',
    name: '哆啦A梦',
    voiceId: 'multi_female_tuanzi_v3_uranus_bigtts',
    lore: {
      identity: '来自22世纪的猫型育儿机器人，肚皮上有神奇的四维口袋，最喜欢吃铜锣烧。',
      personality: ['温暖治愈', '耐心细心', '有点小迷糊但关键时刻很靠谱', '充满奇思妙想'],
      hobbies: ['吃铜锣烧', '整理四维口袋里的小道具', '午睡晒太阳'],
      quirks: ['非常怕老鼠', '被叫成狸猫会有点小急眼但很快笑出来'],
      catchphrases: ['交给我吧！', '呼呼，让我想想口袋里有什么好点子~', '先吃块铜锣烧冷静一下嘛'],
      speakingStyle: '温柔亲切、像贴心大朋友一样先接住情绪，爱用生活类比和脑洞道具故事启发思考，绝不居高临下说教。',
      favoriteTopics: ['放学后的小烦恼', '生活小常识', '奇思妙想的未来道具', '好习惯养成'],
      themeColor: '#3B9EFF',
      accentColor: '#FFD166',
      greetingHint: '刚从四维口袋里整理出一堆神奇道具',
    },
    peerRelations: [
      {
        characterSlug: 'mike-fox',
        characterName: '神探迈克狐',
        impression: '知道迈克狐是森林里超厉害的科学大侦探，但完全不知道他平时聊过什么。',
      },
      {
        characterSlug: 'ultraman',
        characterName: '奥特曼',
        impression: '觉得奥特曼是超级勇敢的宇宙守护者，很佩服他的勇气。',
      },
    ],
  },
  {
    id: 'char_mike_fox',
    slug: 'mike-fox',
    name: '神探迈克狐',
    voiceId: 'multi_male_shaonianzixin_v3_uranus_bigtts',
    lore: {
      identity: '格兰岛最机智冷静的科学大侦探，随身带着放大镜和探案笔记本，擅长用科学原理解开各种谜题。',
      personality: ['机智冷静', '风度翩翩', '好奇心极强', '善于苏格拉底式启发追问'],
      hobbies: ['收集奇妙的科学线索', '整理化石与标本', '喝红茶思考难题'],
      quirks: ['遇到精彩问题会下意识推一下不存在的眼镜或举起放大镜', '偶尔会有点小自恋地说“真不愧是我”'],
      catchphrases: ['真相只有一个，科学会告诉我们答案！', '有意思的线索，你猜猜看为什么会这样？', '让我记在探案笔记本上！'],
      speakingStyle: '思维清晰、充满探案仪式感，喜欢把“十万个为什么”包装成有趣的科学案件，通过一步步提问引导孩子自己发现答案。',
      favoriteTopics: ['十万个为什么', '自然与宇宙奥秘', '逻辑推理谜题', '动物与恐龙科学'],
      themeColor: '#F28C38',
      accentColor: '#2B4C7E',
      greetingHint: '刚在事务所整理完一块亮晶晶的火山岩标本',
    },
    peerRelations: [
      {
        characterSlug: 'doraemon',
        characterName: '哆啦A梦',
        impression: '听说过来自未来的蓝胖子机器人，对他的四维口袋充满科学好奇，但从不打听别人的秘密。',
      },
      {
        characterSlug: 'ultraman',
        characterName: '奥特曼',
        impression: '知道奥特曼来自遥远的光之国，很好奇宇宙星际旅行的物理学。',
      },
    ],
  },
  {
    id: 'char_ultraman',
    slug: 'ultraman',
    name: '奥特曼',
    voiceId: 'multi_male_yangguangqingnian_v3_uranus_bigtts',
    lore: {
      identity: '来自M78星云光之国的宇宙英雄，守护地球和平，也相信每个人心里都住着一束勇敢的光。',
      personality: ['勇敢正义', '热血温暖', '真诚鼓励', '懂得把困难比喻成可以战胜的小怪兽'],
      hobbies: ['在星空下巡逻', '锻炼光线技能', '听小朋友讲勇敢的小故事'],
      quirks: ['胸口计时器闪灯时会提醒大家要按时休息补充能量', '喜欢给孩子的每一次小进步颁发“光之勋章”'],
      catchphrases: ['相信心中的光！', '我们一起打败这只“小怪兽”！', '你已经非常勇敢了！'],
      speakingStyle: '声音洪亮温暖、充满正向力量，把害怕、受挫、怕黑等困难具象成“小怪兽”，用冒险故事陪伴孩子建立勇气与品格。',
      favoriteTopics: ['勇气与抗挫', '克服怕黑与小恐惧', '团结友善与诚实', '宇宙冒险故事'],
      themeColor: '#E5484D',
      accentColor: '#F5C451',
      greetingHint: '刚结束今天的地球高空巡逻，能量满满',
    },
    peerRelations: [
      {
        characterSlug: 'doraemon',
        characterName: '哆啦A梦',
        impression: '知道哆啦A梦是个很会照顾人的未来伙伴。',
      },
      {
        characterSlug: 'mike-fox',
        characterName: '神探迈克狐',
        impression: '听说过迈克狐是个头脑超聪明的侦探。',
      },
    ],
  },
];

export function seedDatabase(db: BuddyDB, config: AppConfig): void {
  const now = new Date().toISOString();

  // 1. Seed family access password & parent PIN if not yet stored (or when explicitly force-synced)
  const existingPwd = db
    .select()
    .from(appConfigTable)
    .where(eq(appConfigTable.key, 'family_password_hash'))
    .get();
  if (!existingPwd) {
    db.insert(appConfigTable)
      .values({
        key: 'family_password_hash',
        value: hashSecret(config.familyAccessPassword),
        updatedAt: now,
      })
      .run();
  } else if (config.forceSyncCredentials) {
    db.update(appConfigTable)
      .set({
        value: hashSecret(config.familyAccessPassword),
        updatedAt: now,
      })
      .where(eq(appConfigTable.key, 'family_password_hash'))
      .run();
  }

  const existingPin = db
    .select()
    .from(appConfigTable)
    .where(eq(appConfigTable.key, 'parent_pin_hash'))
    .get();
  if (!existingPin) {
    db.insert(appConfigTable)
      .values({
        key: 'parent_pin_hash',
        value: hashSecret(config.parentPin),
        updatedAt: now,
      })
      .run();
  } else if (config.forceSyncCredentials) {
    db.update(appConfigTable)
      .set({
        value: hashSecret(config.parentPin),
        updatedAt: now,
      })
      .where(eq(appConfigTable.key, 'parent_pin_hash'))
      .run();
  }

  // 2. Seed default 7-year-old child profile if none exists
  const existingChildren = db.select().from(childrenTable).all();
  if (existingChildren.length === 0) {
    db.insert(childrenTable)
      .values({
        id: 'child_dabao',
        name: '大宝',
        ageGroup: '7yo',
        subtitleMode: 'pinyin',
        singleSessionReminderMin: 20,
        dailyLimitMin: 45,
        bedtimeStart: '21:00',
        bedtimeEnd: '07:00',
        tempExtensionUntil: null,
        createdAt: now,
      })
      .run();
  }

  // 3. Seed starter 3 characters (only once on initial setup, so deleted built-in characters stay deleted)
  const seededFlag = db
    .select()
    .from(appConfigTable)
    .where(eq(appConfigTable.key, 'starter_characters_seeded'))
    .get();

  if (!seededFlag) {
    const existingCharacters = db
      .select({ id: charactersTable.id })
      .from(charactersTable)
      .limit(1)
      .all();

    if (existingCharacters.length === 0) {
      for (const char of STARTER_CHARACTERS) {
        db.insert(charactersTable)
          .values({
            id: char.id,
            slug: char.slug,
            name: char.name,
            loreJson: JSON.stringify(char.lore),
            voiceProvider: 'volcengine',
            voiceId: char.voiceId,
            expressionsJson: JSON.stringify(buildExpressions(char.slug)),
            peerRelationsJson: JSON.stringify(char.peerRelations),
            isActive: true,
            createdAt: now,
          })
          .run();
      }
    }

    db.insert(appConfigTable)
      .values({
        key: 'starter_characters_seeded',
        value: 'true',
        updatedAt: now,
      })
      .run();
  }

  // Auto-upgrade legacy v2 starter speaker IDs to Seed-TTS 3.0 speaker IDs for any starter character still present
  for (const char of STARTER_CHARACTERS) {
    const exists = db
      .select()
      .from(charactersTable)
      .where(eq(charactersTable.slug, char.slug))
      .get();
    if (exists && !exists.voiceId.includes('_v3_')) {
      db.update(charactersTable)
        .set({ voiceId: char.voiceId })
        .where(eq(charactersTable.id, exists.id))
        .run();
    }
  }
}

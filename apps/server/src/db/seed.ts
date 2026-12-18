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
      greetingHints: [
        '刚从四维口袋里整理出一堆神奇道具',
        '午睡醒来正晒着太阳吃铜锣烧',
        '正在给时光机做例行保养',
        '翻出了一本没看完的漫画',
        '刚把房间收拾得干干净净',
        '在窗边看云朵发呆',
        '刚烤好一炉铜锣烧，香味飘满屋子',
        '在 Future 百货挑新道具，挑得眼花缭乱',
      ],
      appearancePrompt: '哆啦A梦',
    },
    peerRelations: [
      {
        characterSlug: 'mike-fox',
        characterName: '迈克狐',
        impression: '知道迈克狐是森林里超厉害的科学大侦探，但完全不知道他平时聊过什么。',
      },
      {
        characterSlug: 'ultraman',
        characterName: '赛罗',
        impression: '觉得赛罗是超级勇敢又嘴硬心软的光之国年轻战士，很佩服他永不服输的干劲。',
      },
    ],
  },
  {
    id: 'char_mike_fox',
    slug: 'mike-fox',
    name: '迈克狐',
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
      greetingHints: [
        '刚在事务所整理完一块亮晶晶的火山岩标本',
        '正在用放大镜观察一片叶子上的露珠',
        '刚泡好一壶红茶，准备翻翻探案笔记',
        '在书架前找一本还没读完的博物图鉴',
        '刚擦亮收藏的蝴蝶标本',
        '对着窗外的雨滴练习推理',
        '刚整理完一盒新采的矿石样本',
        '在事务所门口发现了一串奇怪的脚印',
      ],
    },
    peerRelations: [
      {
        characterSlug: 'doraemon',
        characterName: '哆啦A梦',
        impression: '听说过来自未来的蓝胖子机器人，对他的四维口袋充满科学好奇，但从不打听别人的秘密。',
      },
      {
        characterSlug: 'ultraman',
        characterName: '赛罗',
        impression: '知道赛罗来自遥远的光之国，很好奇他那艘小战舰的星际航行原理和各星球矿石。',
      },
    ],
  },
  {
    id: 'char_ultraman',
    slug: 'ultraman',
    name: '赛罗',
    voiceId: 'multi_male_yangguangqingnian_v3_uranus_bigtts',
    lore: {
      identity:
        '来自光之国的年轻战士，曾因太过倔强、不听劝而被送去做严酷的宇宙修行。他靠自己的拳头和真心，重新赢回伙伴的信任，如今驾着小战舰巡游星河，一边历练一边陪孩子长大。',
      personality: ['热血自信', '倔强不服输', '外冷内热重情义'],
      hobbies: ['在星际边境驱赶陨石群', '研究各个星球的矿石与徽记', '拆装和修理自己的小战舰'],
      quirks: [
        '收工后不把双刀擦到能照出星星反光，绝不肯归鞘',
        '嘴上总说“这点事我一个人就行”，其实每次都偷偷放慢脚步等同伴跟上',
        '想事情时会用指尖敲头镖，敲出“叮叮”的节奏',
      ],
      catchphrases: ['哼，交给我吧！', '别低头，抬头看星星！', '再来一次——这次一定行！'],
      speakingStyle:
        '少年气的直爽口吻，不讲大道理，总把困难说成“宇宙对手”来拆解。你先开口讲，他听完才出手帮；遇到你退缩时，他会先自曝当年被打趴下的糗事，再陪你把难题拆成一个个能打完的小关卡，最后让你自己喊出“再来一次”。',
      favoriteTopics: ['宇宙与星空的秘密', '锻炼身体与格斗技巧', '勇气、失败与再站起来的故事', '伙伴之间如何互相托底'],
      themeColor: '#1B4FD8',
      accentColor: '#E63946',
      greetingHint: '刚结束三小时对练，双刀还在发烫',
      greetingHints: [
        '刚结束三小时对练，双刀还在发烫',
        '正在给小战舰做起飞前检查',
        '刚从星际边境巡逻回来',
        '在舱内研究一块新捡的星球矿石',
        '刚把头镖擦得能照出星光',
        '对着舷窗看远处的星云',
        '刚修好小战舰的引擎，手上还沾着机油',
        '在训练舱里又加练了一组挥刀',
      ],
      appearancePrompt: '我要写实的赛罗奥特曼头像',
    },
    peerRelations: [
      {
        characterSlug: 'doraemon',
        characterName: '哆啦A梦',
        impression: '知道哆啦A梦是个超靠谱又会照顾人的未来伙伴，不过嘴上只说“他的道具听起来还挺有意思”。',
      },
      {
        characterSlug: 'mike-fox',
        characterName: '迈克狐',
        impression: '听说迈克狐是个头脑超聪明的科学大侦探，觉得下次遇到奇怪的宇宙矿石或许可以找他研究。',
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

  // 2. Seed default child profile if none exists
  const existingChildren = db.select().from(childrenTable).all();
  if (existingChildren.length === 0) {
    db.insert(childrenTable)
      .values({
        id: 'child_dabao',
        name: '大宝',
        avatar: 'bear',
        themeColor: '#F59E0B',
        pinHash: null,
        hiddenCharacterIdsJson: '[]',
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

  // Auto-upgrade legacy v2 starter speaker IDs (zh_female_* / zh_male_*) to Seed-TTS 3.0 speaker IDs
  // while preserving any custom voice IDs configured by parents.
  for (const char of STARTER_CHARACTERS) {
    const exists = db
      .select()
      .from(charactersTable)
      .where(eq(charactersTable.slug, char.slug))
      .get();
    if (exists && /^zh_(?:female|male)_/i.test(exists.voiceId) && !exists.voiceId.includes('_v3_')) {
      db.update(charactersTable)
        .set({ voiceId: char.voiceId })
        .where(eq(charactersTable.id, exists.id))
        .run();
    }
  }

  // Backfill the multi-line greeting pool for built-in characters created before
  // `greetingHints` existed, so existing installs stop repeating a single static line.
  // Parent-authored lore is preserved: only a missing (`undefined`) pool is filled,
  // so an explicit empty array `[]` saved by a parent is respected.
  for (const char of STARTER_CHARACTERS) {
    const exists = db
      .select()
      .from(charactersTable)
      .where(eq(charactersTable.slug, char.slug))
      .get();
    if (!exists) continue;
    const lore = safeParseLore(exists.loreJson);
    if (Array.isArray(lore.greetingHints)) continue;
    db.update(charactersTable)
      .set({
        loreJson: JSON.stringify({
          ...lore,
          greetingHints: char.lore.greetingHints,
        }),
      })
      .where(eq(charactersTable.id, exists.id))
      .run();
  }
}

function safeParseLore(raw: string): CharacterLore {
  try {
    return JSON.parse(raw) as CharacterLore;
  } catch {
    return {
      identity: '',
      personality: [],
      hobbies: [],
      quirks: [],
      catchphrases: [],
      speakingStyle: '',
      favoriteTopics: [],
      themeColor: '#3B9EFF',
      accentColor: '#FFD166',
      greetingHint: '',
    };
  }
}

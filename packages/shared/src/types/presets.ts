export interface CharacterVoicePreset {
  id: string;
  label: string;
  hint: string;
}

export const CHARACTER_VOICE_PRESETS: readonly CharacterVoicePreset[] = [
  {
    id: 'multi_female_tuanzi_v3_uranus_bigtts',
    label: '可爱团子（女/童趣 3.0）',
    hint: '活泼可爱、童趣萌系、亲切陪伴',
  },
  {
    id: 'multi_female_cancan_v3_uranus_bigtts',
    label: '灿灿（温柔女声 3.0）',
    hint: '温柔治愈、细腻耐心、适合讲故事或姐姐型伙伴',
  },
  {
    id: 'multi_male_shaonianzixin_v3_uranus_bigtts',
    label: '少年梓辛（机智少年 3.0）',
    hint: '机智清亮、有少年感、适合侦探/探索/科普伙伴',
  },
  {
    id: 'multi_male_yangguangqingnian_v3_uranus_bigtts',
    label: '阳光青年（热血男声 3.0）',
    hint: '热血阳光、元气勇敢、适合英雄/运动/冒险伙伴',
  },
  {
    id: 'multi_male_ruyayichen_v3_uranus_bigtts',
    label: '儒雅逸辰（沉稳老师 3.0）',
    hint: '儒雅博学、温和沉稳、适合博士/老师/科学家伙伴',
  },
  {
    id: 'multi_male_dayi_v3_uranus_bigtts',
    label: '大壹（故事大叔 3.0）',
    hint: '浑厚有趣、幽默慈祥、适合故事大王/老船长/守护者',
  },
] as const;

export interface ChildAvatarPreset {
  id: string;
  emoji: string;
  label: string;
}

export const CHILD_AVATAR_PRESETS: readonly ChildAvatarPreset[] = [
  { id: 'bear', emoji: '🐻', label: '小熊' },
  { id: 'rabbit', emoji: '🐰', label: '小兔' },
  { id: 'dino', emoji: '🦖', label: '小恐龙' },
  { id: 'cat', emoji: '🐱', label: '小猫' },
  { id: 'fox', emoji: '🦊', label: '小狐狸' },
  { id: 'panda', emoji: '🐼', label: '小熊猫' },
  { id: 'astronaut', emoji: '🧑‍🚀', label: '宇航员' },
  { id: 'unicorn', emoji: '🦄', label: '独角兽' },
  { id: 'lion', emoji: '🦁', label: '小狮子' },
  { id: 'penguin', emoji: '🐧', label: '小企鹅' },
] as const;

export const CHILD_THEME_PRESETS: readonly { color: string; label: string }[] = [
  { color: '#F59E0B', label: '暖阳橙' },
  { color: '#3B82F6', label: '晴空蓝' },
  { color: '#EC4899', label: '莓果粉' },
  { color: '#10B981', label: '森林绿' },
  { color: '#8B5CF6', label: '星空紫' },
  { color: '#EF4444', label: '活力红' },
  { color: '#14B8A6', label: '薄荷青' },
  { color: '#F97316', label: '橘子汽水' },
] as const;

export interface FamilyTimeZonePreset {
  id: string;
  label: string;
}

export const FAMILY_TIMEZONE_PRESETS: readonly FamilyTimeZonePreset[] = [
  { id: 'Asia/Shanghai', label: '中国标准时间（北京 / 上海，UTC+8）' },
  { id: 'Asia/Hong_Kong', label: '中国香港（UTC+8）' },
  { id: 'Asia/Taipei', label: '中国台北（UTC+8）' },
  { id: 'Asia/Singapore', label: '新加坡（UTC+8）' },
  { id: 'Asia/Tokyo', label: '日本东京（UTC+9）' },
  { id: 'Australia/Sydney', label: '澳大利亚悉尼（AEST/AEDT）' },
  { id: 'Europe/London', label: '英国伦敦（GMT/BST）' },
  { id: 'Europe/Paris', label: '欧洲中部（巴黎 / 柏林）' },
  { id: 'America/New_York', label: '美国东部（纽约）' },
  { id: 'America/Los_Angeles', label: '美国西部（洛杉矶）' },
  { id: 'UTC', label: '协调世界时（UTC）' },
] as const;

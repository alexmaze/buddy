import type { CharacterLore } from './types.js';

export type Scene = 'cloud' | 'tracks' | 'space' | 'custom';

export interface Invitation {
  scene: Scene;
  question: string;
  action: string;
  opening: string;
  reply: string;
  title: string;
}

// First-visit fallback and visual theme. Returning visits use the server's
// invitation preview and the quick reply sent with session.ready.
export function getInvitation(slug: string, lore: CharacterLore): Invitation {
  switch (slug) {
    case 'doraemon':
      return {
        scene: 'cloud',
        question: '想摸摸天上的云吗？',
        action: '一起看云',
        opening: '要是能飞到云里面，你觉得会摸到什么？',
        reply: '棉花糖吗？',
        title: '云朵的秘密',
      };
    case 'mike-fox':
      return {
        scene: 'tracks',
        question: '谁留下了这串脚印？',
        action: '一起探案',
        opening: '快看，泥地上有一串小脚印！你猜是谁来过？',
        reply: '是小猫吗？',
        title: '脚印的秘密',
      };
    case 'ultraman':
      return {
        scene: 'space',
        question: '想去看看土星的环吗？',
        action: '飞向太空',
        opening: '飞船就要出发了！你觉得土星的光环是用什么做的？',
        reply: '是闪亮的星星吗？',
        title: '土星的光环',
      };
    default: {
      const topic = lore.favoriteTopics.find((t) => t.trim())?.trim();
      const question = topic ? `一起聊聊${topic}吧！` : '今天有什么新鲜事？';
      return {
        scene: 'custom',
        question,
        action: '一起聊聊',
        opening: question,
        reply: topic ? '好呀，你先说吧！' : '给我讲个故事吧！',
        title: topic?.slice(0, 20) || '奇妙的故事',
      };
    }
  }
}

export interface OpeningSettings {
  rotation: boolean;
  generation: boolean;
  continuation: boolean;
}

export interface OpeningReview {
  settings: OpeningSettings;
  drafts: Array<{
    id: string; character: string; question: string; opening: string; reply: string;
    status: 'pending' | 'approved'; activity: string;
  }>;
  jobs: Array<{
    character: string; status: string; accepted: number; tokens: number; inputTokens:number|null; createdAt: number;
  }>;
}

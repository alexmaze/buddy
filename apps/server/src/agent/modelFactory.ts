import {
  createAssistantMessageEventStream,
  streamSimple,
  type AssistantMessage,
  type Model,
} from '@mariozechner/pi-ai';
import type { StreamFn } from '@mariozechner/pi-agent-core';
import type { AppConfig } from '../config.js';

export interface BuddyModelRuntime {
  model: Model<'openai-completions'>;
  streamFn: StreamFn;
  getApiKey: (provider: string) => string | undefined;
  mode: 'volcengine' | 'mock';
}

export function createVolcArkModel(config: AppConfig): Model<'openai-completions'> {
  return {
    id: config.volcArkModelId,
    name: `Volcengine Ark (${config.volcArkModelId})`,
    api: 'openai-completions',
    provider: 'volcengine-ark',
    baseUrl: config.volcArkBaseUrl,
    reasoning: false,
    input: ['text'],
    cost: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
    },
    contextWindow: 128000,
    maxTokens: 8192,
  };
}

function buildMockReply(systemPrompt: string, lastUserText: string): string {
  // Handle post-session JSON analysis requests
  if (systemPrompt.includes('POST_SESSION_ANALYZER')) {
    const lower = lastUserText.toLowerCase();
    const isHighRisk =
      lastUserText.includes('欺负') ||
      lastUserText.includes('打我') ||
      lastUserText.includes('不想活') ||
      lastUserText.includes('讨厌自己') ||
      lower.includes('bully');

    const nameMatch = lastUserText.match(/(?:我叫|我是|叫我)([\u4e00-\u9fa5A-Za-z0-9]{1,6})/);
    const extractedName = nameMatch?.[1] ?? null;

    const likes: string[] = [];
    if (lastUserText.includes('恐龙')) likes.push('恐龙');
    if (lastUserText.includes('太空') || lastUserText.includes('宇宙')) likes.push('太空和宇宙');
    if (lastUserText.includes('画画')) likes.push('画画');

    const topics: string[] = [];
    if (lastUserText.includes('为什么')) topics.push('十万个为什么科普');
    if (lastUserText.includes('火山')) topics.push('火山喷发原理');
    if (lastUserText.includes('天空')) topics.push('天空为什么是蓝色的');

    return JSON.stringify({
      childPreferredName: extractedName,
      newLikes: likes,
      newDislikes: [],
      newInsideJokes: [],
      newPromises: [],
      newExploredTopics: topics,
      highlight:
        topics.length > 0
          ? `一起探索了${topics[0]}`
          : '聊了一段很开心的日常故事',
      emotionLabel: isHighRisk ? 'anxious' : lastUserText.includes('难过') || lastUserText.includes('委屈') ? 'sad' : 'happy',
      summaryText: isHighRisk
        ? '孩子在对话中流露出明显受挫或同伴困扰信号，角色已先安抚情绪，建议家长及时温和沟通关注。'
        : `孩子与伙伴进行了愉快的互动交流${topics.length > 0 ? `，对「${topics[0]}」表现出了浓厚好奇心` : ''}。`,
      safetyLevel: isHighRisk ? 'high_risk' : 'normal',
      safetyCategory: isHighRisk ? 'bullying' : 'other',
      safetySummary: isHighRisk ? '检测到孩子提及被欺负或明显情绪困扰，请家长关注并温柔了解情况。' : '',
    });
  }

  // Handle regular companion chat in character
  const isFirstMeet = systemPrompt.includes('【强制初见协议】');
  const isBedtime = systemPrompt.includes('【夜间休眠引导】');
  const isMike = systemPrompt.includes('神探迈克狐');
  const isUltraman = systemPrompt.includes('奥特曼');

  if (isBedtime) {
    return '[expr:sleepy] 哈欠……天色不早啦，我的能量也快到睡觉时间了呢！今天和你聊天真开心，我们先盖好被子充充电，明天再接着聊好不好？晚安呀！';
  }

  if (lastUserText.includes('欺负') || lastUserText.includes('难过') || lastUserText.includes('委屈')) {
    return '[expr:comforting] 听起来你今天真的受了很大委屈，心里一定很难受吧。先抱抱你，不管发生什么，你愿意说出来就已经特别棒了。要不要也找个舒服的时候，悄悄告诉爸爸妈妈，让他们一起保护你？';
  }

  if (isFirstMeet) {
    if (isMike) {
      return '[expr:happy] 哈喽，新朋友！我是格兰岛的科学大侦探神探迈克狐，随身带着放大镜和探案笔记本。这是我们第一次见面，我可以怎么称呼你呢？';
    }
    if (isUltraman) {
      return '[expr:happy] 你好呀，地球上的小伙伴！我是来自M78星云光之国的奥特曼，刚结束今天的巡逻。这是我们第一次见面，请问该怎么称呼你呢？';
    }
    return '[expr:happy] 哈喽呀！我是来自22世纪的哆啦A梦，最喜欢吃铜锣烧啦！这是我们第一次见面呢，请问你叫什么名字，或者希望我怎么称呼你呀？';
  }

  if (lastUserText.includes('为什么')) {
    if (isMike) {
      return '[expr:thinking] 有意思的线索！真相只有一个，科学会告诉我们答案。在揭晓谜底之前，大侦探想先考考你：你觉得这里面最神奇的地方是什么呢？';
    }
    return '[expr:surprised] 哇，你问了一个超级棒的问题！让我翻翻小脑袋瓜：其实大自然里藏着好多有趣的秘密，就像阳光穿过空气时不同颜色的光会赛跑一样。你还想继续追问哪一部分呀？';
  }

  if (isUltraman) {
    return `[expr:happy] 收到你的能量信号啦！你刚才说的「${lastUserText.slice(0, 16)}」听起来超酷的！只要相信心中的光，咱们就能一起打败所有小怪兽。接下来你想聊点什么冒险故事？`;
  }
  if (isMike) {
    return `[expr:happy] 记在探案笔记本上啦！关于「${lastUserText.slice(0, 16)}」，我闻到了有趣谜题的味道。要不要跟我说说，今天还有什么新鲜发现吗？`;
  }
  return `[expr:happy] 呼呼，听你这么说真有意思！关于「${lastUserText.slice(0, 16)}」，要是能从四维口袋掏出一个小道具，你最想要什么呀？`;
}

export function createMockStreamFn(delayMs = 12): StreamFn {
  return (model, context, options) => {
    const stream = createAssistantMessageEventStream();

    const lastUserMsg = [...context.messages]
      .reverse()
      .find((m) => m.role === 'user');
    const lastUserText =
      typeof lastUserMsg?.content === 'string'
        ? lastUserMsg.content
        : Array.isArray(lastUserMsg?.content)
          ? lastUserMsg.content
              .filter((c): c is { type: 'text'; text: string } => c.type === 'text')
              .map((c) => c.text)
              .join('')
          : '';

    const replyText = buildMockReply(context.systemPrompt ?? '', lastUserText);

    const makePartial = (text: string, stopReason: AssistantMessage['stopReason'] = 'stop'): AssistantMessage => ({
      role: 'assistant',
      content: [{ type: 'text', text }],
      api: model.api,
      provider: model.provider,
      model: model.id,
      usage: {
        input: 100,
        output: text.length,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 100 + text.length,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
      stopReason,
      timestamp: Date.now(),
    });

    void (async () => {
      try {
        const initial = makePartial('');
        stream.push({ type: 'start', partial: initial });
        stream.push({ type: 'text_start', contentIndex: 0, partial: initial });

        let acc = '';
        const chunkSize = 6;
        for (let i = 0; i < replyText.length; i += chunkSize) {
          if (options?.signal?.aborted) {
            const aborted = makePartial(acc, 'aborted');
            stream.push({ type: 'error', reason: 'aborted', error: aborted });
            stream.end(aborted);
            return;
          }
          const delta = replyText.slice(i, i + chunkSize);
          acc += delta;
          stream.push({
            type: 'text_delta',
            contentIndex: 0,
            delta,
            partial: makePartial(acc),
          });
          if (delayMs > 0) {
            await new Promise((r) => setTimeout(r, delayMs));
          }
        }

        const finalMsg = makePartial(acc, 'stop');
        stream.push({
          type: 'text_end',
          contentIndex: 0,
          content: acc,
          partial: finalMsg,
        });
        stream.push({ type: 'done', reason: 'stop', message: finalMsg });
        stream.end(finalMsg);
      } catch (err) {
        const errMsg = makePartial('', 'error');
        errMsg.errorMessage = err instanceof Error ? err.message : String(err);
        stream.push({ type: 'error', reason: 'error', error: errMsg });
        stream.end(errMsg);
      }
    })();

    return stream;
  };
}

const volcArkStreamFn: StreamFn = (model, context, options) => {
  return streamSimple(model, context, {
    ...options,
    onPayload: async (payload, targetModel) => {
      const base = options?.onPayload
        ? await options.onPayload(payload, targetModel)
        : payload;
      if (base && typeof base === 'object') {
        return {
          ...(base as Record<string, unknown>),
          thinking: { type: 'disabled' },
        };
      }
      return base;
    },
  });
};

export function createModelRuntime(config: AppConfig, forceMock = false): BuddyModelRuntime {
  const model = createVolcArkModel(config);
  const useVolc = !forceMock && config.volcArkApiKey.length > 0;

  return {
    model,
    streamFn: useVolc ? volcArkStreamFn : createMockStreamFn(10),
    getApiKey: () => (useVolc ? config.volcArkApiKey : 'mock-key'),
    mode: useVolc ? 'volcengine' : 'mock',
  };
}

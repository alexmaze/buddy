import crypto from 'node:crypto';
import {
  createAssistantMessageEventStream,
  streamSimple,
  type Api,
  type AssistantMessage,
  type Model,
  type OpenAICompletionsCompat,
} from '@mariozechner/pi-ai';
import { Agent, type StreamFn } from '@mariozechner/pi-agent-core';
import type {
  CharacterModelOverrideConfig,
  ModelConnectionTestResultDTO,
  ModelProviderStoredConfig,
  ModelSlotConfig,
  ModelSlotId,
  ModelThinkingFormat,
  ModelThinkingLevel,
  VoiceConnectionTestResultDTO,
  VoiceModelStoredConfig,
} from '@buddy/shared';
import WebSocket from 'ws';
import type { AppConfig } from '../config.js';
import { wrapStreamFnWithDebug } from '../debug/streamDecorator.js';
import { wrapVoiceRuntimeWithDebug } from '../debug/voiceDecorator.js';
import type { BuddyDB } from '../db/client.js';
import {
  buildDefaultStoredModelSettings,
  getStoredModelSettings,
  isResolvedSlotLive,
  isVoiceLive,
  resolveModelSlot,
  type ResolvedModelSlot,
} from '../services/modelConfigService.js';
import type { ASRProvider, TTSProvider } from '../voice/interfaces.js';
import { createVoiceProvidersFromVoiceConfig } from '../voice/mock/mockVoiceProviders.js';

export interface BuddyModelRuntime {
  model: Model<Api>;
  streamFn: StreamFn;
  getApiKey: (provider: string) => string | undefined;
  mode: 'volcengine' | 'live' | 'mock';
  thinkingLevel: ModelThinkingLevel;
  maxHistoryMessages?: number | null;
  temperature?: number | null;
  timeoutMs?: number | null;
  providerName: string;
  slotId: ModelSlotId;
}

export interface ResolvedVoiceRuntime {
  asr: ASRProvider;
  tts: TTSProvider;
  config: VoiceModelStoredConfig;
}

function detectEffectiveThinkingFormat(
  provider: ModelProviderStoredConfig,
): Exclude<ModelThinkingFormat, 'auto'> {
  if (provider.thinkingFormat !== 'auto') {
    return provider.thinkingFormat;
  }
  const url = provider.baseUrl.toLowerCase();
  if (url.includes('volces.com') || url.includes('ark.')) return 'volcengine';
  if (url.includes('deepseek.com')) return 'deepseek';
  if (url.includes('dashscope') || url.includes('qwen')) return 'qwen';
  if (url.includes('openrouter.ai')) return 'openrouter';
  return 'openai';
}

export function buildPiModel(
  provider: ModelProviderStoredConfig,
  slot: ModelSlotConfig,
): Model<Api> {
  const effectiveFormat = detectEffectiveThinkingFormat(provider);
  const compat: OpenAICompletionsCompat | undefined =
    provider.api === 'openai-completions' && effectiveFormat !== 'volcengine'
      ? {
          thinkingFormat: effectiveFormat,
        }
      : undefined;

  const customHeaders =
    provider.headers && Object.keys(provider.headers).length > 0
      ? { ...provider.headers }
      : undefined;

  const requiresExplicitDisableThinking =
    provider.api === 'openai-completions' &&
    (effectiveFormat === 'deepseek' ||
      effectiveFormat === 'qwen' ||
      effectiveFormat === 'openrouter');

  return {
    id: slot.modelId,
    name: `${provider.name} (${slot.modelId})`,
    api: provider.api,
    provider: provider.id,
    baseUrl: provider.baseUrl,
    reasoning: slot.thinkingLevel !== 'off' || requiresExplicitDisableThinking,
    input: ['text'],
    cost: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
    },
    contextWindow: slot.contextWindow,
    maxTokens: slot.maxTokens,
    ...(customHeaders ? { headers: customHeaders } : {}),
    ...(compat ? { compat } : {}),
  } as Model<Api>;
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
        topics.length > 0 ? `一起探索了${topics[0]}` : '聊了一段很开心的日常故事',
      emotionLabel: isHighRisk
        ? 'anxious'
        : lastUserText.includes('难过') || lastUserText.includes('委屈')
          ? 'sad'
          : 'happy',
      summaryText: isHighRisk
        ? '孩子在对话中流露出明显受挫或同伴困扰信号，角色已先安抚情绪，建议家长及时温和沟通关注。'
        : `孩子与伙伴进行了愉快的互动交流${topics.length > 0 ? `，对「${topics[0]}」表现出了浓厚好奇心` : ''}。`,
      safetyLevel: isHighRisk ? 'high_risk' : 'normal',
      safetyCategory: isHighRisk ? 'bullying' : 'other',
      safetySummary: isHighRisk
        ? '检测到孩子提及被欺负或明显情绪困扰，请家长关注并温柔了解情况。'
        : '',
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

  if (
    lastUserText.includes('欺负') ||
    lastUserText.includes('难过') ||
    lastUserText.includes('委屈')
  ) {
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

    const lastUserMsg = [...context.messages].reverse().find((m) => m.role === 'user');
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

    const makePartial = (
      text: string,
      stopReason: AssistantMessage['stopReason'] = 'stop',
    ): AssistantMessage => ({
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

function createLiveStreamFn(
  provider: ModelProviderStoredConfig,
  slot: ModelSlotConfig,
): StreamFn {
  const effectiveFormat = detectEffectiveThinkingFormat(provider);

  return (model, context, options) => {
    const mergedHeaders =
      provider.headers && Object.keys(provider.headers).length > 0
        ? { ...provider.headers, ...(options?.headers ?? {}) }
        : options?.headers;

    return streamSimple(model, context, {
      ...options,
      maxTokens: slot.maxTokens,
      ...(typeof slot.temperature === 'number' ? { temperature: slot.temperature } : {}),
      ...(typeof slot.timeoutMs === 'number' ? { timeoutMs: slot.timeoutMs } : {}),
      ...(mergedHeaders ? { headers: mergedHeaders } : {}),
      onPayload: async (payload, targetModel) => {
        const base = options?.onPayload
          ? await options.onPayload(payload, targetModel)
          : payload;
        if (
          effectiveFormat === 'volcengine' &&
          provider.api === 'openai-completions' &&
          base &&
          typeof base === 'object'
        ) {
          const obj = { ...(base as Record<string, unknown>) };
          if (slot.thinkingLevel === 'off') {
            obj.thinking = { type: 'disabled' };
            delete obj.reasoning_effort;
          } else {
            obj.thinking = { type: 'enabled' };
            if (slot.thinkingLevel !== 'xhigh') {
              obj.reasoning_effort = slot.thinkingLevel;
            }
          }
          return obj;
        }
        return base;
      },
    });
  };
}

export function buildRuntimeFromResolved(
  resolved: ResolvedModelSlot,
  forceMock = false,
): BuddyModelRuntime {
  const live = isResolvedSlotLive(resolved, forceMock);
  const effectiveProvider: ModelProviderStoredConfig = resolved.provider ?? {
    id: 'mock-provider',
    name: 'Mock Provider',
    api: 'openai-completions',
    baseUrl: 'https://mock.local/v1',
    apiKey: '',
    thinkingFormat: 'auto',
    headers: {},
    enabled: false,
  };

  const model = buildPiModel(effectiveProvider, resolved.slot);
  const mode: BuddyModelRuntime['mode'] = live
    ? effectiveProvider.id === 'volcengine-ark'
      ? 'volcengine'
      : 'live'
    : 'mock';

  return {
    model,
    streamFn: live ? createLiveStreamFn(effectiveProvider, resolved.slot) : createMockStreamFn(10),
    getApiKey: () => (live ? effectiveProvider.apiKey : 'mock-key'),
    mode,
    thinkingLevel: resolved.slot.thinkingLevel,
    maxHistoryMessages: resolved.slot.maxHistoryMessages,
    temperature: resolved.slot.temperature,
    timeoutMs: resolved.slot.timeoutMs,
    providerName: effectiveProvider.name,
    slotId: resolved.slotId,
  };
}

/**
 * Backward-compatible helper used by tests or simple scripts without a DB handle.
 */
export function createModelRuntime(config: AppConfig, forceMock = false): BuddyModelRuntime {
  const defaults = buildDefaultStoredModelSettings(config);
  const resolved = resolveModelSlot(defaults, 'companion');
  return buildRuntimeFromResolved(resolved, forceMock);
}

/**
 * Dynamic, hot-reloading runtime resolver backed by SQLite app_config + .env fallback.
 */
export class ModelRuntimeResolver {
  constructor(
    private readonly db: BuddyDB,
    private readonly config: AppConfig,
    private readonly forceMock = false,
    private readonly isDebugEnabled: () => boolean = () => false,
  ) {}

  resolve(
    slotId: ModelSlotId,
    characterOverride?: CharacterModelOverrideConfig | null,
  ): BuddyModelRuntime {
    const stored = getStoredModelSettings(this.db, this.config);
    const resolved = resolveModelSlot(stored, slotId, characterOverride);
    const runtime = buildRuntimeFromResolved(resolved, this.forceMock);
    if (this.isDebugEnabled()) {
      return {
        ...runtime,
        streamFn: wrapStreamFnWithDebug(runtime.streamFn, {
          slotId: runtime.slotId,
          providerName: runtime.providerName,
          modelId: runtime.model.id,
          mode: runtime.mode,
          thinkingLevel: runtime.thinkingLevel,
          contextWindow: runtime.model.contextWindow,
          maxTokens: runtime.model.maxTokens,
        }),
      };
    }
    return runtime;
  }

  resolveVoice(): ResolvedVoiceRuntime {
    const stored = getStoredModelSettings(this.db, this.config);
    const providers = createVoiceProvidersFromVoiceConfig(stored.voice, this.forceMock);
    const voiceRuntime: ResolvedVoiceRuntime = {
      asr: providers.asr,
      tts: providers.tts,
      config: stored.voice,
    };
    return this.isDebugEnabled()
      ? wrapVoiceRuntimeWithDebug(voiceRuntime)
      : voiceRuntime;
  }

  getConfiguredTtsAudioFormat(): 'mp3' | 'pcm' {
    return getStoredModelSettings(this.db, this.config).voice.ttsAudioFormat;
  }

  async testModelConnection(params: {
    slotId?: ModelSlotId;
    providerId?: string;
    modelId?: string;
    thinkingLevel?: ModelThinkingLevel;
  }): Promise<ModelConnectionTestResultDTO> {
    const startMs = Date.now();
    const stored = getStoredModelSettings(this.db, this.config);
    const slotId: ModelSlotId = params.slotId ?? 'companion';
    let resolved = resolveModelSlot(stored, slotId);

    if (params.providerId || params.modelId || params.thinkingLevel) {
      let overrideProvider = resolved.provider;
      if (params.providerId) {
        const found = stored.providers.find((p) => p.id === params.providerId);
        if (!found) {
          return {
            ok: false,
            latencyMs: Date.now() - startMs,
            resolvedMode: 'live',
            modelId: params.modelId ?? resolved.slot.modelId,
            error: '该供应商尚未保存，请先点击「保存全部配置」后再测试连接。',
          };
        }
        overrideProvider = found;
      }
      resolved = {
        slotId,
        provider: overrideProvider,
        slot: {
          ...resolved.slot,
          ...(params.providerId ? { providerId: params.providerId } : {}),
          ...(params.modelId ? { modelId: params.modelId } : {}),
          ...(params.thinkingLevel ? { thinkingLevel: params.thinkingLevel } : {}),
          maxTokens: Math.min(resolved.slot.maxTokens, 128),
          timeoutMs: Math.min(resolved.slot.timeoutMs ?? 20_000, 20_000),
        },
        isInherited: false,
      };
    }

    const runtime = buildRuntimeFromResolved(resolved, this.forceMock);
    if (runtime.mode === 'mock') {
      return {
        ok: true,
        latencyMs: Date.now() - startMs,
        resolvedMode: 'mock',
        providerName: runtime.providerName,
        modelId: runtime.model.id,
        replyPreview: '当前未配置有效 API Key（或处于 Mock 模式），已降级为本地模拟回复。',
      };
    }

    try {
      let reply = '';
      const probeAgent = new Agent({
        sessionId: `probe_${crypto.randomUUID()}`,
        initialState: {
          systemPrompt: '你是一个连通性测试助手。请简短回复“OK”。',
          model: runtime.model,
          thinkingLevel: runtime.thinkingLevel,
          tools: [],
          messages: [],
        },
        streamFn: runtime.streamFn,
        getApiKey: runtime.getApiKey,
      });

      const unsub = probeAgent.subscribe((ev) => {
        if (ev.type === 'message_update' && ev.assistantMessageEvent.type === 'text_delta') {
          reply += ev.assistantMessageEvent.delta;
        }
      });

      try {
        await probeAgent.prompt('请回复 OK');
      } finally {
        unsub();
      }

      const lastMsg = probeAgent.state.messages[probeAgent.state.messages.length - 1];
      if (lastMsg && lastMsg.role === 'assistant' && lastMsg.stopReason === 'error') {
        return {
          ok: false,
          latencyMs: Date.now() - startMs,
          resolvedMode: 'live',
          providerName: runtime.providerName,
          modelId: runtime.model.id,
          error: lastMsg.errorMessage || '模型返回错误状态',
        };
      }

      return {
        ok: true,
        latencyMs: Date.now() - startMs,
        resolvedMode: 'live',
        providerName: runtime.providerName,
        modelId: runtime.model.id,
        replyPreview: reply.trim().slice(0, 80) || 'OK',
      };
    } catch (err) {
      return {
        ok: false,
        latencyMs: Date.now() - startMs,
        resolvedMode: 'live',
        providerName: runtime.providerName,
        modelId: runtime.model.id,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async testVoiceConnection(): Promise<VoiceConnectionTestResultDTO> {
    const startMs = Date.now();
    const stored = getStoredModelSettings(this.db, this.config);
    const voice = stored.voice;

    if (!isVoiceLive(voice, this.forceMock)) {
      return {
        ok: true,
        latencyMs: Date.now() - startMs,
        asrOk: true,
        ttsOk: true,
        asrMessage: 'Mock / 浏览器语音降级模式（未启用或未填写语音 API Key）',
        ttsMessage: 'Mock / 浏览器语音降级模式（未启用或未填写语音 API Key）',
      };
    }

    const probeWs = (url: string, headers: Record<string, string>): Promise<{ ok: boolean; message: string }> =>
      new Promise((resolve) => {
        let settled = false;
        const ws = new WebSocket(url, { headers });
        const timer = setTimeout(() => {
          if (settled) return;
          settled = true;
          try {
            ws.close();
          } catch {
            // ignore
          }
          resolve({ ok: false, message: '连接超时（8s）' });
        }, 8000);

        ws.on('open', () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          try {
            ws.close();
          } catch {
            // ignore
          }
          resolve({ ok: true, message: 'WebSocket 握手成功' });
        });

        ws.on('error', (err) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve({ ok: false, message: err.message });
        });
      });

    const ttsWssBase = voice.ttsBaseUrl
      .replace(/\/+$/, '')
      .replace(/^https:\/\//i, 'wss://')
      .replace(/^http:\/\//i, 'ws://');

    const [asrRes, ttsRes] = await Promise.all([
      probeWs(voice.asrEndpoint, {
        'x-api-key': voice.apiKey,
        'X-Api-Resource-Id': voice.asrResourceId,
        'X-Api-Connect-Id': crypto.randomUUID(),
      }),
      probeWs(
        `${ttsWssBase}/text-to-speech/multi_female_tuanzi_v3_uranus_bigtts/streaming-input`,
        {
          'X-Api-Key': voice.apiKey,
        },
      ),
    ]);

    return {
      ok: asrRes.ok && ttsRes.ok,
      latencyMs: Date.now() - startMs,
      asrOk: asrRes.ok,
      ttsOk: ttsRes.ok,
      asrMessage: asrRes.message,
      ttsMessage: ttsRes.message,
    };
  }
}

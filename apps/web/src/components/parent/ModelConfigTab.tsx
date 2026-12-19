import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  CustomVoicePreset,
  ModelApiProtocol,
  ModelConnectionTestResultDTO,
  ModelProviderInput,
  ModelSettingsPublicDTO,
  ModelSlotConfig,
  ModelSlotId,
  ModelThinkingFormat,
  ModelThinkingLevel,
  TtsAudioFormat,
  VoiceConnectionTestResultDTO,
} from '@buddy/shared';
import {
  ArrowUpRight,
  CheckCircle2,
  ClipboardList,
  Cpu,
  KeyRound,
  MessageCircle,
  Mic,
  Play,
  Plus,
  Presentation,
  Radio,
  RefreshCw,
  Save,
  Server,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
  Volume2,
  Wand2,
  XCircle,
  type LucideIcon,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { api } from '@/lib/api';
import { PcmStreamPlayer } from '@/lib/audio/pcmStreamPlayer';

interface ModelConfigTabProps {
  pinToken: string;
  settings: ModelSettingsPublicDTO;
  onUpdated: (next: ModelSettingsPublicDTO) => void;
}

type ConfigSectionTab = 'slots' | 'providers' | 'voice';

interface EditableProvider {
  id: string;
  name: string;
  api: ModelApiProtocol;
  baseUrl: string;
  hasApiKey: boolean;
  apiKeyMasked: string;
  apiKeyDraft: string;
  clearApiKey: boolean;
  thinkingFormat: ModelThinkingFormat;
  headersText: string;
  enabled: boolean;
}

interface EditableVoice {
  enabled: boolean;
  provider: 'volcengine';
  hasApiKey: boolean;
  apiKeyMasked: string;
  apiKeyDraft: string;
  clearApiKey: boolean;
  asrEndpoint: string;
  asrResourceId: string;
  ttsBaseUrl: string;
  ttsModelId: string;
  ttsAudioFormat: TtsAudioFormat;
  defaultSpeedRatio: number;
  defaultVolumeRatio: number;
  customVoices: CustomVoicePreset[];
}

const API_PROTOCOLS: Array<{ value: ModelApiProtocol; label: string; short: string }> = [
  { value: 'openai-completions', label: 'OpenAI 兼容 (Chat Completions)', short: 'OpenAI' },
  { value: 'openai-responses', label: 'OpenAI Responses API', short: 'Responses' },
  { value: 'anthropic-messages', label: 'Anthropic Messages (Claude)', short: 'Claude' },
  { value: 'google-generative-ai', label: 'Google Gemini 原生', short: 'Gemini' },
];

const THINKING_FORMATS: Array<{ value: ModelThinkingFormat; label: string }> = [
  { value: 'auto', label: '自动识别 (Auto)' },
  { value: 'volcengine', label: '火山方舟 (thinking: enabled/disabled)' },
  { value: 'openai', label: 'OpenAI (reasoning_effort)' },
  { value: 'deepseek', label: 'DeepSeek (thinking + reasoning_effort)' },
  { value: 'qwen', label: '通义千问 (enable_thinking)' },
  { value: 'openrouter', label: 'OpenRouter (reasoning.effort)' },
];

export const THINKING_LEVELS: Array<{ value: ModelThinkingLevel; label: string }> = [
  { value: 'off', label: '关闭 (off · 最低延迟)' },
  { value: 'minimal', label: '极简思考 (minimal)' },
  { value: 'low', label: '轻度思考 (low)' },
  { value: 'medium', label: '中度思考 (medium)' },
  { value: 'high', label: '深度思考 (high)' },
  { value: 'xhigh', label: '极深思考 (xhigh)' },
];

const PROVIDER_PRESETS: Array<{
  key: string;
  label: string;
  name: string;
  api: ModelApiProtocol;
  baseUrl: string;
  thinkingFormat: ModelThinkingFormat;
}> = [
  {
    key: 'volcengine',
    label: '火山方舟',
    name: '火山方舟',
    api: 'openai-completions',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    thinkingFormat: 'volcengine',
  },
  {
    key: 'deepseek',
    label: 'DeepSeek',
    name: 'DeepSeek',
    api: 'openai-completions',
    baseUrl: 'https://api.deepseek.com/v1',
    thinkingFormat: 'deepseek',
  },
  {
    key: 'openai',
    label: 'OpenAI',
    name: 'OpenAI',
    api: 'openai-responses',
    baseUrl: 'https://api.openai.com/v1',
    thinkingFormat: 'openai',
  },
  {
    key: 'anthropic',
    label: 'Anthropic Claude',
    name: 'Anthropic Claude',
    api: 'anthropic-messages',
    baseUrl: 'https://api.anthropic.com',
    thinkingFormat: 'auto',
  },
  {
    key: 'gemini',
    label: 'Google Gemini',
    name: 'Google Gemini',
    api: 'google-generative-ai',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    thinkingFormat: 'auto',
  },
  {
    key: 'custom',
    label: '自定义渠道',
    name: '自定义 OpenAI 兼容渠道',
    api: 'openai-completions',
    baseUrl: 'https://api.example.com/v1',
    thinkingFormat: 'auto',
  },
];

interface SlotMetaItem {
  id: ModelSlotId;
  shortTitle: string;
  title: string;
  description: string;
  alwaysEnabled?: boolean;
  icon: LucideIcon;
  accentBg: string;
  accentText: string;
  accentBorder: string;
  accentRing: string;
}

const SLOT_META: SlotMetaItem[] = [
  {
    id: 'companion',
    shortTitle: '陪伴对话',
    title: '陪伴对话（全局默认）',
    description:
      '孩子与角色语音/文本日常陪伴对话；单角色可在「角色工坊」中单独覆写。其余未开启独立配置的场景均自动继承此配置。',
    alwaysEnabled: true,
    icon: MessageCircle,
    accentBg: 'bg-sky-50 dark:bg-sky-500/15',
    accentText: 'text-sky-600 dark:text-sky-300',
    accentBorder: 'border-sky-200 dark:border-sky-500/35',
    accentRing: 'ring-sky-200 dark:ring-sky-500/25',
  },
  {
    id: 'manager',
    shortTitle: '家长管家',
    title: '家长端管理者 AI',
    description:
      '家长控制台的幕后成长管家，负责分析成长摘要与调用悄悄话工具，上下文超预算时自动压缩摘要。',
    icon: ShieldCheck,
    accentBg: 'bg-violet-50 dark:bg-violet-500/15',
    accentText: 'text-violet-600 dark:text-violet-300',
    accentBorder: 'border-violet-200 dark:border-violet-500/35',
    accentRing: 'ring-violet-200 dark:ring-violet-500/25',
  },
  {
    id: 'post_session',
    shortTitle: '会后复盘',
    title: '会话后复盘与安全分析',
    description:
      '会话结束后异步提取专属记忆、情绪晴雨表与高敏安全告警（同时用于管理者 AI 自动摘要压缩）。',
    icon: ClipboardList,
    accentBg: 'bg-amber-50 dark:bg-amber-500/15',
    accentText: 'text-amber-600 dark:text-amber-300',
    accentBorder: 'border-amber-200 dark:border-amber-500/35',
    accentRing: 'ring-amber-200 dark:ring-amber-500/25',
  },
  {
    id: 'visual_canvas',
    shortTitle: '画布',
    title: '画布生成',
    description:
      '根据对话异步创作 HTML/CSS/JS 画布作品（画面、互动小装置、分镜等），推荐配置代码与前端设计能力较强的模型。',
    icon: Presentation,
    accentBg: 'bg-emerald-50 dark:bg-emerald-500/15',
    accentText: 'text-emerald-600 dark:text-emerald-300',
    accentBorder: 'border-emerald-200 dark:border-emerald-500/35',
    accentRing: 'ring-emerald-200 dark:ring-emerald-500/25',
  },
  {
    id: 'character_generator',
    shortTitle: '角色生成',
    title: '角色生成（AI 辅助人设）',
    description:
      '用于角色工坊按一句话想法生成和微调伙伴人设、音色推荐与外貌说明；未启用时自动继承主对话模型。',
    icon: Sparkles,
    accentBg: 'bg-pink-50 dark:bg-pink-500/15',
    accentText: 'text-pink-600 dark:text-pink-300',
    accentBorder: 'border-pink-200 dark:border-pink-500/35',
    accentRing: 'ring-pink-200 dark:ring-pink-500/25',
  },
  {
    id: 'avatar_generator',
    shortTitle: 'AI 头像生成',
    title: 'AI 头像生成（7 态卡通 SVG）',
    description:
      '用于角色工坊按外貌说明生成和微调 7 态卡通矢量 SVG 头像，推荐配置擅长 SVG/前端绘图的模型；未启用时自动继承主对话模型。',
    icon: Wand2,
    accentBg: 'bg-cyan-50 dark:bg-cyan-500/15',
    accentText: 'text-cyan-600 dark:text-cyan-300',
    accentBorder: 'border-cyan-200 dark:border-cyan-500/35',
    accentRing: 'ring-cyan-200 dark:ring-cyan-500/25',
  },
];

function serializeHeaders(headers: Record<string, string>): string {
  const entries = Object.entries(headers);
  if (entries.length === 0) return '';
  return entries.map(([k, v]) => `${k}: ${v}`).join('\n');
}

function parseHeadersText(text: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const idx = trimmed.indexOf(':');
    if (idx > 0) {
      const k = trimmed.slice(0, idx).trim();
      const v = trimmed.slice(idx + 1).trim();
      if (k) result[k] = v;
    }
  }
  return result;
}

function toEditableProviders(settings: ModelSettingsPublicDTO): EditableProvider[] {
  return settings.providers.map((p) => ({
    id: p.id,
    name: p.name,
    api: p.api,
    baseUrl: p.baseUrl,
    hasApiKey: p.hasApiKey,
    apiKeyMasked: p.apiKeyMasked,
    apiKeyDraft: '',
    clearApiKey: false,
    thinkingFormat: p.thinkingFormat,
    headersText: serializeHeaders(p.headers),
    enabled: p.enabled,
  }));
}

function toEditableVoice(settings: ModelSettingsPublicDTO): EditableVoice {
  return {
    enabled: settings.voice.enabled,
    provider: 'volcengine',
    hasApiKey: settings.voice.hasApiKey,
    apiKeyMasked: settings.voice.apiKeyMasked,
    apiKeyDraft: '',
    clearApiKey: false,
    asrEndpoint: settings.voice.asrEndpoint,
    asrResourceId: settings.voice.asrResourceId,
    ttsBaseUrl: settings.voice.ttsBaseUrl,
    ttsModelId: settings.voice.ttsModelId,
    ttsAudioFormat: settings.voice.ttsAudioFormat ?? 'mp3',
    defaultSpeedRatio: settings.voice.defaultSpeedRatio,
    defaultVolumeRatio: settings.voice.defaultVolumeRatio,
    customVoices: (settings.voice.customVoices ?? []).map((v) => ({
      id: v.id,
      label: v.label,
      hint: v.hint ?? '',
    })),
  };
}

function formatCompactWindow(n: number): string {
  if (n >= 1000) return `${Math.round(n / 1000)}k`;
  return String(n);
}

export function ModelConfigTab({ pinToken, settings, onUpdated }: ModelConfigTabProps) {
  const [providers, setProviders] = useState<EditableProvider[]>(() => toEditableProviders(settings));
  const [slots, setSlots] = useState<Record<ModelSlotId, ModelSlotConfig>>(() => settings.slots);
  const [voice, setVoice] = useState<EditableVoice>(() => toEditableVoice(settings));

  const [sectionTab, setSectionTab] = useState<ConfigSectionTab>('slots');
  const [activeSlotId, setActiveSlotId] = useState<ModelSlotId>('companion');
  const [activeProviderId, setActiveProviderId] = useState<string>(
    () => settings.providers[0]?.id ?? '',
  );
  const [showPresetPicker, setShowPresetPicker] = useState(false);
  const [isDirty, setIsDirty] = useState(false);

  const [saving, setSaving] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null,
  );
  const [testingSlot, setTestingSlot] = useState<ModelSlotId | null>(null);
  const [slotTestResults, setSlotTestResults] = useState<
    Partial<Record<ModelSlotId, ModelConnectionTestResultDTO>>
  >({});
  const [testingVoice, setTestingVoice] = useState(false);
  const [voiceTestResult, setVoiceTestResult] = useState<VoiceConnectionTestResultDTO | null>(null);
  const [previewingVoiceIdx, setPreviewingVoiceIdx] = useState<number | null>(null);
  const [voicePreviewState, setVoicePreviewState] = useState<'idle' | 'loading' | 'playing'>('idle');
  const [voicePreviewFeedback, setVoicePreviewFeedback] = useState<{
    idx: number;
    type: 'info' | 'err';
    text: string;
  } | null>(null);
  const voicePreviewSeqRef = useRef(0);
  const voicePreviewAbortRef = useRef<AbortController | null>(null);
  const voicePcmPlayerRef = useRef<PcmStreamPlayer | null>(null);
  if (!voicePcmPlayerRef.current) {
    voicePcmPlayerRef.current = new PcmStreamPlayer(() => {
      setVoicePreviewState((cur) => (cur === 'playing' ? 'idle' : cur));
      setPreviewingVoiceIdx(null);
    });
  }

  const stopCustomVoicePreview = useCallback(() => {
    voicePreviewSeqRef.current += 1;
    voicePreviewAbortRef.current?.abort();
    voicePreviewAbortRef.current = null;
    voicePcmPlayerRef.current?.stop();
    setVoicePreviewState('idle');
    setPreviewingVoiceIdx(null);
  }, []);

  useEffect(() => {
    if (sectionTab !== 'voice') {
      stopCustomVoicePreview();
      setVoicePreviewFeedback(null);
    }
  }, [sectionTab, stopCustomVoicePreview]);

  useEffect(() => {
    return () => {
      voicePreviewAbortRef.current?.abort();
      voicePcmPlayerRef.current?.dispose();
    };
  }, []);

  useEffect(() => {
    setProviders(toEditableProviders(settings));
    setSlots(settings.slots);
    setVoice(toEditableVoice(settings));
    setIsDirty(false);
    setActiveProviderId((prev) =>
      settings.providers.some((p) => p.id === prev) ? prev : (settings.providers[0]?.id ?? ''),
    );
  }, [settings]);

  const activeProviderIndex = useMemo(() => {
    const idx = providers.findIndex((p) => p.id === activeProviderId);
    return idx >= 0 ? idx : 0;
  }, [providers, activeProviderId]);

  const activeProvider = providers[activeProviderIndex] ?? providers[0] ?? null;

  const activeSlotMeta = useMemo(
    () => SLOT_META.find((m) => m.id === activeSlotId) ?? SLOT_META[0]!,
    [activeSlotId],
  );
  const activeSlot = slots[activeSlotMeta.id];

  const configuredProviderCount = useMemo(
    () => providers.filter((p) => p.enabled && ((p.hasApiKey && !p.clearApiKey) || p.apiKeyDraft.trim())).length,
    [providers],
  );

  const customSlotCount = useMemo(
    () => SLOT_META.filter((m) => !m.alwaysEnabled && slots[m.id]?.enabled).length,
    [slots],
  );

  const addProviderPreset = (presetKey: string) => {
    const preset = PROVIDER_PRESETS.find((p) => p.key === presetKey) ?? PROVIDER_PRESETS[0]!;
    const suffix = Math.random().toString(36).slice(2, 6);
    const id = `${preset.key}-${suffix}`;
    setProviders((prev) => [
      ...prev,
      {
        id,
        name: preset.name,
        api: preset.api,
        baseUrl: preset.baseUrl,
        hasApiKey: false,
        apiKeyMasked: '',
        apiKeyDraft: '',
        clearApiKey: false,
        thinkingFormat: preset.thinkingFormat,
        headersText: '',
        enabled: true,
      },
    ]);
    setActiveProviderId(id);
    setShowPresetPicker(false);
    setIsDirty(true);
  };

  const updateProvider = (index: number, patch: Partial<EditableProvider>) => {
    setProviders((prev) => prev.map((p, i) => (i === index ? { ...p, ...patch } : p)));
    setIsDirty(true);
  };

  const removeProvider = (index: number) => {
    if (providers.length <= 1) return;
    const removed = providers[index]!;
    const remaining = providers.filter((_, i) => i !== index);
    setProviders(remaining);
    const fallbackId = remaining[Math.max(0, index - 1)]?.id ?? remaining[0]!.id;
    setActiveProviderId(fallbackId);
    setSlots((prev) => {
      const next = { ...prev };
      (Object.keys(next) as ModelSlotId[]).forEach((slotId) => {
        if (next[slotId].providerId === removed.id) {
          next[slotId] = { ...next[slotId], providerId: fallbackId };
        }
      });
      return next;
    });
    setIsDirty(true);
  };

  const updateSlot = (slotId: ModelSlotId, patch: Partial<ModelSlotConfig>) => {
    setSlots((prev) => ({
      ...prev,
      [slotId]: { ...prev[slotId], ...patch },
    }));
    setIsDirty(true);
  };

  const updateVoice = (patch: Partial<EditableVoice>) => {
    setVoice((prev) => ({ ...prev, ...patch }));
    setIsDirty(true);
  };

  const addCustomVoice = () => {
    setVoice((prev) => ({
      ...prev,
      customVoices: [...prev.customVoices, { id: '', label: '', hint: '' }],
    }));
    setIsDirty(true);
  };

  const updateCustomVoice = (index: number, patch: Partial<CustomVoicePreset>) => {
    setVoice((prev) => ({
      ...prev,
      customVoices: prev.customVoices.map((item, i) => (i === index ? { ...item, ...patch } : item)),
    }));
    setIsDirty(true);
  };

  const removeCustomVoice = (index: number) => {
    if (previewingVoiceIdx === index) {
      stopCustomVoicePreview();
    }
    setVoice((prev) => ({
      ...prev,
      customVoices: prev.customVoices.filter((_, i) => i !== index),
    }));
    setVoicePreviewFeedback(null);
    setIsDirty(true);
  };

  const handlePreviewCustomVoice = async (index: number) => {
    const item = voice.customVoices[index];
    const targetVoiceId = item?.id.trim() ?? '';
    if (!targetVoiceId) {
      setVoicePreviewFeedback({ idx: index, type: 'err', text: '请先填写 voice_id 再试听' });
      return;
    }

    if (previewingVoiceIdx === index && voicePreviewState !== 'idle') {
      stopCustomVoicePreview();
      return;
    }

    voicePcmPlayerRef.current?.unlock();
    const seq = ++voicePreviewSeqRef.current;
    voicePreviewAbortRef.current?.abort();
    voicePreviewAbortRef.current = null;
    voicePcmPlayerRef.current?.stop();

    setPreviewingVoiceIdx(index);
    setVoicePreviewState('loading');
    setVoicePreviewFeedback(null);

    const controller = new AbortController();
    voicePreviewAbortRef.current = controller;

    try {
      const label = item?.label.trim();
      const text = label
        ? `你好呀，我是${label}，很高兴认识你！`
        : '你好呀，我是你的自定义特色音色，很高兴认识你！';
      const preview = await api.previewCharacterVoice(
        pinToken,
        { voiceId: targetVoiceId, text },
        controller.signal,
      );
      if (seq !== voicePreviewSeqRef.current) return;
      voicePreviewAbortRef.current = null;

      if (preview.mode === 'volcengine' && preview.audioBase64) {
        setVoicePreviewState('playing');
        voicePcmPlayerRef.current?.playBase64Audio(
          preview.audioBase64,
          preview.mimeType ?? 'audio/pcm;rate=24000',
        );
        return;
      }

      setVoicePreviewFeedback({
        idx: index,
        type: 'info',
        text: '未配置火山语音，当前使用浏览器语音试听',
      });
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(preview.text);
        utter.lang = 'zh-CN';
        utter.rate = 1.02;
        utter.onend = () => {
          if (seq === voicePreviewSeqRef.current) {
            setVoicePreviewState('idle');
            setPreviewingVoiceIdx(null);
          }
        };
        utter.onerror = () => {
          if (seq === voicePreviewSeqRef.current) {
            setVoicePreviewState('idle');
            setPreviewingVoiceIdx(null);
          }
        };
        setVoicePreviewState('playing');
        window.speechSynthesis.speak(utter);
      } else {
        setVoicePreviewState('idle');
        setPreviewingVoiceIdx(null);
      }
    } catch (err) {
      if (seq !== voicePreviewSeqRef.current) return;
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setVoicePreviewState('idle');
      setPreviewingVoiceIdx(null);
      setVoicePreviewFeedback({
        idx: index,
        type: 'err',
        text: err instanceof Error ? err.message : '试听失败，请检查 voice_id 是否正确',
      });
    }
  };

  const handleSaveAll = async () => {
    setSaving(true);
    setStatusMessage(null);
    try {
      const providerPayload: ModelProviderInput[] = providers.map((p) => ({
        id: p.id.trim(),
        name: p.name.trim(),
        api: p.api,
        baseUrl: p.baseUrl.trim(),
        ...(p.apiKeyDraft.trim() ? { apiKey: p.apiKeyDraft.trim() } : {}),
        ...(p.clearApiKey ? { clearApiKey: true } : {}),
        thinkingFormat: p.thinkingFormat,
        headers: parseHeadersText(p.headersText),
        enabled: p.enabled,
      }));

      const sanitizeSlot = (slot: ModelSlotConfig): ModelSlotConfig => ({
        enabled: slot.enabled,
        providerId: slot.providerId,
        modelId: slot.modelId.trim(),
        contextWindow: Math.round(Number.isFinite(slot.contextWindow) ? slot.contextWindow : 128000),
        maxTokens: Math.round(Number.isFinite(slot.maxTokens) ? slot.maxTokens : 4096),
        thinkingLevel: slot.thinkingLevel,
        temperature:
          slot.temperature === null || slot.temperature === undefined || !Number.isFinite(slot.temperature)
            ? null
            : slot.temperature,
        timeoutMs:
          slot.timeoutMs === null || slot.timeoutMs === undefined || !Number.isFinite(slot.timeoutMs)
            ? null
            : Math.round(slot.timeoutMs),
        ...(slot.maxHistoryMessages !== undefined
          ? { maxHistoryMessages: slot.maxHistoryMessages }
          : {}),
      });

      const nonEmptyCustomVoices = voice.customVoices.filter(
        (v) => v.id.trim() || v.label.trim() || v.hint.trim(),
      );
      const seenCustomVoiceIds = new Set<string>();
      const customVoicesPayload: CustomVoicePreset[] = [];
      for (let i = 0; i < nonEmptyCustomVoices.length; i += 1) {
        const item = nonEmptyCustomVoices[i]!;
        const id = item.id.trim();
        const label = item.label.trim();
        const hint = item.hint.trim();
        if (!id || !label) {
          throw new Error(`第 ${i + 1} 条自定义音色的名称和 voice_id 均不能为空`);
        }
        if (seenCustomVoiceIds.has(id)) {
          throw new Error(`自定义音色 ID「${id}」重复，请检查后重试`);
        }
        seenCustomVoiceIds.add(id);
        customVoicesPayload.push({ id, label, hint });
      }

      const updated = await api.updateModelSettings(pinToken, {
        providers: providerPayload,
        slots: {
          companion: sanitizeSlot(slots.companion),
          manager: sanitizeSlot(slots.manager),
          post_session: sanitizeSlot(slots.post_session),
          visual_canvas: sanitizeSlot(slots.visual_canvas),
          character_generator: sanitizeSlot(slots.character_generator),
          avatar_generator: sanitizeSlot(slots.avatar_generator),
        },
        voice: {
          enabled: voice.enabled,
          provider: 'volcengine',
          ...(voice.apiKeyDraft.trim() ? { apiKey: voice.apiKeyDraft.trim() } : {}),
          ...(voice.clearApiKey ? { clearApiKey: true } : {}),
          asrEndpoint: voice.asrEndpoint.trim(),
          asrResourceId: voice.asrResourceId.trim(),
          ttsBaseUrl: voice.ttsBaseUrl.trim(),
          ttsModelId: voice.ttsModelId.trim(),
          ttsAudioFormat: voice.ttsAudioFormat,
          defaultSpeedRatio: Number.isFinite(voice.defaultSpeedRatio)
            ? voice.defaultSpeedRatio
            : 1.0,
          defaultVolumeRatio: Number.isFinite(voice.defaultVolumeRatio)
            ? voice.defaultVolumeRatio
            : 1.0,
          customVoices: customVoicesPayload,
        },
      });
      onUpdated(updated);
      setIsDirty(false);
      setStatusMessage({
        type: 'ok',
        text: '模型与语音配置已保存并热生效（新建对话与后续调用将立即使用新配置）',
      });
    } catch (err) {
      setStatusMessage({
        type: 'err',
        text: `保存失败：${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      setSaving(false);
    }
  };

  const handleTestSlot = async (slotId: ModelSlotId) => {
    setTestingSlot(slotId);
    try {
      const slot = slots[slotId];
      const useOwn = slot.enabled || slotId === 'companion';
      const res = await api.testModelConnection(pinToken, {
        slotId,
        providerId: useOwn ? slot.providerId : slots.companion.providerId,
        modelId: useOwn ? slot.modelId : slots.companion.modelId,
        thinkingLevel: useOwn ? slot.thinkingLevel : slots.companion.thinkingLevel,
      });
      setSlotTestResults((prev) => ({ ...prev, [slotId]: res }));
    } catch (err) {
      setSlotTestResults((prev) => ({
        ...prev,
        [slotId]: {
          ok: false,
          latencyMs: 0,
          resolvedMode: 'live',
          error: err instanceof Error ? err.message : String(err),
        },
      }));
    } finally {
      setTestingSlot(null);
    }
  };

  const handleTestVoice = async () => {
    setTestingVoice(true);
    try {
      const res = await api.testVoiceConnection(pinToken);
      setVoiceTestResult(res);
    } catch (err) {
      setVoiceTestResult({
        ok: false,
        latencyMs: 0,
        asrOk: false,
        ttsOk: false,
        asrMessage: err instanceof Error ? err.message : String(err),
        ttsMessage: '请求失败',
      });
    } finally {
      setTestingVoice(false);
    }
  };

  const getProviderName = (providerId: string) =>
    providers.find((p) => p.id === providerId)?.name ?? providerId;

  const ActiveSlotIcon = activeSlotMeta.icon;
  const activeSlotEffectiveMode = settings.effectiveModes.slots[activeSlotMeta.id];
  const activeSlotTestRes = slotTestResults[activeSlotMeta.id];
  const isActiveSlotOwn = Boolean(activeSlotMeta.alwaysEnabled || activeSlot.enabled);

  return (
    <div className="space-y-4">
      {/* Top action header */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-white/90 bg-white/85 px-5 py-4 shadow-[0_8px_30px_rgb(15,23,42,0.045)] backdrop-blur-md dark:border-slate-700/70 dark:bg-slate-900/80">
        <div>
          <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">大模型与语音配置中心</h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            按业务域分标签管理渠道密钥、6 个场景模型与实时语音；切换标签不丢草稿，点击右侧统一保存热生效。
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          {isDirty && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300">
              <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
              有未保存修改
            </span>
          )}
          <Button variant="warm" onClick={() => void handleSaveAll()} disabled={saving}>
            {saving ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            {saving ? '保存中...' : '保存全部配置'}
          </Button>
        </div>
      </div>

      {statusMessage && (
        <div
          className={`flex items-center gap-2 rounded-2xl border px-4 py-3 text-sm ${
            statusMessage.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300'
              : 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-500/35 dark:bg-rose-500/15 dark:text-rose-300'
          }`}
        >
          {statusMessage.type === 'ok' ? (
            <CheckCircle2 className="h-4 w-4 shrink-0" />
          ) : (
            <XCircle className="h-4 w-4 shrink-0" />
          )}
          <span>{statusMessage.text}</span>
        </div>
      )}

      {/* Level 1: 3 Domain Tabs */}
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
        <button
          type="button"
          onClick={() => setSectionTab('slots')}
          className={`flex items-center justify-between gap-3 rounded-3xl border px-4 py-3.5 text-left backdrop-blur-md transition-all cursor-pointer ${
            sectionTab === 'slots'
              ? 'border-amber-300/90 bg-white/95 shadow-md shadow-amber-500/10 ring-2 ring-amber-200/70 dark:border-amber-500/50 dark:bg-slate-900/90 dark:ring-amber-500/25'
              : 'border-white/90 bg-white/65 shadow-2xs hover:bg-white/90 dark:border-slate-700/70 dark:bg-slate-900/60 dark:hover:bg-slate-800/80'
          }`}
        >
          <div className="flex items-center gap-3 min-w-0">
            <span
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl transition-colors ${
                sectionTab === 'slots'
                  ? 'bg-gradient-to-b from-amber-400 to-amber-500 text-slate-900 shadow-xs'
                  : 'bg-white/90 text-slate-500 shadow-2xs dark:bg-slate-800 dark:text-slate-400'
              }`}
            >
              <Cpu className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <div className="text-sm font-bold text-slate-900 dark:text-slate-100">场景模型分配</div>
              <div className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                6 个场景 · {customSlotCount} 项独立配置
              </div>
            </div>
          </div>
          <Badge variant={sectionTab === 'slots' ? 'secondary' : 'outline'} className="shrink-0 text-[11px]">
            6 槽位
          </Badge>
        </button>

        <button
          type="button"
          onClick={() => setSectionTab('providers')}
          className={`flex items-center justify-between gap-3 rounded-3xl border px-4 py-3.5 text-left backdrop-blur-md transition-all cursor-pointer ${
            sectionTab === 'providers'
              ? 'border-amber-300/90 bg-white/95 shadow-md shadow-amber-500/10 ring-2 ring-amber-200/70 dark:border-amber-500/50 dark:bg-slate-900/90 dark:ring-amber-500/25'
              : 'border-white/90 bg-white/65 shadow-2xs hover:bg-white/90 dark:border-slate-700/70 dark:bg-slate-900/60 dark:hover:bg-slate-800/80'
          }`}
        >
          <div className="flex items-center gap-3 min-w-0">
            <span
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl transition-colors ${
                sectionTab === 'providers'
                  ? 'bg-gradient-to-b from-amber-400 to-amber-500 text-slate-900 shadow-xs'
                  : 'bg-white/90 text-slate-500 shadow-2xs dark:bg-slate-800 dark:text-slate-400'
              }`}
            >
              <Server className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <div className="text-sm font-bold text-slate-900 dark:text-slate-100">模型渠道 (Providers)</div>
              <div className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                {providers.length} 个渠道 · {configuredProviderCount} 个已就绪
              </div>
            </div>
          </div>
          <Badge variant={sectionTab === 'providers' ? 'secondary' : 'outline'} className="shrink-0 text-[11px]">
            {providers.length} 渠道
          </Badge>
        </button>

        <button
          type="button"
          onClick={() => setSectionTab('voice')}
          className={`flex items-center justify-between gap-3 rounded-3xl border px-4 py-3.5 text-left backdrop-blur-md transition-all cursor-pointer ${
            sectionTab === 'voice'
              ? 'border-amber-300/90 bg-white/95 shadow-md shadow-amber-500/10 ring-2 ring-amber-200/70 dark:border-amber-500/50 dark:bg-slate-900/90 dark:ring-amber-500/25'
              : 'border-white/90 bg-white/65 shadow-2xs hover:bg-white/90 dark:border-slate-700/70 dark:bg-slate-900/60 dark:hover:bg-slate-800/80'
          }`}
        >
          <div className="flex items-center gap-3 min-w-0">
            <span
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl transition-colors ${
                sectionTab === 'voice'
                  ? 'bg-gradient-to-b from-amber-400 to-amber-500 text-slate-900 shadow-xs'
                  : 'bg-white/90 text-slate-500 shadow-2xs dark:bg-slate-800 dark:text-slate-400'
              }`}
            >
              <Mic className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <div className="text-sm font-bold text-slate-900 dark:text-slate-100">语音模型 (ASR / TTS)</div>
              <div className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                豆包 Seed-ASR 2.0 / TTS 3.0
              </div>
            </div>
          </div>
          <Badge
            variant={settings.effectiveModes.ttsMode === 'volcengine' ? 'secondary' : 'outline'}
            className="shrink-0 text-[11px]"
          >
            {settings.effectiveModes.ttsMode === 'volcengine' ? '豆包实时' : '浏览器降级'}
          </Badge>
        </button>
      </div>

      {/* ============================================================
          TAB 1: 场景模型分配 (Master-Detail Vertical Tabs)
         ============================================================ */}
      {sectionTab === 'slots' && (
        <div className="flex flex-col gap-4 md:flex-row">
          {/* Left rail: 6 slot tabs */}
          <div className="flex gap-2 overflow-x-auto pb-1 md:w-64 md:shrink-0 md:flex-col md:overflow-visible md:pb-0">
            {SLOT_META.map((meta) => {
              const Icon = meta.icon;
              const slot = slots[meta.id];
              const selected = activeSlotMeta.id === meta.id;
              const effectiveMode = settings.effectiveModes.slots[meta.id];
              const isOwn = Boolean(meta.alwaysEnabled || slot.enabled);
              const subText = meta.alwaysEnabled
                ? slot.modelId || '未填模型 ID'
                : isOwn
                  ? `独立 · ${slot.modelId || '未填模型'}`
                  : '继承全局默认';

              return (
                <button
                  key={meta.id}
                  type="button"
                  onClick={() => setActiveSlotId(meta.id)}
                  className={`group flex min-w-[168px] md:min-w-0 items-center gap-3 rounded-2xl border px-3 py-2.5 text-left backdrop-blur-sm transition-all cursor-pointer ${
                    selected
                      ? `${meta.accentBorder} bg-white/95 shadow-sm ring-2 ${meta.accentRing} dark:bg-slate-900/90`
                      : 'border-white/90 bg-white/65 shadow-2xs hover:bg-white/90 dark:border-slate-700/70 dark:bg-slate-900/60 dark:hover:bg-slate-800/80'
                  }`}
                >
                  <span
                    className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${meta.accentBg} ${meta.accentText}`}
                  >
                    <Icon className="h-4 w-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="truncate text-xs font-bold text-slate-900 dark:text-slate-100">
                        {meta.shortTitle}
                      </span>
                      <span
                        className={`h-2 w-2 shrink-0 rounded-full ${
                          effectiveMode === 'live' ? 'bg-emerald-500' : 'bg-slate-300 dark:bg-slate-600'
                        }`}
                        title={effectiveMode === 'live' ? 'Live 实时模式' : 'Mock 模式'}
                      />
                    </div>
                    <div className="truncate text-[11px] text-slate-500 dark:text-slate-400">{subText}</div>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Right detail panel */}
          <div className="min-w-0 flex-1 rounded-3xl border border-white/90 bg-white/85 p-5 shadow-[0_8px_30px_rgb(15,23,42,0.045)] backdrop-blur-md space-y-5 dark:border-slate-700/70 dark:bg-slate-900/80">
            {/* Slot header */}
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4 dark:border-slate-800">
              <div className="flex items-start gap-3">
                <span
                  className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl ${activeSlotMeta.accentBg} ${activeSlotMeta.accentText}`}
                >
                  <ActiveSlotIcon className="h-5 w-5" />
                </span>
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h4 className="text-base font-bold text-slate-900 dark:text-slate-100">{activeSlotMeta.title}</h4>
                    <Badge
                      variant={activeSlotEffectiveMode === 'live' ? 'secondary' : 'outline'}
                      className="text-[11px]"
                    >
                      {activeSlotEffectiveMode === 'live' ? 'Live' : 'Mock'}
                    </Badge>
                    {!activeSlotMeta.alwaysEnabled && (
                      <Badge
                        variant="outline"
                        className={
                          activeSlot.enabled
                            ? 'border-amber-200 bg-amber-50 text-[11px] text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300'
                            : 'text-[11px] text-slate-500 dark:text-slate-400'
                        }
                      >
                        {activeSlot.enabled ? '独立配置' : '继承默认'}
                      </Badge>
                    )}
                  </div>
                  <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                    {activeSlotMeta.description}
                  </p>
                </div>
              </div>

              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={testingSlot === activeSlotMeta.id}
                onClick={() => void handleTestSlot(activeSlotMeta.id)}
              >
                {testingSlot === activeSlotMeta.id ? (
                  <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Play className="h-3.5 w-3.5" />
                )}
                测试连接
              </Button>
            </div>

            {/* Mode selector for non-companion slots */}
            {!activeSlotMeta.alwaysEnabled && (
              <div className="inline-flex rounded-full border border-slate-200/80 bg-white/80 p-0.5 shadow-2xs dark:border-slate-700/80 dark:bg-slate-800/80">
                <button
                  type="button"
                  onClick={() => updateSlot(activeSlotMeta.id, { enabled: false })}
                  className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition-all cursor-pointer ${
                    !activeSlot.enabled
                      ? 'bg-slate-900 text-white shadow-xs dark:bg-amber-500 dark:text-slate-950'
                      : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-100'
                  }`}
                >
                  继承陪伴对话默认
                </button>
                <button
                  type="button"
                  onClick={() => updateSlot(activeSlotMeta.id, { enabled: true })}
                  className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition-all cursor-pointer ${
                    activeSlot.enabled
                      ? 'bg-slate-900 text-white shadow-xs dark:bg-amber-500 dark:text-slate-950'
                      : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-100'
                  }`}
                >
                  使用独立模型配置
                </button>
              </div>
            )}

            {/* Inherited read-only preview OR Editable fields */}
            {!isActiveSlotOwn ? (
              <div className="rounded-2xl border border-dashed border-amber-200/80 bg-amber-50/35 p-4 space-y-3 dark:border-amber-500/30 dark:bg-amber-500/10">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                    当前实际生效配置（继承自「陪伴对话 · 全局默认」）
                  </span>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-7 text-xs text-slate-600 dark:text-slate-300"
                      onClick={() => setActiveSlotId('companion')}
                    >
                      去编辑全局默认
                      <ArrowUpRight className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-7 text-xs"
                      onClick={() => updateSlot(activeSlotMeta.id, { enabled: true })}
                    >
                      开启独立配置
                    </Button>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div className="rounded-xl border border-slate-200/80 bg-white px-3 py-2 dark:border-slate-700/80 dark:bg-slate-800/80">
                    <div className="text-[11px] text-slate-400">模型渠道</div>
                    <div className="mt-0.5 truncate text-xs font-semibold text-slate-800 dark:text-slate-100">
                      {getProviderName(slots.companion.providerId)}
                    </div>
                  </div>
                  <div className="rounded-xl border border-slate-200/80 bg-white px-3 py-2 dark:border-slate-700/80 dark:bg-slate-800/80">
                    <div className="text-[11px] text-slate-400">模型 ID</div>
                    <div className="mt-0.5 truncate font-mono text-xs font-semibold text-slate-800 dark:text-slate-100">
                      {slots.companion.modelId || '未设置'}
                    </div>
                  </div>
                  <div className="rounded-xl border border-slate-200/80 bg-white px-3 py-2 dark:border-slate-700/80 dark:bg-slate-800/80">
                    <div className="text-[11px] text-slate-400">思考等级</div>
                    <div className="mt-0.5 truncate text-xs font-semibold text-slate-800 dark:text-slate-100">
                      {slots.companion.thinkingLevel}
                    </div>
                  </div>
                  <div className="rounded-xl border border-slate-200/80 bg-white px-3 py-2 dark:border-slate-700/80 dark:bg-slate-800/80">
                    <div className="text-[11px] text-slate-400">窗口 / 输出</div>
                    <div className="mt-0.5 truncate text-xs font-semibold text-slate-800 dark:text-slate-100">
                      {formatCompactWindow(slots.companion.contextWindow)} / {slots.companion.maxTokens}
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                {/* Primary model config */}
                <div className="rounded-2xl border border-white/85 bg-amber-50/35 p-4 space-y-3 dark:border-slate-700/70 dark:bg-amber-500/10">
                  <div className="text-xs font-bold text-slate-700 dark:text-slate-200">核心模型选择</div>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <label className="space-y-1 text-xs font-medium text-slate-600 dark:text-slate-300">
                      <span>模型渠道</span>
                      <select
                        value={activeSlot.providerId}
                        onChange={(e) =>
                          updateSlot(activeSlotMeta.id, { providerId: e.target.value })
                        }
                        className="flex h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-xs text-slate-800 dark:border-slate-700/80 dark:bg-slate-800/90 dark:text-slate-100"
                      >
                        {providers.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} ({p.id})
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="space-y-1 text-xs font-medium text-slate-600 dark:text-slate-300">
                      <span>模型 ID (Model ID)</span>
                      <Input
                        value={activeSlot.modelId}
                        onChange={(e) =>
                          updateSlot(activeSlotMeta.id, { modelId: e.target.value })
                        }
                        placeholder="如 doubao-seed-1-6-250615 / deepseek-chat"
                        className="bg-white font-mono text-xs dark:bg-slate-800/90"
                      />
                    </label>

                    <label className="space-y-1 text-xs font-medium text-slate-600 dark:text-slate-300">
                      <span>思考等级 (Thinking Level)</span>
                      <select
                        value={activeSlot.thinkingLevel}
                        onChange={(e) =>
                          updateSlot(activeSlotMeta.id, {
                            thinkingLevel: e.target.value as ModelThinkingLevel,
                          })
                        }
                        className="flex h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-xs text-slate-800 dark:border-slate-700/80 dark:bg-slate-800/90 dark:text-slate-100"
                      >
                        {THINKING_LEVELS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                </div>

                {/* Collapsible advanced params */}
                <details className="rounded-2xl border border-white/90 bg-white/75 px-4 py-3 text-xs shadow-2xs dark:border-slate-700/70 dark:bg-slate-800/70">
                  <summary className="flex cursor-pointer select-none flex-wrap items-center justify-between gap-2 font-semibold text-slate-700 dark:text-slate-200">
                    <span className="flex items-center gap-1.5">
                      <SlidersHorizontal className="h-3.5 w-3.5 text-slate-400" />
                      高级参数（上下文、输出上限、采样温度与超时）
                    </span>
                    <span className="font-normal text-[11px] text-slate-400">
                      {formatCompactWindow(activeSlot.contextWindow)} 上下文 · {activeSlot.maxTokens}{' '}
                      输出 · {activeSlot.temperature == null ? '默认温度' : `温度 ${activeSlot.temperature}`}{' '}
                      · {activeSlot.timeoutMs == null ? '默认超时' : `${Math.round(activeSlot.timeoutMs / 1000)}s`}
                    </span>
                  </summary>
                  <div className="mt-3 grid gap-3 pt-2 border-t border-slate-100 dark:border-slate-700/80 sm:grid-cols-2 lg:grid-cols-4">
                    <label className="space-y-1 text-xs font-medium text-slate-600 dark:text-slate-300">
                      <span>上下文窗口</span>
                      <Input
                        type="number"
                        min={1024}
                        max={2000000}
                        step={1024}
                        value={activeSlot.contextWindow}
                        onChange={(e) =>
                          updateSlot(activeSlotMeta.id, {
                            contextWindow: Number(e.target.value) || 128000,
                          })
                        }
                      />
                    </label>

                    <label className="space-y-1 text-xs font-medium text-slate-600 dark:text-slate-300">
                      <span>最大输出 Token</span>
                      <Input
                        type="number"
                        min={128}
                        max={200000}
                        step={256}
                        value={activeSlot.maxTokens}
                        onChange={(e) =>
                          updateSlot(activeSlotMeta.id, {
                            maxTokens: Number(e.target.value) || 4096,
                          })
                        }
                      />
                    </label>

                    <label className="space-y-1 text-xs font-medium text-slate-600 dark:text-slate-300">
                      <span>温度 Temperature（可选）</span>
                      <Input
                        type="number"
                        min={0}
                        max={2}
                        step={0.1}
                        value={activeSlot.temperature ?? ''}
                        placeholder="留空走模型默认"
                        onChange={(e) =>
                          updateSlot(activeSlotMeta.id, {
                            temperature: e.target.value === '' ? null : Number(e.target.value),
                          })
                        }
                      />
                    </label>

                    <label className="space-y-1 text-xs font-medium text-slate-600 dark:text-slate-300">
                      <span>超时时间 ms（可选）</span>
                      <Input
                        type="number"
                        min={1000}
                        max={600000}
                        step={1000}
                        value={activeSlot.timeoutMs ?? ''}
                        placeholder="如 60000"
                        onChange={(e) =>
                          updateSlot(activeSlotMeta.id, {
                            timeoutMs: e.target.value === '' ? null : Number(e.target.value),
                          })
                        }
                      />
                    </label>
                  </div>
                </details>
              </div>
            )}

            {/* Connection test result */}
            {activeSlotTestRes && (
              <div
                className={`rounded-xl border px-3.5 py-2.5 text-xs ${
                  activeSlotTestRes.ok
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300'
                    : 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-500/35 dark:bg-rose-500/15 dark:text-rose-300'
                }`}
              >
                {activeSlotTestRes.ok ? (
                  <span>
                    ✓ 连接正常（{activeSlotTestRes.resolvedMode} · {activeSlotTestRes.latencyMs}ms ·{' '}
                    {activeSlotTestRes.modelId}）：{activeSlotTestRes.replyPreview}
                  </span>
                ) : (
                  <span>
                    ✕ 连接失败（{activeSlotTestRes.latencyMs}ms · {activeSlotTestRes.modelId}）：
                    {activeSlotTestRes.error}
                  </span>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ============================================================
          TAB 2: 模型渠道 (Master-Detail Vertical Tabs)
         ============================================================ */}
      {sectionTab === 'providers' && (
        <div className="flex flex-col gap-4 md:flex-row">
          {/* Left rail: Provider list + Add preset */}
          <div className="flex flex-col gap-2 md:w-64 md:shrink-0">
            <div className="flex gap-2 overflow-x-auto pb-1 md:flex-col md:overflow-visible md:pb-0">
              {providers.map((provider) => {
                const selected = activeProvider?.id === provider.id;
                const hasKey = (provider.hasApiKey && !provider.clearApiKey) || Boolean(provider.apiKeyDraft.trim());
                const protoShort =
                  API_PROTOCOLS.find((a) => a.value === provider.api)?.short ?? provider.api;

                return (
                  <button
                    key={provider.id}
                    type="button"
                    onClick={() => setActiveProviderId(provider.id)}
                    className={`flex min-w-[170px] md:min-w-0 items-center justify-between gap-2 rounded-2xl border px-3 py-2.5 text-left backdrop-blur-sm transition-all cursor-pointer ${
                      selected
                        ? 'border-amber-300/90 bg-white/95 shadow-sm ring-2 ring-amber-200/70 dark:border-amber-500/50 dark:bg-slate-900/90 dark:ring-amber-500/25'
                        : 'border-white/90 bg-white/65 shadow-2xs hover:bg-white/90 dark:border-slate-700/70 dark:bg-slate-900/60 dark:hover:bg-slate-800/80'
                    } ${!provider.enabled ? 'opacity-65' : ''}`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`h-2 w-2 shrink-0 rounded-full ${
                            !provider.enabled
                              ? 'bg-slate-300 dark:bg-slate-600'
                              : hasKey
                                ? 'bg-emerald-500'
                                : 'bg-amber-400'
                          }`}
                        />
                        <span className="truncate text-xs font-bold text-slate-900 dark:text-slate-100">
                          {provider.name || provider.id}
                        </span>
                      </div>
                      <div className="mt-0.5 truncate pl-3.5 text-[11px] text-slate-500 dark:text-slate-400">
                        {protoShort} · {!provider.enabled ? '已停用' : hasKey ? '密钥已配' : '未配密钥'}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Compact preset adder */}
            <div className="rounded-2xl border border-dashed border-amber-300/80 bg-white/65 p-2 backdrop-blur-xs dark:border-amber-500/35 dark:bg-slate-900/60">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-8 w-full justify-center text-xs text-slate-700 dark:text-slate-200"
                onClick={() => setShowPresetPicker((prev) => !prev)}
              >
                <Plus className="h-3.5 w-3.5" />
                {showPresetPicker ? '收起渠道模板' : '添加模型渠道'}
              </Button>
              {showPresetPicker && (
                <div className="mt-2 grid grid-cols-2 gap-1.5 pt-2 border-t border-slate-200/80 dark:border-slate-700/80">
                  {PROVIDER_PRESETS.map((preset) => (
                    <button
                      key={preset.key}
                      type="button"
                      onClick={() => addProviderPreset(preset.key)}
                      className="rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-left text-[11px] font-medium text-slate-700 transition-colors hover:border-amber-400 hover:text-amber-700 cursor-pointer dark:border-slate-700/80 dark:bg-slate-800/80 dark:text-slate-200 dark:hover:border-amber-500/60 dark:hover:text-amber-300"
                    >
                      + {preset.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Right detail panel for selected provider */}
          {activeProvider && (
            <div className="min-w-0 flex-1 rounded-3xl border border-white/90 bg-white/85 p-5 shadow-[0_8px_30px_rgb(15,23,42,0.045)] backdrop-blur-md space-y-5 dark:border-slate-700/70 dark:bg-slate-900/80">
              {/* Provider header */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4 dark:border-slate-800">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h4 className="text-base font-bold text-slate-900 dark:text-slate-100">
                      {activeProvider.name || activeProvider.id}
                    </h4>
                    <span className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-[11px] text-slate-500 dark:bg-slate-800 dark:text-slate-300">
                      {activeProvider.id}
                    </span>
                    {activeProvider.hasApiKey && !activeProvider.clearApiKey ? (
                      <Badge
                        variant="outline"
                        className="border-emerald-200 bg-emerald-50 text-[11px] text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300"
                      >
                        密钥已配置: {activeProvider.apiKeyMasked}
                      </Badge>
                    ) : (
                      <Badge
                        variant="outline"
                        className="border-amber-200 bg-amber-50 text-[11px] text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300"
                      >
                        未配置密钥（将走 Mock）
                      </Badge>
                    )}
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    留空 API Key 将保留后端已保存的密钥；API Key 仅后端存储并脱敏展示。
                  </p>
                </div>

                <div className="flex items-center gap-3">
                  <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700 cursor-pointer dark:text-slate-200">
                    <input
                      type="checkbox"
                      checked={activeProvider.enabled}
                      onChange={(e) =>
                        updateProvider(activeProviderIndex, { enabled: e.target.checked })
                      }
                      className="rounded border-slate-300 dark:border-slate-600"
                    />
                    启用该渠道
                  </label>
                  {providers.length > 1 && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-8 text-xs text-rose-600 hover:bg-rose-50 hover:text-rose-700 dark:text-rose-400 dark:hover:bg-rose-500/15 dark:hover:text-rose-300"
                      onClick={() => removeProvider(activeProviderIndex)}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      删除渠道
                    </Button>
                  )}
                </div>
              </div>

              {/* Block A: Connection & Credentials */}
              <div className="rounded-2xl border border-white/85 bg-amber-50/35 p-4 space-y-3 dark:border-slate-700/70 dark:bg-amber-500/10">
                <div className="flex items-center gap-1.5 text-xs font-bold text-slate-700 dark:text-slate-200">
                  <KeyRound className="h-3.5 w-3.5 text-amber-500" />
                  基础连接与密钥
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="space-y-1 text-xs font-medium text-slate-600 dark:text-slate-300">
                    <span>渠道名称</span>
                    <Input
                      value={activeProvider.name}
                      onChange={(e) =>
                        updateProvider(activeProviderIndex, { name: e.target.value })
                      }
                      placeholder="例如：火山方舟 / DeepSeek"
                      className="bg-white dark:bg-slate-800/90"
                    />
                  </label>

                  <label className="space-y-1 text-xs font-medium text-slate-600 dark:text-slate-300">
                    <div className="flex items-center justify-between">
                      <span>API Key（留空保持不变）</span>
                      {activeProvider.hasApiKey && (
                        <button
                          type="button"
                          className="text-[11px] text-rose-500 hover:underline cursor-pointer dark:text-rose-400"
                          onClick={() =>
                            updateProvider(activeProviderIndex, {
                              clearApiKey: !activeProvider.clearApiKey,
                              apiKeyDraft: '',
                            })
                          }
                        >
                          {activeProvider.clearApiKey ? '撤销清空' : '清空密钥'}
                        </button>
                      )}
                    </div>
                    <Input
                      type="password"
                      value={activeProvider.apiKeyDraft}
                      disabled={activeProvider.clearApiKey}
                      onChange={(e) =>
                        updateProvider(activeProviderIndex, { apiKeyDraft: e.target.value })
                      }
                      placeholder={
                        activeProvider.clearApiKey
                          ? '保存后将清空密钥'
                          : activeProvider.hasApiKey
                            ? `已保存 (${activeProvider.apiKeyMasked})，输入新密钥可覆盖`
                            : '输入 API Key'
                      }
                      className="bg-white dark:bg-slate-800/90"
                    />
                  </label>

                  <label className="space-y-1 text-xs font-medium text-slate-600 dark:text-slate-300 sm:col-span-2">
                    <span>Base URL</span>
                    <Input
                      value={activeProvider.baseUrl}
                      onChange={(e) =>
                        updateProvider(activeProviderIndex, { baseUrl: e.target.value })
                      }
                      placeholder="https://ark.cn-beijing.volces.com/api/v3"
                      className="bg-white font-mono text-xs dark:bg-slate-800/90"
                    />
                  </label>
                </div>
              </div>

              {/* Block B: Protocol & Thinking format */}
              <div className="rounded-2xl border border-white/90 bg-white/75 p-4 shadow-2xs space-y-3 dark:border-slate-700/70 dark:bg-slate-800/70">
                <div className="text-xs font-bold text-slate-700 dark:text-slate-200">协议与思考参数兼容</div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="space-y-1 text-xs font-medium text-slate-600 dark:text-slate-300">
                    <span>API 协议</span>
                    <select
                      value={activeProvider.api}
                      onChange={(e) =>
                        updateProvider(activeProviderIndex, {
                          api: e.target.value as ModelApiProtocol,
                        })
                      }
                      className="flex h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-xs text-slate-800 dark:border-slate-700/80 dark:bg-slate-800/90 dark:text-slate-100"
                    >
                      {API_PROTOCOLS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="space-y-1 text-xs font-medium text-slate-600 dark:text-slate-300">
                    <span>思考协议格式</span>
                    <select
                      value={activeProvider.thinkingFormat}
                      onChange={(e) =>
                        updateProvider(activeProviderIndex, {
                          thinkingFormat: e.target.value as ModelThinkingFormat,
                        })
                      }
                      className="flex h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-xs text-slate-800 dark:border-slate-700/80 dark:bg-slate-800/90 dark:text-slate-100"
                    >
                      {THINKING_FORMATS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              </div>

              {/* Block C: Custom headers */}
              <details className="rounded-2xl border border-white/90 bg-white/75 px-4 py-3 text-xs text-slate-600 shadow-2xs dark:border-slate-700/70 dark:bg-slate-800/70 dark:text-slate-300">
                <summary className="cursor-pointer select-none font-semibold text-slate-700 dark:text-slate-200">
                  自定义请求头（每行一项，保留星号沿用原值）
                </summary>
                <p className="mt-2">更换服务地址后需重新填写密钥和请求头。删除整行可移除对应请求头。</p>
                <textarea
                  rows={3}
                  value={activeProvider.headersText}
                  onChange={(e) =>
                    updateProvider(activeProviderIndex, { headersText: e.target.value })
                  }
                  placeholder={'HTTP-Referer: https://your-domain.example\nX-Title: Buddy'}
                  className="mt-2.5 w-full rounded-xl border border-slate-200 bg-white p-2.5 font-mono text-xs text-slate-700 dark:border-slate-700/80 dark:bg-slate-800/90 dark:text-slate-100 dark:placeholder:text-slate-500"
                />
              </details>
            </div>
          )}
        </div>
      )}

      {/* ============================================================
          TAB 3: 语音模型 (ASR / TTS)
         ============================================================ */}
      {sectionTab === 'voice' && (
        <div className="rounded-3xl border border-white/90 bg-white/85 p-5 shadow-[0_8px_30px_rgb(15,23,42,0.045)] backdrop-blur-md space-y-5 dark:border-slate-700/70 dark:bg-slate-900/80">
          {/* Header & master switch */}
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4 dark:border-slate-800">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <h4 className="text-base font-bold text-slate-900 dark:text-slate-100">
                  豆包实时语音（Seed-ASR 2.0 / Seed-TTS 3.0）
                </h4>
                <Badge
                  variant={settings.effectiveModes.ttsMode === 'volcengine' ? 'secondary' : 'outline'}
                >
                  ASR: {settings.effectiveModes.asrMode} / TTS: {settings.effectiveModes.ttsMode}
                </Badge>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                留空 API Key 或关闭总开关时，会自动降级为前端浏览器语音模式。
              </p>
              <div className="flex flex-wrap items-center gap-3 pt-1">
                <label className="flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer dark:text-slate-100">
                  <input
                    type="checkbox"
                    checked={voice.enabled}
                    onChange={(e) => updateVoice({ enabled: e.target.checked })}
                    className="rounded border-slate-300 dark:border-slate-600"
                  />
                  启用火山豆包实时语音（ASR + TTS）
                </label>
                {voice.hasApiKey && !voice.clearApiKey ? (
                  <Badge
                    variant="outline"
                    className="border-emerald-200 bg-emerald-50 text-[11px] text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300"
                  >
                    语音密钥已配置: {voice.apiKeyMasked}
                  </Badge>
                ) : (
                  <Badge
                    variant="outline"
                    className="border-amber-200 bg-amber-50 text-[11px] text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300"
                  >
                    未配置语音密钥（走浏览器语音）
                  </Badge>
                )}
              </div>
            </div>

            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={testingVoice}
              onClick={() => void handleTestVoice()}
            >
              {testingVoice ? (
                <RefreshCw className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Play className="h-3.5 w-3.5" />
              )}
              测试语音连接
            </Button>
          </div>

          {/* Group 1: Credentials */}
          <div className="rounded-2xl border border-white/85 bg-amber-50/35 p-4 space-y-3 dark:border-slate-700/70 dark:bg-amber-500/10">
            <div className="flex items-center gap-1.5 text-xs font-bold text-slate-700 dark:text-slate-200">
              <KeyRound className="h-3.5 w-3.5 text-amber-500" />
              鉴权凭证
            </div>
            <label className="block max-w-md space-y-1 text-xs font-medium text-slate-600 dark:text-slate-300">
              <div className="flex items-center justify-between">
                <span>语音 API Key（留空保持不变）</span>
                {voice.hasApiKey && (
                  <button
                    type="button"
                    className="text-[11px] text-rose-500 hover:underline cursor-pointer dark:text-rose-400"
                    onClick={() =>
                      updateVoice({
                        clearApiKey: !voice.clearApiKey,
                        apiKeyDraft: '',
                      })
                    }
                  >
                    {voice.clearApiKey ? '撤销清空' : '清空密钥'}
                  </button>
                )}
              </div>
              <Input
                type="password"
                value={voice.apiKeyDraft}
                disabled={voice.clearApiKey}
                onChange={(e) => updateVoice({ apiKeyDraft: e.target.value })}
                placeholder={
                  voice.clearApiKey
                    ? '保存后将清空密钥'
                    : voice.hasApiKey
                      ? `已保存 (${voice.apiKeyMasked})`
                      : '输入豆包语音 API Key'
                }
                className="bg-white dark:bg-slate-800/90"
              />
            </label>
          </div>

          {/* Group 2: Endpoints */}
          <div className="rounded-2xl border border-white/90 bg-white/75 p-4 shadow-2xs space-y-3 dark:border-slate-700/70 dark:bg-slate-800/70">
            <div className="flex items-center gap-1.5 text-xs font-bold text-slate-700 dark:text-slate-200">
              <Radio className="h-3.5 w-3.5 text-amber-500" />
              ASR / TTS 接入点
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-1 text-xs font-medium text-slate-600 dark:text-slate-300">
                <span>ASR WebSocket 端点</span>
                <Input
                  value={voice.asrEndpoint}
                  onChange={(e) => updateVoice({ asrEndpoint: e.target.value })}
                  className="font-mono text-xs"
                />
              </label>

              <label className="space-y-1 text-xs font-medium text-slate-600 dark:text-slate-300">
                <span>ASR Resource ID</span>
                <Input
                  value={voice.asrResourceId}
                  onChange={(e) => updateVoice({ asrResourceId: e.target.value })}
                  className="font-mono text-xs"
                />
              </label>

              <label className="space-y-1 text-xs font-medium text-slate-600 dark:text-slate-300">
                <span>TTS Base URL</span>
                <Input
                  value={voice.ttsBaseUrl}
                  onChange={(e) => updateVoice({ ttsBaseUrl: e.target.value })}
                  className="font-mono text-xs"
                />
              </label>

              <label className="space-y-1 text-xs font-medium text-slate-600 dark:text-slate-300">
                <span>TTS Model ID</span>
                <Input
                  value={voice.ttsModelId}
                  onChange={(e) => updateVoice({ ttsModelId: e.target.value })}
                  className="font-mono text-xs"
                />
              </label>
            </div>
          </div>

          {/* Group 3: Playback parameters */}
          <div className="rounded-2xl border border-white/90 bg-white/75 p-4 shadow-2xs space-y-4 dark:border-slate-700/70 dark:bg-slate-800/70">
            <div className="flex items-center gap-1.5 text-xs font-bold text-slate-700 dark:text-slate-200">
              <Volume2 className="h-3.5 w-3.5 text-amber-500" />
              默认播报参数
            </div>

            <div className="space-y-2">
              <div className="text-xs font-medium text-slate-600 dark:text-slate-300">
                语音传输格式（TTS 编码）
              </div>
              <div className="grid max-w-lg grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => updateVoice({ ttsAudioFormat: 'mp3' })}
                  className={`rounded-xl border px-3 py-2.5 text-left transition cursor-pointer ${
                    voice.ttsAudioFormat === 'mp3'
                      ? 'border-amber-400 bg-amber-50/90 text-amber-950 shadow-2xs dark:border-amber-500/60 dark:bg-amber-500/15 dark:text-amber-100'
                      : 'border-slate-200/80 bg-white/70 text-slate-600 hover:border-slate-300 dark:border-slate-700/70 dark:bg-slate-900/60 dark:text-slate-300 dark:hover:border-slate-600'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-xs font-semibold">
                    <span>MP3（推荐）</span>
                    {voice.ttsAudioFormat === 'mp3' && (
                      <Badge
                        variant="outline"
                        className="border-amber-300 bg-white/80 text-[10px] text-amber-700 dark:border-amber-500/40 dark:bg-amber-500/20 dark:text-amber-200"
                      >
                        当前
                      </Badge>
                    )}
                  </div>
                  <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                    体积小约 6 倍，弱网/跨区更流畅；不支持流式 MP3 的设备自动降级为 PCM
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() => updateVoice({ ttsAudioFormat: 'pcm' })}
                  className={`rounded-xl border px-3 py-2.5 text-left transition cursor-pointer ${
                    voice.ttsAudioFormat === 'pcm'
                      ? 'border-amber-400 bg-amber-50/90 text-amber-950 shadow-2xs dark:border-amber-500/60 dark:bg-amber-500/15 dark:text-amber-100'
                      : 'border-slate-200/80 bg-white/70 text-slate-600 hover:border-slate-300 dark:border-slate-700/70 dark:bg-slate-900/60 dark:text-slate-300 dark:hover:border-slate-600'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-xs font-semibold">
                    <span>PCM（低延迟兼容）</span>
                    {voice.ttsAudioFormat === 'pcm' && (
                      <Badge
                        variant="outline"
                        className="border-amber-300 bg-white/80 text-[10px] text-amber-700 dark:border-amber-500/40 dark:bg-amber-500/20 dark:text-amber-200"
                      >
                        当前
                      </Badge>
                    )}
                  </div>
                  <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                    24kHz 原始音频直出，无解码缓冲、兼容性最高，带宽占用略高
                  </p>
                </button>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                保存后对儿童端下一轮对话与后台音色试听立即生效，无需刷新孩子端页面。
              </p>
            </div>

            <div className="grid max-w-md grid-cols-2 gap-3">
              <label className="space-y-1 text-xs font-medium text-slate-600 dark:text-slate-300">
                <span>默认语速 (0.5 ~ 2.0)</span>
                <Input
                  type="number"
                  min={0.5}
                  max={2.0}
                  step={0.05}
                  value={voice.defaultSpeedRatio}
                  onChange={(e) =>
                    updateVoice({
                      defaultSpeedRatio: Number(e.target.value) || 1.0,
                    })
                  }
                />
              </label>
              <label className="space-y-1 text-xs font-medium text-slate-600 dark:text-slate-300">
                <span>默认音量 (0.1 ~ 2.0)</span>
                <Input
                  type="number"
                  min={0.1}
                  max={2.0}
                  step={0.05}
                  value={voice.defaultVolumeRatio}
                  onChange={(e) =>
                    updateVoice({
                      defaultVolumeRatio: Number(e.target.value) || 1.0,
                    })
                  }
                />
              </label>
            </div>
          </div>

          {/* Group 4: Custom Voices */}
          <div className="rounded-2xl border border-white/90 bg-white/75 p-4 shadow-2xs space-y-3 dark:border-slate-700/70 dark:bg-slate-800/70">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-0.5">
                <div className="flex items-center gap-1.5 text-xs font-bold text-slate-700 dark:text-slate-200">
                  <Sparkles className="h-3.5 w-3.5 text-amber-500" />
                  自定义音色库（豆包特色 / 复刻音色）
                  <Badge variant="outline" className="text-[10px] font-normal">
                    {voice.customVoices.length} 个
                  </Badge>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  录入在豆包语音后台生成的特色音色名称与 voice_id 并保存后，即可在「角色工坊」编辑角色时直接选用。
                </p>
              </div>
              <Button type="button" size="sm" variant="outline" onClick={addCustomVoice}>
                <Plus className="h-3.5 w-3.5" />
                添加自定义音色
              </Button>
            </div>

            {voice.customVoices.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/60 px-4 py-4 text-center text-xs text-slate-500 dark:border-slate-700/80 dark:bg-slate-800/60 dark:text-slate-400">
                暂未录入自定义音色，点击右上角「添加自定义音色」即可录入豆包后台生成的 voice_id。
              </div>
            ) : (
              <div className="space-y-2.5">
                {voice.customVoices.map((item, idx) => {
                  const isThisPreviewing = previewingVoiceIdx === idx;
                  const feedback =
                    voicePreviewFeedback && voicePreviewFeedback.idx === idx
                      ? voicePreviewFeedback
                      : null;
                  return (
                    <div
                      key={idx}
                      className="rounded-2xl border border-white/85 bg-amber-50/35 p-3 space-y-2 dark:border-slate-700/70 dark:bg-amber-500/10"
                    >
                      <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_minmax(0,1fr)_auto] sm:items-end">
                        <label className="space-y-1 text-[11px] font-medium text-slate-600 dark:text-slate-300">
                          <span>音色名称</span>
                          <Input
                            value={item.label}
                            onChange={(e) => updateCustomVoice(idx, { label: e.target.value })}
                            placeholder="例如：温柔故事姐姐"
                            className="h-9 bg-white text-xs dark:bg-slate-800/90"
                          />
                        </label>
                        <label className="space-y-1 text-[11px] font-medium text-slate-600 dark:text-slate-300">
                          <span>豆包 voice_id</span>
                          <Input
                            value={item.id}
                            onChange={(e) => updateCustomVoice(idx, { id: e.target.value })}
                            placeholder="例如：S_xxxxxx 或 ICL_xxxxxx"
                            className="h-9 bg-white font-mono text-xs dark:bg-slate-800/90"
                          />
                        </label>
                        <label className="space-y-1 text-[11px] font-medium text-slate-600 dark:text-slate-300">
                          <span>风格备注（可选）</span>
                          <Input
                            value={item.hint}
                            onChange={(e) => updateCustomVoice(idx, { hint: e.target.value })}
                            placeholder="例如：温暖舒缓、适合讲故事"
                            className="h-9 bg-white text-xs dark:bg-slate-800/90"
                          />
                        </label>
                        <div className="flex items-center gap-1.5">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={!item.id.trim()}
                            onClick={() => void handlePreviewCustomVoice(idx)}
                            title={
                              isThisPreviewing && voicePreviewState === 'loading'
                                ? '取消试听'
                                : isThisPreviewing && voicePreviewState === 'playing'
                                  ? '停止试听'
                                  : '试听该音色'
                            }
                            className="h-9 px-2.5 text-xs"
                          >
                            {isThisPreviewing && voicePreviewState === 'loading' ? (
                              <RefreshCw className="h-3.5 w-3.5 animate-spin text-amber-500" />
                            ) : isThisPreviewing && voicePreviewState === 'playing' ? (
                              <Square className="h-3 w-3 fill-amber-500 text-amber-500" />
                            ) : (
                              <Volume2 className="h-3.5 w-3.5 text-slate-600 dark:text-slate-300" />
                            )}
                            试听
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() => removeCustomVoice(idx)}
                            aria-label="删除自定义音色"
                            title="删除"
                            className="h-9 w-9 p-0 text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:text-slate-500 dark:hover:bg-rose-500/15 dark:hover:text-rose-400"
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>
                      </div>
                      {feedback && (
                        <p
                          className={`text-[11px] ${
                            feedback.type === 'err' ? 'text-rose-600 dark:text-rose-400' : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {feedback.text}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {voiceTestResult && (
            <div
              className={`space-y-1 rounded-xl border px-3.5 py-2.5 text-xs ${
                voiceTestResult.ok
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300'
                  : 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-500/35 dark:bg-rose-500/15 dark:text-rose-300'
              }`}
            >
              <div>
                ASR：{voiceTestResult.asrOk ? '✓' : '✕'} {voiceTestResult.asrMessage}
              </div>
              <div>
                TTS：{voiceTestResult.ttsOk ? '✓' : '✕'} {voiceTestResult.ttsMessage}（总耗时{' '}
                {voiceTestResult.latencyMs}ms）
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

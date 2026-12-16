import { useEffect, useState } from 'react';
import type {
  ModelApiProtocol,
  ModelConnectionTestResultDTO,
  ModelProviderInput,
  ModelSettingsPublicDTO,
  ModelSlotConfig,
  ModelSlotId,
  ModelThinkingFormat,
  ModelThinkingLevel,
  VoiceConnectionTestResultDTO,
} from '@buddy/shared';
import {
  CheckCircle2,
  Cpu,
  Mic,
  Play,
  Plus,
  RefreshCw,
  Save,
  Server,
  Trash2,
  XCircle,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { api } from '@/lib/api';

interface ModelConfigTabProps {
  pinToken: string;
  settings: ModelSettingsPublicDTO;
  onUpdated: (next: ModelSettingsPublicDTO) => void;
}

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
  defaultSpeedRatio: number;
  defaultVolumeRatio: number;
}

const API_PROTOCOLS: Array<{ value: ModelApiProtocol; label: string }> = [
  { value: 'openai-completions', label: 'OpenAI 兼容 (Chat Completions)' },
  { value: 'openai-responses', label: 'OpenAI Responses API' },
  { value: 'anthropic-messages', label: 'Anthropic Messages (Claude)' },
  { value: 'google-generative-ai', label: 'Google Gemini 原生' },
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
    label: '+ 火山方舟',
    name: '火山方舟',
    api: 'openai-completions',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    thinkingFormat: 'volcengine',
  },
  {
    key: 'deepseek',
    label: '+ DeepSeek',
    name: 'DeepSeek',
    api: 'openai-completions',
    baseUrl: 'https://api.deepseek.com/v1',
    thinkingFormat: 'deepseek',
  },
  {
    key: 'openai',
    label: '+ OpenAI',
    name: 'OpenAI',
    api: 'openai-responses',
    baseUrl: 'https://api.openai.com/v1',
    thinkingFormat: 'openai',
  },
  {
    key: 'anthropic',
    label: '+ Anthropic',
    name: 'Anthropic Claude',
    api: 'anthropic-messages',
    baseUrl: 'https://api.anthropic.com',
    thinkingFormat: 'auto',
  },
  {
    key: 'gemini',
    label: '+ Gemini',
    name: 'Google Gemini',
    api: 'google-generative-ai',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    thinkingFormat: 'auto',
  },
  {
    key: 'custom',
    label: '+ 自定义渠道',
    name: '自定义 OpenAI 兼容渠道',
    api: 'openai-completions',
    baseUrl: 'https://api.example.com/v1',
    thinkingFormat: 'auto',
  },
];

const SLOT_META: Array<{
  id: ModelSlotId;
  title: string;
  description: string;
  alwaysEnabled?: boolean;
}> = [
  {
    id: 'companion',
    title: '陪伴对话（全局默认）',
    description: '孩子与角色语音/文本日常陪伴对话；单角色可在「角色工坊」中单独覆写。上下文历史由 Agent 层按模型窗口自动管理。',
    alwaysEnabled: true,
  },
  {
    id: 'manager',
    title: '家长端管理者 AI',
    description: '家长控制台的幕后成长管家，负责分析成长摘要与调用悄悄话工具，上下文超预算时自动压缩摘要。',
  },
  {
    id: 'post_session',
    title: '会话后复盘与安全分析',
    description: '会话结束后异步提取专属记忆、情绪晴雨表与高敏安全告警（同时用于管理者 AI 自动摘要压缩）。',
  },
  {
    id: 'visual_canvas',
    title: '互动科普画布生成',
    description: '异步生成 7 岁儿童互动科普 HTML + SVG 示意图，适合代码/前端能力较强的模型。',
  },
  {
    id: 'character_generator',
    title: '角色生成器（预留槽位）',
    description: '用于角色工坊后续 AI 角色人设/创意生成的独立模型配置。',
  },
  {
    id: 'avatar_generator',
    title: 'AI 头像生成（7 态卡通 SVG）',
    description: '用于角色工坊按外貌说明生成和微调 7 态卡通矢量 SVG 头像，推荐配置擅长 SVG/前端绘图的模型；未启用时自动继承主对话模型。',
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
    defaultSpeedRatio: settings.voice.defaultSpeedRatio,
    defaultVolumeRatio: settings.voice.defaultVolumeRatio,
  };
}

export function ModelConfigTab({ pinToken, settings, onUpdated }: ModelConfigTabProps) {
  const [providers, setProviders] = useState<EditableProvider[]>(() => toEditableProviders(settings));
  const [slots, setSlots] = useState<Record<ModelSlotId, ModelSlotConfig>>(() => settings.slots);
  const [voice, setVoice] = useState<EditableVoice>(() => toEditableVoice(settings));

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

  useEffect(() => {
    setProviders(toEditableProviders(settings));
    setSlots(settings.slots);
    setVoice(toEditableVoice(settings));
  }, [settings]);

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
  };

  const updateProvider = (index: number, patch: Partial<EditableProvider>) => {
    setProviders((prev) => prev.map((p, i) => (i === index ? { ...p, ...patch } : p)));
  };

  const removeProvider = (index: number) => {
    if (providers.length <= 1) return;
    const removed = providers[index]!;
    const remaining = providers.filter((_, i) => i !== index);
    setProviders(remaining);
    const fallbackId = remaining[0]!.id;
    setSlots((prev) => {
      const next = { ...prev };
      (Object.keys(next) as ModelSlotId[]).forEach((slotId) => {
        if (next[slotId].providerId === removed.id) {
          next[slotId] = { ...next[slotId], providerId: fallbackId };
        }
      });
      return next;
    });
  };

  const updateSlot = (slotId: ModelSlotId, patch: Partial<ModelSlotConfig>) => {
    setSlots((prev) => ({
      ...prev,
      [slotId]: { ...prev[slotId], ...patch },
    }));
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
      });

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
          defaultSpeedRatio: Number.isFinite(voice.defaultSpeedRatio)
            ? voice.defaultSpeedRatio
            : 1.0,
          defaultVolumeRatio: Number.isFinite(voice.defaultVolumeRatio)
            ? voice.defaultVolumeRatio
            : 1.0,
        },
      });
      onUpdated(updated);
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
      const res = await api.testModelConnection(pinToken, {
        slotId,
        providerId: slot.enabled || slotId === 'companion' ? slot.providerId : slots.companion.providerId,
        modelId: slot.enabled || slotId === 'companion' ? slot.modelId : slots.companion.modelId,
        thinkingLevel: slot.enabled || slotId === 'companion' ? slot.thinkingLevel : slots.companion.thinkingLevel,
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

  return (
    <div className="space-y-6">
      {/* Top action bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4">
        <div>
          <h3 className="text-base font-bold text-slate-900">大模型与语音模型配置中心</h3>
          <p className="text-xs text-slate-500">
            先配置模型供应商渠道，再为 5 个业务场景分配模型、上下文窗口与思考等级；保存后即时热生效，API Key 仅后端存储并脱敏展示。
          </p>
        </div>
        <Button variant="warm" onClick={() => void handleSaveAll()} disabled={saving}>
          {saving ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
          {saving ? '保存中...' : '保存全部配置'}
        </Button>
      </div>

      {statusMessage && (
        <div
          className={`flex items-center gap-2 rounded-2xl border px-4 py-3 text-sm ${
            statusMessage.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-rose-200 bg-rose-50 text-rose-800'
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

      {/* Section 1: Providers */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle className="flex items-center gap-2 text-base">
                <Server className="h-4 w-4 text-amber-500" />
                一、大模型供应商 / 渠道（Providers）
              </CardTitle>
              <CardDescription>
                支持 OpenAI 兼容、Responses、Anthropic Claude、Google Gemini 原生协议；留空 API Key 将保留已保存密钥。
              </CardDescription>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {PROVIDER_PRESETS.map((preset) => (
                <Button
                  key={preset.key}
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-8 text-xs"
                  onClick={() => addProviderPreset(preset.key)}
                >
                  <Plus className="h-3 w-3" />
                  {preset.label.replace(/^\+\s*/, '')}
                </Button>
              ))}
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {providers.map((provider, idx) => (
            <div
              key={provider.id}
              className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50/70 p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Badge variant={provider.enabled ? 'secondary' : 'outline'}>
                    {provider.enabled ? '已启用' : '已停用'}
                  </Badge>
                  <span className="text-sm font-bold text-slate-800">{provider.name}</span>
                  <span className="font-mono text-xs text-slate-400">({provider.id})</span>
                  {provider.hasApiKey && !provider.clearApiKey ? (
                    <Badge variant="outline" className="text-[11px] text-emerald-700 border-emerald-200 bg-emerald-50">
                      密钥已配置: {provider.apiKeyMasked}
                    </Badge>
                  ) : (
                    <Badge variant="outline" className="text-[11px] text-amber-700 border-amber-200 bg-amber-50">
                      未配置密钥（将走 Mock）
                    </Badge>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <label className="flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={provider.enabled}
                      onChange={(e) => updateProvider(idx, { enabled: e.target.checked })}
                      className="rounded border-slate-300"
                    />
                    启用
                  </label>
                  {providers.length > 1 && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-7 text-xs text-rose-600 hover:text-rose-700"
                      onClick={() => removeProvider(idx)}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      删除
                    </Button>
                  )}
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <label className="space-y-1 text-xs font-medium text-slate-600">
                  <span>渠道名称</span>
                  <Input
                    value={provider.name}
                    onChange={(e) => updateProvider(idx, { name: e.target.value })}
                    placeholder="例如：火山方舟 / DeepSeek"
                  />
                </label>

                <label className="space-y-1 text-xs font-medium text-slate-600">
                  <span>API 协议</span>
                  <select
                    value={provider.api}
                    onChange={(e) =>
                      updateProvider(idx, { api: e.target.value as ModelApiProtocol })
                    }
                    className="flex h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-xs"
                  >
                    {API_PROTOCOLS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="space-y-1 text-xs font-medium text-slate-600">
                  <span>思考协议格式</span>
                  <select
                    value={provider.thinkingFormat}
                    onChange={(e) =>
                      updateProvider(idx, {
                        thinkingFormat: e.target.value as ModelThinkingFormat,
                      })
                    }
                    className="flex h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-xs"
                  >
                    {THINKING_FORMATS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="space-y-1 text-xs font-medium text-slate-600 sm:col-span-2">
                  <span>Base URL</span>
                  <Input
                    value={provider.baseUrl}
                    onChange={(e) => updateProvider(idx, { baseUrl: e.target.value })}
                    placeholder="https://ark.cn-beijing.volces.com/api/v3"
                  />
                </label>

                <label className="space-y-1 text-xs font-medium text-slate-600">
                  <div className="flex items-center justify-between">
                    <span>API Key（留空保持不变）</span>
                    {provider.hasApiKey && (
                      <button
                        type="button"
                        className="text-[11px] text-rose-500 hover:underline"
                        onClick={() =>
                          updateProvider(idx, {
                            clearApiKey: !provider.clearApiKey,
                            apiKeyDraft: '',
                          })
                        }
                      >
                        {provider.clearApiKey ? '撤销清空' : '清空密钥'}
                      </button>
                    )}
                  </div>
                  <Input
                    type="password"
                    value={provider.apiKeyDraft}
                    disabled={provider.clearApiKey}
                    onChange={(e) => updateProvider(idx, { apiKeyDraft: e.target.value })}
                    placeholder={
                      provider.clearApiKey
                        ? '保存后将清空密钥'
                        : provider.hasApiKey
                          ? `已保存 (${provider.apiKeyMasked})，输入新密钥可覆盖`
                          : '输入 API Key'
                    }
                  />
                </label>
              </div>

              <details className="text-xs text-slate-500">
                <summary className="cursor-pointer select-none font-medium hover:text-slate-700">
                  高级：自定义请求头（可选，每行 Key: Value）
                </summary>
                <textarea
                  rows={2}
                  value={provider.headersText}
                  onChange={(e) => updateProvider(idx, { headersText: e.target.value })}
                  placeholder={'HTTP-Referer: https://your-domain.example\nX-Title: Buddy'}
                  className="mt-2 w-full rounded-xl border border-slate-200 bg-white p-2.5 font-mono text-xs text-slate-700"
                />
              </details>
            </div>
          ))}
        </CardContent>
      </Card>

      {/* Section 2: 5 Model Slots */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Cpu className="h-4 w-4 text-amber-500" />
            二、业务场景模型分配（含上下文、思考等级与采样参数）
          </CardTitle>
          <CardDescription>
            未开启独立配置的场景会自动继承「陪伴对话（全局默认）」。修改参数后点击顶部「保存全部配置」即可生效；测试连接使用已保存的渠道密钥。
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {SLOT_META.map((meta) => {
            const slot = slots[meta.id];
            const isActive = meta.alwaysEnabled || slot.enabled;
            const effectiveMode = settings.effectiveModes.slots[meta.id];
            const testRes = slotTestResults[meta.id];

            return (
              <div
                key={meta.id}
                className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold text-slate-900">{meta.title}</span>
                      <Badge variant={effectiveMode === 'live' ? 'secondary' : 'outline'}>
                        {effectiveMode === 'live' ? 'Live' : 'Mock'}
                      </Badge>
                      {!meta.alwaysEnabled && !slot.enabled && (
                        <Badge variant="outline" className="text-[11px] text-slate-500">
                          继承陪伴对话默认
                        </Badge>
                      )}
                    </div>
                    <p className="text-xs text-slate-500">{meta.description}</p>
                  </div>

                  <div className="flex items-center gap-2">
                    {!meta.alwaysEnabled && (
                      <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={slot.enabled}
                          onChange={(e) => updateSlot(meta.id, { enabled: e.target.checked })}
                          className="rounded border-slate-300"
                        />
                        使用独立配置
                      </label>
                    )}
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-8 text-xs"
                      disabled={testingSlot === meta.id}
                      onClick={() => void handleTestSlot(meta.id)}
                    >
                      {testingSlot === meta.id ? (
                        <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Play className="h-3.5 w-3.5" />
                      )}
                      测试连接
                    </Button>
                  </div>
                </div>

                {isActive && (
                  <div className="grid gap-3 pt-1 sm:grid-cols-2 lg:grid-cols-4">
                    <label className="space-y-1 text-xs font-medium text-slate-600">
                      <span>模型供应商</span>
                      <select
                        value={slot.providerId}
                        onChange={(e) => updateSlot(meta.id, { providerId: e.target.value })}
                        className="flex h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-xs"
                      >
                        {providers.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} ({p.id})
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="space-y-1 text-xs font-medium text-slate-600">
                      <span>模型 ID (Model ID)</span>
                      <Input
                        value={slot.modelId}
                        onChange={(e) => updateSlot(meta.id, { modelId: e.target.value })}
                        placeholder="如 doubao-seed-1-6-250615 / deepseek-chat"
                      />
                    </label>

                    <label className="space-y-1 text-xs font-medium text-slate-600">
                      <span>思考等级 (Thinking Level)</span>
                      <select
                        value={slot.thinkingLevel}
                        onChange={(e) =>
                          updateSlot(meta.id, {
                            thinkingLevel: e.target.value as ModelThinkingLevel,
                          })
                        }
                        className="flex h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-xs"
                      >
                        {THINKING_LEVELS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="space-y-1 text-xs font-medium text-slate-600">
                      <span>上下文窗口 (Context Window)</span>
                      <Input
                        type="number"
                        min={1024}
                        max={2000000}
                        step={1024}
                        value={slot.contextWindow}
                        onChange={(e) =>
                          updateSlot(meta.id, { contextWindow: Number(e.target.value) || 128000 })
                        }
                      />
                    </label>

                    <label className="space-y-1 text-xs font-medium text-slate-600">
                      <span>最大输出 Token (Max Tokens)</span>
                      <Input
                        type="number"
                        min={128}
                        max={200000}
                        step={256}
                        value={slot.maxTokens}
                        onChange={(e) =>
                          updateSlot(meta.id, { maxTokens: Number(e.target.value) || 4096 })
                        }
                      />
                    </label>

                    <label className="space-y-1 text-xs font-medium text-slate-600">
                      <span>温度 Temperature（可选）</span>
                      <Input
                        type="number"
                        min={0}
                        max={2}
                        step={0.1}
                        value={slot.temperature ?? ''}
                        placeholder="留空走模型默认"
                        onChange={(e) =>
                          updateSlot(meta.id, {
                            temperature: e.target.value === '' ? null : Number(e.target.value),
                          })
                        }
                      />
                    </label>

                    <label className="space-y-1 text-xs font-medium text-slate-600">
                      <span>超时时间 ms（可选）</span>
                      <Input
                        type="number"
                        min={1000}
                        max={600000}
                        step={1000}
                        value={slot.timeoutMs ?? ''}
                        placeholder="如 30000"
                        onChange={(e) =>
                          updateSlot(meta.id, {
                            timeoutMs: e.target.value === '' ? null : Number(e.target.value),
                          })
                        }
                      />
                    </label>
                  </div>
                )}

                {testRes && (
                  <div
                    className={`rounded-xl px-3 py-2 text-xs ${
                      testRes.ok
                        ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                        : 'bg-rose-50 text-rose-800 border border-rose-200'
                    }`}
                  >
                    {testRes.ok ? (
                      <span>
                        ✓ 连接正常（{testRes.resolvedMode} · {testRes.latencyMs}ms ·{' '}
                        {testRes.modelId}）：{testRes.replyPreview}
                      </span>
                    ) : (
                      <span>
                        ✕ 连接失败（{testRes.latencyMs}ms · {testRes.modelId}）：{testRes.error}
                      </span>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </CardContent>
      </Card>

      {/* Section 3: Voice Models (ASR / TTS) */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="flex items-center gap-2 text-base">
                <Mic className="h-4 w-4 text-amber-500" />
                三、语音模型配置（豆包 Seed-ASR 2.0 / Seed-TTS 3.0）
              </CardTitle>
              <CardDescription>
                统一管理语音识别与语音合成配置，留空 API Key 或关闭开关将自动降级为前端浏览器语音模式。
              </CardDescription>
            </div>
            <div className="flex items-center gap-2">
              <Badge variant={settings.effectiveModes.ttsMode === 'volcengine' ? 'secondary' : 'outline'}>
                ASR: {settings.effectiveModes.asrMode} / TTS: {settings.effectiveModes.ttsMode}
              </Badge>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-8 text-xs"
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
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-center gap-3">
            <label className="flex items-center gap-2 text-sm font-medium text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={voice.enabled}
                onChange={(e) => setVoice((prev) => ({ ...prev, enabled: e.target.checked }))}
                className="rounded border-slate-300"
              />
              启用火山豆包实时语音（ASR + TTS）
            </label>
            {voice.hasApiKey && !voice.clearApiKey ? (
              <Badge variant="outline" className="text-[11px] text-emerald-700 border-emerald-200 bg-emerald-50">
                语音密钥已配置: {voice.apiKeyMasked}
              </Badge>
            ) : (
              <Badge variant="outline" className="text-[11px] text-amber-700 border-amber-200 bg-amber-50">
                未配置语音密钥（走浏览器语音）
              </Badge>
            )}
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <label className="space-y-1 text-xs font-medium text-slate-600">
              <div className="flex items-center justify-between">
                <span>语音 API Key（留空保持不变）</span>
                {voice.hasApiKey && (
                  <button
                    type="button"
                    className="text-[11px] text-rose-500 hover:underline"
                    onClick={() =>
                      setVoice((prev) => ({
                        ...prev,
                        clearApiKey: !prev.clearApiKey,
                        apiKeyDraft: '',
                      }))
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
                onChange={(e) => setVoice((prev) => ({ ...prev, apiKeyDraft: e.target.value }))}
                placeholder={
                  voice.clearApiKey
                    ? '保存后将清空密钥'
                    : voice.hasApiKey
                      ? `已保存 (${voice.apiKeyMasked})`
                      : '输入豆包语音 API Key'
                }
              />
            </label>

            <label className="space-y-1 text-xs font-medium text-slate-600">
              <span>ASR WebSocket 端点</span>
              <Input
                value={voice.asrEndpoint}
                onChange={(e) => setVoice((prev) => ({ ...prev, asrEndpoint: e.target.value }))}
              />
            </label>

            <label className="space-y-1 text-xs font-medium text-slate-600">
              <span>ASR Resource ID</span>
              <Input
                value={voice.asrResourceId}
                onChange={(e) => setVoice((prev) => ({ ...prev, asrResourceId: e.target.value }))}
              />
            </label>

            <label className="space-y-1 text-xs font-medium text-slate-600">
              <span>TTS Base URL</span>
              <Input
                value={voice.ttsBaseUrl}
                onChange={(e) => setVoice((prev) => ({ ...prev, ttsBaseUrl: e.target.value }))}
              />
            </label>

            <label className="space-y-1 text-xs font-medium text-slate-600">
              <span>TTS Model ID</span>
              <Input
                value={voice.ttsModelId}
                onChange={(e) => setVoice((prev) => ({ ...prev, ttsModelId: e.target.value }))}
              />
            </label>

            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-1 text-xs font-medium text-slate-600">
                <span>默认语速 (0.5~2.0)</span>
                <Input
                  type="number"
                  min={0.5}
                  max={2.0}
                  step={0.05}
                  value={voice.defaultSpeedRatio}
                  onChange={(e) =>
                    setVoice((prev) => ({
                      ...prev,
                      defaultSpeedRatio: Number(e.target.value) || 1.0,
                    }))
                  }
                />
              </label>
              <label className="space-y-1 text-xs font-medium text-slate-600">
                <span>默认音量 (0.1~2.0)</span>
                <Input
                  type="number"
                  min={0.1}
                  max={2.0}
                  step={0.05}
                  value={voice.defaultVolumeRatio}
                  onChange={(e) =>
                    setVoice((prev) => ({
                      ...prev,
                      defaultVolumeRatio: Number(e.target.value) || 1.0,
                    }))
                  }
                />
              </label>
            </div>
          </div>

          {voiceTestResult && (
            <div
              className={`rounded-xl px-3 py-2 text-xs space-y-1 ${
                voiceTestResult.ok
                  ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                  : 'bg-rose-50 text-rose-800 border border-rose-200'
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
        </CardContent>
      </Card>
    </div>
  );
}

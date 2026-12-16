import { useState } from 'react';
import type {
  CharacterExpression,
  CharacterModelOverrideConfig,
  ModelSettingsPublicDTO,
  ModelThinkingLevel,
  ParentCharacterDTO,
} from '@buddy/shared';
import { Cpu, Plus, RotateCcw, Sparkles, Upload, Wand2 } from 'lucide-react';
import { AvatarWorkbenchDialog } from '@/components/parent/AvatarWorkbenchDialog';
import { THINKING_LEVELS } from '@/components/parent/ModelConfigTab';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { api } from '@/lib/api';

interface CharacterWorkshopTabProps {
  pinToken: string;
  characters: ParentCharacterDTO[];
  modelSettings: ModelSettingsPublicDTO | null;
  onRefresh: () => Promise<void>;
}

const VOICE_PRESETS = [
  { id: 'multi_female_tuanzi_v3_uranus_bigtts', label: '可爱团子（女/童趣 3.0）' },
  { id: 'multi_female_cancan_v3_uranus_bigtts', label: '灿灿（温柔女声 3.0）' },
  { id: 'multi_male_shaonianzixin_v3_uranus_bigtts', label: '少年梓辛（机智少年 3.0）' },
  { id: 'multi_male_yangguangqingnian_v3_uranus_bigtts', label: '阳光青年（热血男声 3.0）' },
  { id: 'multi_male_ruyayichen_v3_uranus_bigtts', label: '儒雅逸辰（沉稳老师 3.0）' },
  { id: 'multi_male_dayi_v3_uranus_bigtts', label: '大壹（故事大叔 3.0）' },
];

const EXPRESSIONS: Array<{ key: CharacterExpression; label: string }> = [
  { key: 'idle', label: '待机' },
  { key: 'listening', label: '倾听' },
  { key: 'thinking', label: '思考' },
  { key: 'happy', label: '开心' },
  { key: 'surprised', label: '惊讶' },
  { key: 'comforting', label: '安慰' },
  { key: 'sleepy', label: '困倦' },
];

export function CharacterWorkshopTab({
  pinToken,
  characters,
  modelSettings,
  onRefresh,
}: CharacterWorkshopTabProps) {
  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<ParentCharacterDTO | null>(null);
  const [saving, setSaving] = useState(false);
  const [avatarBusyId, setAvatarBusyId] = useState<string | null>(null);
  const [workbenchChar, setWorkbenchChar] = useState<ParentCharacterDTO | null>(null);

  // Form states
  const [name, setName] = useState('');
  const [identity, setIdentity] = useState('');
  const [personality, setPersonality] = useState('');
  const [hobbies, setHobbies] = useState('');
  const [catchphrases, setCatchphrases] = useState('');
  const [speakingStyle, setSpeakingStyle] = useState('');
  const [voiceId, setVoiceId] = useState(VOICE_PRESETS[0]!.id);
  const [themeColor, setThemeColor] = useState('#3B9EFF');
  const [accentColor, setAccentColor] = useState('#FFD166');

  // Optional per-character model override states
  const [overrideEnabled, setOverrideEnabled] = useState(false);
  const [overrideProviderId, setOverrideProviderId] = useState('volcengine-ark');
  const [overrideModelId, setOverrideModelId] = useState('');
  const [overrideContextWindow, setOverrideContextWindow] = useState(128000);
  const [overrideMaxTokens, setOverrideMaxTokens] = useState(4096);
  const [overrideThinkingLevel, setOverrideThinkingLevel] = useState<ModelThinkingLevel>('off');
  const [overrideTemperature, setOverrideTemperature] = useState<string>('');
  const [overrideTimeoutMs, setOverrideTimeoutMs] = useState<string>('30000');

  const initOverrideFromDefaults = (override: CharacterModelOverrideConfig | null) => {
    const base = modelSettings?.slots.companion;
    const defaultProvider =
      override?.providerId ??
      base?.providerId ??
      modelSettings?.providers[0]?.id ??
      'volcengine-ark';
    setOverrideEnabled(Boolean(override?.enabled));
    setOverrideProviderId(defaultProvider);
    setOverrideModelId(override?.modelId ?? base?.modelId ?? '');
    setOverrideContextWindow(override?.contextWindow ?? base?.contextWindow ?? 128000);
    setOverrideMaxTokens(override?.maxTokens ?? base?.maxTokens ?? 4096);
    setOverrideThinkingLevel(override?.thinkingLevel ?? base?.thinkingLevel ?? 'off');
    setOverrideTemperature(
      override?.temperature != null
        ? String(override.temperature)
        : base?.temperature != null
          ? String(base.temperature)
          : '',
    );
    setOverrideTimeoutMs(
      override?.timeoutMs != null
        ? String(override.timeoutMs)
        : base?.timeoutMs != null
          ? String(base.timeoutMs)
          : '30000',
    );
  };

  const openCreate = () => {
    setEditing(null);
    setName('');
    setIdentity('');
    setPersonality('好奇、耐心、幽默');
    setHobbies('探索自然、讲小故事');
    setCatchphrases('真有趣！让我来想想看～');
    setSpeakingStyle('亲切自然、善用比喻和提问启发孩子思考');
    setVoiceId(VOICE_PRESETS[0]!.id);
    setThemeColor('#10B981');
    setAccentColor('#FDE047');
    initOverrideFromDefaults(null);
    setEditorOpen(true);
  };

  const openEdit = (ch: ParentCharacterDTO) => {
    setEditing(ch);
    setName(ch.name);
    setIdentity(ch.lore.identity);
    setPersonality(ch.lore.personality.join('、'));
    setHobbies(ch.lore.hobbies.join('、'));
    setCatchphrases(ch.lore.catchphrases.join(' / '));
    setSpeakingStyle(ch.lore.speakingStyle);
    setVoiceId(ch.voiceId);
    setThemeColor(ch.lore.themeColor);
    setAccentColor(ch.lore.accentColor);
    initOverrideFromDefaults(ch.modelOverride);
    setEditorOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !identity.trim()) return;
    setSaving(true);
    try {
      const lore = {
        identity: identity.trim(),
        personality: personality
          .split(/[、,，]/)
          .map((s) => s.trim())
          .filter(Boolean),
        hobbies: hobbies
          .split(/[、,，]/)
          .map((s) => s.trim())
          .filter(Boolean),
        quirks: editing?.lore.quirks ?? [],
        catchphrases: catchphrases
          .split(/[/、,，]/)
          .map((s) => s.trim())
          .filter(Boolean),
        speakingStyle: speakingStyle.trim() || '温柔有趣、口语化陪伴',
        favoriteTopics: editing?.lore.favoriteTopics ?? ['日常生活', '趣味科普'],
        themeColor,
        accentColor,
        greetingHint: editing?.lore.greetingHint ?? '',
        appearancePrompt: editing?.lore.appearancePrompt,
      };

      const modelOverride: CharacterModelOverrideConfig | null =
        overrideEnabled && overrideModelId.trim()
          ? {
              enabled: true,
              providerId: overrideProviderId,
              modelId: overrideModelId.trim(),
              contextWindow: Math.round(overrideContextWindow || 128000),
              maxTokens: Math.round(overrideMaxTokens || 4096),
              thinkingLevel: overrideThinkingLevel,
              temperature: overrideTemperature === '' ? null : Number(overrideTemperature),
              timeoutMs: overrideTimeoutMs === '' ? null : Math.round(Number(overrideTimeoutMs)),
            }
          : null;

      if (editing) {
        await api.updateCharacter(pinToken, editing.id, {
          name: name.trim(),
          voiceId,
          lore,
          modelOverride,
        });
      } else {
        await api.createCharacter(pinToken, {
          name: name.trim(),
          voiceId,
          lore,
          modelOverride,
        });
      }
      setEditorOpen(false);
      await onRefresh();
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (ch: ParentCharacterDTO) => {
    await api.updateCharacter(pinToken, ch.id, { isActive: !ch.isActive });
    await onRefresh();
  };

  const handleResetBuiltinAvatars = async (ch: ParentCharacterDTO) => {
    setAvatarBusyId(ch.id);
    try {
      await api.resetBuiltinCharacterAvatars(pinToken, ch.id);
      await onRefresh();
    } finally {
      setAvatarBusyId(null);
    }
  };

  const handleUploadExpression = (
    ch: ParentCharacterDTO,
    expression: CharacterExpression,
    file: File | undefined,
  ) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      if (typeof reader.result !== 'string') return;
      setAvatarBusyId(`${ch.id}:${expression}`);
      try {
        await api.uploadCharacterAvatar(pinToken, ch.id, expression, reader.result);
        await onRefresh();
      } finally {
        setAvatarBusyId(null);
      }
    };
    reader.readAsDataURL(file);
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-lg font-bold text-slate-900">角色工坊</h3>
          <p className="text-sm text-slate-500">
            自由新增或编辑伙伴人设、配置豆包 3.0 专属音色、用 AI 按外貌说明生成和微调 7 态卡通 SVG，或手动上传图片覆盖。新启用角色默认走统一初见机制。
          </p>
        </div>
        <Button onClick={openCreate}>
          <Plus className="h-4 w-4" />
          新建伙伴
        </Button>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {characters.map((ch) => (
          <Card key={ch.id} className={!ch.isActive ? 'opacity-60' : ''}>
            <CardHeader className="pb-3">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-3">
                  <span
                    className="flex h-11 w-11 items-center justify-center rounded-2xl text-lg font-extrabold text-white shadow-xs"
                    style={{ backgroundColor: ch.lore.themeColor }}
                  >
                    {ch.name.slice(0, 1)}
                  </span>
                  <div>
                    <CardTitle className="flex items-center gap-2 text-base">
                      {ch.name}
                      <Badge variant={ch.isActive ? 'secondary' : 'outline'}>
                        {ch.isActive ? '已启用' : '已停用'}
                      </Badge>
                      {ch.modelOverride?.enabled && (
                        <Badge variant="outline" className="text-[10px] font-normal text-amber-700 border-amber-200 bg-amber-50">
                          <Cpu className="mr-1 h-3 w-3" />
                          {ch.modelOverride.modelId}
                        </Badge>
                      )}
                    </CardTitle>
                    <CardDescription className="text-xs">
                      音色：{VOICE_PRESETS.find((v) => v.id === ch.voiceId)?.label ?? ch.voiceId}
                    </CardDescription>
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <Button size="sm" variant="outline" onClick={() => openEdit(ch)}>
                    编辑
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => void handleToggleActive(ch)}>
                    {ch.isActive ? '停用' : '启用'}
                  </Button>
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-3">
              <p className="text-xs leading-relaxed text-slate-600">{ch.lore.identity}</p>

              {/* 7-expression SVG / Upload strip */}
              <div className="rounded-2xl bg-slate-50 p-3">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-600">
                    7 态表情图集（点击单个表情可手动上传覆盖）
                  </span>
                  <div className="flex items-center gap-1.5">
                    {['doraemon', 'mike-fox', 'ultraman'].includes(ch.slug) &&
                      Object.values(ch.expressions).some((u) => u?.startsWith('/uploads/')) && (
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={avatarBusyId === ch.id}
                          onClick={() => void handleResetBuiltinAvatars(ch)}
                          className="h-7 px-2 text-xs text-slate-500"
                          title="恢复内置手绘形象"
                        >
                          <RotateCcw className="h-3 w-3" />
                          恢复内置
                        </Button>
                      )}
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={avatarBusyId === ch.id}
                      onClick={() => setWorkbenchChar(ch)}
                      className="h-7 text-xs"
                    >
                      <Wand2 className="h-3 w-3 text-amber-500" />
                      AI 生成 / 修改头像
                    </Button>
                  </div>
                </div>
                <div className="grid grid-cols-7 gap-1.5">
                  {EXPRESSIONS.map(({ key, label }) => {
                    const url = ch.expressions[key];
                    const isCustom = url?.startsWith('/uploads/');
                    return (
                      <label
                        key={key}
                        className="group relative flex flex-col items-center gap-1 rounded-xl border border-slate-200 bg-white p-1.5 text-center cursor-pointer hover:border-amber-400"
                        title={`上传自定义「${label}」表情图片`}
                      >
                        {isCustom ? (
                          <img
                            src={url}
                            alt={label}
                            className="h-10 w-10 rounded-full object-cover"
                          />
                        ) : (
                          <div
                            className="flex h-10 w-10 items-center justify-center rounded-full text-[10px] font-bold text-white"
                            style={{ backgroundColor: ch.lore.themeColor }}
                          >
                            内置
                          </div>
                        )}
                        <span className="text-[10px] text-slate-500">{label}</span>
                        <span className="absolute inset-0 hidden items-center justify-center rounded-xl bg-slate-900/50 text-white group-hover:flex">
                          <Upload className="h-3.5 w-3.5" />
                        </span>
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp,image/svg+xml"
                          className="hidden"
                          onChange={(e) =>
                            handleUploadExpression(ch, key, e.target.files?.[0])
                          }
                        />
                      </label>
                    );
                  })}
                </div>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* AI Avatar Workbench Dialog */}
      <AvatarWorkbenchDialog
        open={Boolean(workbenchChar)}
        onOpenChange={(open) => {
          if (!open) setWorkbenchChar(null);
        }}
        pinToken={pinToken}
        character={workbenchChar}
        onApplied={onRefresh}
      />

      {/* Create / Edit Character Dialog */}
      <Dialog open={editorOpen} onOpenChange={setEditorOpen}>
        <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Sparkles className="h-5 w-5 text-amber-500" />
              {editing ? `编辑伙伴：${editing.name}` : '新建自定义成长伙伴'}
            </DialogTitle>
            <DialogDescription>
              保存后会自动按主题色生成一套 7 态矢量 SVG 表情图集，也可随时上传自定义图片。
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSave} className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600">角色名称</label>
                <Input
                  required
                  placeholder="例如：恐龙博士"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600">
                  豆包 3.0 专属音色
                </label>
                <select
                  value={voiceId}
                  onChange={(e) => setVoiceId(e.target.value)}
                  className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm"
                >
                  {VOICE_PRESETS.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600">身份与背景故事</label>
              <Input
                required
                placeholder="例如：热爱古生物学的恐龙博物馆馆长，最喜欢带孩子穿越到侏罗纪"
                value={identity}
                onChange={(e) => setIdentity(e.target.value)}
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600">
                  性格特质（顿号分隔）
                </label>
                <Input value={personality} onChange={(e) => setPersonality(e.target.value)} />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600">
                  爱好特点（顿号分隔）
                </label>
                <Input value={hobbies} onChange={(e) => setHobbies(e.target.value)} />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600">
                常用口头禅（斜杠分隔）
              </label>
              <Input value={catchphrases} onChange={(e) => setCatchphrases(e.target.value)} />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600">说话与引导风格</label>
              <Input value={speakingStyle} onChange={(e) => setSpeakingStyle(e.target.value)} />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600">主题色</label>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    value={themeColor}
                    onChange={(e) => setThemeColor(e.target.value)}
                    className="h-9 w-12 cursor-pointer rounded-lg border border-slate-200"
                  />
                  <Input value={themeColor} onChange={(e) => setThemeColor(e.target.value)} />
                </div>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600">点缀色</label>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    value={accentColor}
                    onChange={(e) => setAccentColor(e.target.value)}
                    className="h-9 w-12 cursor-pointer rounded-lg border border-slate-200"
                  />
                  <Input value={accentColor} onChange={(e) => setAccentColor(e.target.value)} />
                </div>
              </div>
            </div>

            {/* Collapsible per-character model override */}
            <details
              open={overrideEnabled}
              className="rounded-2xl border border-slate-200 bg-slate-50/70 p-3 text-xs"
            >
              <summary className="flex cursor-pointer select-none items-center justify-between font-semibold text-slate-700">
                <span className="flex items-center gap-1.5">
                  <Cpu className="h-3.5 w-3.5 text-amber-500" />
                  高级：自定义对话模型（默认继承全局陪伴对话）
                </span>
                <span className="text-[11px] font-normal text-slate-500">
                  {overrideEnabled ? '已启用覆盖' : '继承全局'}
                </span>
              </summary>
              <div className="mt-3 space-y-3">
                <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={overrideEnabled}
                    onChange={(e) => setOverrideEnabled(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  为该角色单独指定大模型与上下文/思考等级
                </label>

                {overrideEnabled && (
                  <div className="grid grid-cols-2 gap-2.5">
                    <label className="space-y-1">
                      <span className="text-slate-600">模型供应商</span>
                      <select
                        value={overrideProviderId}
                        onChange={(e) => setOverrideProviderId(e.target.value)}
                        className="h-9 w-full rounded-xl border border-slate-200 bg-white px-2.5 text-xs"
                      >
                        {(modelSettings?.providers ?? []).map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} ({p.id})
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="space-y-1">
                      <span className="text-slate-600">模型 ID</span>
                      <Input
                        value={overrideModelId}
                        onChange={(e) => setOverrideModelId(e.target.value)}
                        placeholder="如 doubao-seed-1-6-250615"
                        className="h-9 text-xs"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-slate-600">思考等级</span>
                      <select
                        value={overrideThinkingLevel}
                        onChange={(e) =>
                          setOverrideThinkingLevel(e.target.value as ModelThinkingLevel)
                        }
                        className="h-9 w-full rounded-xl border border-slate-200 bg-white px-2.5 text-xs"
                      >
                        {THINKING_LEVELS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="space-y-1">
                      <span className="text-slate-600">上下文窗口</span>
                      <Input
                        type="number"
                        min={1024}
                        max={2000000}
                        step={1024}
                        value={overrideContextWindow}
                        onChange={(e) => setOverrideContextWindow(Number(e.target.value) || 128000)}
                        className="h-9 text-xs"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-slate-600">最大输出 Token</span>
                      <Input
                        type="number"
                        min={128}
                        max={200000}
                        step={256}
                        value={overrideMaxTokens}
                        onChange={(e) => setOverrideMaxTokens(Number(e.target.value) || 4096)}
                        className="h-9 text-xs"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-slate-600">温度（可选）</span>
                      <Input
                        type="number"
                        min={0}
                        max={2}
                        step={0.1}
                        value={overrideTemperature}
                        placeholder="留空走默认"
                        onChange={(e) => setOverrideTemperature(e.target.value)}
                        className="h-9 text-xs"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-slate-600">超时 ms（可选）</span>
                      <Input
                        type="number"
                        min={1000}
                        max={600000}
                        step={1000}
                        value={overrideTimeoutMs}
                        placeholder="如 30000"
                        onChange={(e) => setOverrideTimeoutMs(e.target.value)}
                        className="h-9 text-xs"
                      />
                    </label>
                  </div>
                )}
              </div>
            </details>

            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setEditorOpen(false)}>
                取消
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? '保存中...' : '保存角色'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

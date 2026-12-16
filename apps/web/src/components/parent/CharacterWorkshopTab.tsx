import { useEffect, useState } from 'react';
import {
  CHARACTER_VOICE_PRESETS,
  type CharacterDraftDTO,
  type CharacterExpression,
  type CharacterModelOverrideConfig,
  type ModelSettingsPublicDTO,
  type ModelThinkingLevel,
  type ParentCharacterDTO,
  type RelationshipStage,
} from '@buddy/shared';
import {
  AlertCircle,
  Check,
  Cpu,
  Eraser,
  MoreHorizontal,
  Plus,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Trash2,
  Upload,
  Wand2,
} from 'lucide-react';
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
  onDeleted?: () => Promise<void>;
  onMemoryReset?: () => Promise<void>;
}

const RELATIONSHIP_STAGE_META: Record<
  RelationshipStage,
  { label: string; className: string }
> = {
  first_meet: {
    label: '初见',
    className: 'border-slate-200 bg-slate-50 text-slate-600',
  },
  familiar: {
    label: '熟悉',
    className: 'border-sky-200 bg-sky-50 text-sky-700',
  },
  best_friend: {
    label: '挚友',
    className: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  },
};

const EXPRESSIONS: Array<{ key: CharacterExpression; label: string }> = [
  { key: 'idle', label: '待机' },
  { key: 'listening', label: '倾听' },
  { key: 'thinking', label: '思考' },
  { key: 'happy', label: '开心' },
  { key: 'surprised', label: '惊讶' },
  { key: 'comforting', label: '安慰' },
  { key: 'sleepy', label: '困倦' },
];

const AI_IDEA_PRESETS = [
  '沉稳冷峻的星际航行领航员，精通天文与航天工程，讲话干练有逻辑',
  '洒脱博学的古代江湖剑客兼历史说书人，国风气质，善用典故启发思考',
  '毒舌但靠谱的硬核机械工程师，热爱拆解汽车飞机原理，美漫硬朗风格',
  '擅长讲睡前安抚故事的温柔图书管理员，声音治愈耐心，绘本插画风',
];

const AI_REFINE_PRESETS = [
  '语气更成熟酷炫一点，去掉稚气感',
  '多补充一些逻辑追问和专业比喻风格',
  '换成沉稳老师或故事大叔音色',
  '把外貌说明改成科幻机甲或硬朗动漫画风',
];

function splitList(raw: string, pattern = /[、,，]/): string[] {
  return raw
    .split(pattern)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function CharacterWorkshopTab({
  pinToken,
  characters,
  modelSettings,
  onRefresh,
  onDeleted,
  onMemoryReset,
}: CharacterWorkshopTabProps) {
  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<ParentCharacterDTO | null>(null);
  const [savingMode, setSavingMode] = useState<'save' | 'save-avatar' | null>(null);
  const [avatarBusyId, setAvatarBusyId] = useState<string | null>(null);
  const [workbenchChar, setWorkbenchChar] = useState<ParentCharacterDTO | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ParentCharacterDTO | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [resetTarget, setResetTarget] = useState<ParentCharacterDTO | null>(null);
  const [resetting, setResetting] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);
  const [resetNotice, setResetNotice] = useState<string | null>(null);
  const [openMenuCharId, setOpenMenuCharId] = useState<string | null>(null);

  useEffect(() => {
    if (!openMenuCharId) return;
    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target?.closest('[data-char-action-menu]')) {
        setOpenMenuCharId(null);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenuCharId(null);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [openMenuCharId]);

  // AI character assistant states
  const [aiInput, setAiInput] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiNotice, setAiNotice] = useState<string | null>(null);
  const [hasDraftContent, setHasDraftContent] = useState(false);

  // Form states
  const [name, setName] = useState('');
  const [identity, setIdentity] = useState('');
  const [personality, setPersonality] = useState('');
  const [hobbies, setHobbies] = useState('');
  const [quirks, setQuirks] = useState('');
  const [catchphrases, setCatchphrases] = useState('');
  const [speakingStyle, setSpeakingStyle] = useState('');
  const [favoriteTopics, setFavoriteTopics] = useState('');
  const [greetingHint, setGreetingHint] = useState('');
  const [appearancePrompt, setAppearancePrompt] = useState('');
  const [voiceId, setVoiceId] = useState(CHARACTER_VOICE_PRESETS[0]!.id);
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

  const resetAiAssistant = (isEditMode: boolean) => {
    setAiInput('');
    setAiBusy(false);
    setAiError(null);
    setAiNotice(null);
    setHasDraftContent(isEditMode);
  };

  const openCreate = () => {
    setEditing(null);
    setName('');
    setIdentity('');
    setPersonality('好奇、沉稳、幽默');
    setHobbies('探索自然、研究机械与故事');
    setQuirks('');
    setCatchphrases('有意思，我们一步步拆开看');
    setSpeakingStyle('平等自然、口语化表达，善于用清晰类比与提问启发思考');
    setFavoriteTopics('日常生活、趣味科普');
    setGreetingHint('');
    setAppearancePrompt('');
    setVoiceId(CHARACTER_VOICE_PRESETS[0]!.id);
    setThemeColor('#10B981');
    setAccentColor('#FDE047');
    initOverrideFromDefaults(null);
    resetAiAssistant(false);
    setEditorOpen(true);
  };

  const openEdit = (ch: ParentCharacterDTO) => {
    setEditing(ch);
    setName(ch.name);
    setIdentity(ch.lore.identity);
    setPersonality(ch.lore.personality.join('、'));
    setHobbies(ch.lore.hobbies.join('、'));
    setQuirks(ch.lore.quirks.join('、'));
    setCatchphrases(ch.lore.catchphrases.join(' / '));
    setSpeakingStyle(ch.lore.speakingStyle);
    setFavoriteTopics(ch.lore.favoriteTopics.join('、'));
    setGreetingHint(ch.lore.greetingHint ?? '');
    setAppearancePrompt(ch.lore.appearancePrompt ?? '');
    setVoiceId(ch.voiceId);
    setThemeColor(ch.lore.themeColor);
    setAccentColor(ch.lore.accentColor);
    initOverrideFromDefaults(ch.modelOverride);
    resetAiAssistant(true);
    setEditorOpen(true);
  };

  const buildCurrentDraft = (): CharacterDraftDTO => ({
    name: name.trim(),
    voiceId,
    lore: {
      identity: identity.trim(),
      personality: splitList(personality),
      hobbies: splitList(hobbies),
      quirks: splitList(quirks),
      catchphrases: splitList(catchphrases, /[/、,，]/),
      speakingStyle: speakingStyle.trim() || '平等自然、口语化表达',
      favoriteTopics: splitList(favoriteTopics),
      themeColor,
      accentColor,
      greetingHint: greetingHint.trim(),
      appearancePrompt: appearancePrompt.trim() || undefined,
    },
  });

  const applyDraftToForm = (draft: CharacterDraftDTO) => {
    setName(draft.name);
    setVoiceId(draft.voiceId);
    setIdentity(draft.lore.identity);
    setPersonality(draft.lore.personality.join('、'));
    setHobbies(draft.lore.hobbies.join('、'));
    setQuirks(draft.lore.quirks.join('、'));
    setCatchphrases(draft.lore.catchphrases.join(' / '));
    setSpeakingStyle(draft.lore.speakingStyle);
    setFavoriteTopics(draft.lore.favoriteTopics.join('、'));
    setGreetingHint(draft.lore.greetingHint ?? '');
    setAppearancePrompt(draft.lore.appearancePrompt ?? '');
    setThemeColor(draft.lore.themeColor);
    setAccentColor(draft.lore.accentColor);
  };

  const isRefineMode = Boolean(editing) || hasDraftContent || Boolean(name.trim() && identity.trim());

  const handleAiGenerateOrRefine = async (overrideText?: string) => {
    const text = (overrideText ?? aiInput).trim();
    if (!text || aiBusy || savingMode !== null) return;

    setAiError(null);
    setAiNotice(null);
    setAiBusy(true);
    try {
      const payload = isRefineMode
        ? {
            currentDraft: buildCurrentDraft(),
            revisionInstruction: text,
          }
        : {
            prompt: text,
          };

      const { result } = await api.generateCharacterDraft(pinToken, payload);
      applyDraftToForm(result.draft);
      setHasDraftContent(true);
      setAiInput('');
      const summaryPart = result.summary || (isRefineMode ? '已按意见微调表单内容' : '已生成整套角色人设');
      const modelPart = result.modelLabel ? `（${result.modelLabel}）` : '';
      setAiNotice(`${summaryPart}${modelPart}，可直接手动调整或继续提修改意见。`);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'AI 生成角色失败，请重试');
    } finally {
      setAiBusy(false);
    }
  };

  const persistCharacter = async (openAvatarAfter: boolean) => {
    if (!name.trim() || !identity.trim()) return;
    setSavingMode(openAvatarAfter ? 'save-avatar' : 'save');
    try {
      const favoriteTopicsList = splitList(favoriteTopics);
      const lore = {
        identity: identity.trim(),
        personality: splitList(personality),
        hobbies: splitList(hobbies),
        quirks: splitList(quirks),
        catchphrases: splitList(catchphrases, /[/、,，]/),
        speakingStyle: speakingStyle.trim() || '平等自然、口语化表达',
        favoriteTopics: favoriteTopicsList.length > 0 ? favoriteTopicsList : ['日常生活', '趣味科普'],
        themeColor,
        accentColor,
        greetingHint: greetingHint.trim(),
        appearancePrompt: appearancePrompt.trim() || undefined,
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

      let savedCharacter: ParentCharacterDTO;
      if (editing) {
        const res = await api.updateCharacter(pinToken, editing.id, {
          name: name.trim(),
          voiceId,
          lore,
          modelOverride,
        });
        savedCharacter = res.character;
      } else {
        const res = await api.createCharacter(pinToken, {
          name: name.trim(),
          voiceId,
          lore,
          modelOverride,
        });
        savedCharacter = res.character;
      }

      setEditorOpen(false);
      await onRefresh();
      if (openAvatarAfter) {
        setWorkbenchChar(savedCharacter);
      }
    } finally {
      setSavingMode(null);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    await persistCharacter(false);
  };

  const handleToggleActive = async (ch: ParentCharacterDTO) => {
    await api.updateCharacter(pinToken, ch.id, { isActive: !ch.isActive });
    await onRefresh();
  };

  const openDeleteConfirm = (ch: ParentCharacterDTO) => {
    setDeleteError(null);
    setDeleteTarget(ch);
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await api.deleteCharacter(pinToken, deleteTarget.id);
      if (workbenchChar?.id === deleteTarget.id) {
        setWorkbenchChar(null);
      }
      setDeleteTarget(null);
      if (onDeleted) {
        await onDeleted();
      } else {
        await onRefresh();
      }
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : '删除角色失败，请重试');
    } finally {
      setDeleting(false);
    }
  };

  const openResetConfirm = (ch: ParentCharacterDTO) => {
    setResetError(null);
    setResetTarget(ch);
  };

  const handleConfirmResetMemory = async () => {
    if (!resetTarget || resetting) return;
    setResetting(true);
    setResetError(null);
    try {
      const targetName = resetTarget.name;
      const result = await api.resetCharacterMemory(pinToken, resetTarget.id);
      setResetTarget(null);
      if (onMemoryReset) {
        await onMemoryReset();
      } else {
        await onRefresh();
      }
      const details: string[] = [];
      if (result.deletedSessions > 0) details.push(`${result.deletedSessions} 次会话`);
      if (result.deletedCards > 0) details.push(`${result.deletedCards} 张探索卡片`);
      if (result.clearedWhisperProgress > 0) {
        details.push(`${result.clearedWhisperProgress} 条悄悄话进度`);
      }
      const detailSuffix = details.length > 0 ? `（已清理 ${details.join('、')}）` : '';
      setResetNotice(`已重置「${targetName}」的聊天记忆，角色已回到初见模式${detailSuffix}。`);
    } catch (err) {
      setResetError(err instanceof Error ? err.message : '重置记忆失败，请重试');
    } finally {
      setResetting(false);
    }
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

  const isEditorBusy = aiBusy || savingMode !== null;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-lg font-bold text-slate-900">角色工坊</h3>
          <p className="text-sm text-slate-500">
            自由新增或编辑伙伴，支持用 AI 一句话生成和微调完整人设与外貌说明、配置豆包 3.0 专属音色、AI 生成多风格 7 态矢量 SVG 或手动上传覆盖。新启用角色默认走统一初见机制。
          </p>
        </div>
        <Button onClick={openCreate}>
          <Plus className="h-4 w-4" />
          新建伙伴
        </Button>
      </div>

      {resetNotice && (
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          <div className="flex items-center gap-2">
            <Check className="h-4 w-4 shrink-0 text-emerald-600" />
            <span>{resetNotice}</span>
          </div>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setResetNotice(null)}
            className="h-7 px-2 text-xs text-emerald-700 hover:bg-emerald-100"
          >
            知道了
          </Button>
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {characters.map((ch) => (
          <Card key={ch.id} className={!ch.isActive ? 'opacity-60' : ''}>
            <CardHeader className="pb-3">
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <span
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl text-lg font-extrabold text-white shadow-xs"
                    style={{ backgroundColor: ch.lore.themeColor }}
                  >
                    {ch.name.slice(0, 1)}
                  </span>
                  <div className="min-w-0 flex-1">
                    <CardTitle className="flex flex-wrap items-center gap-1.5 text-base">
                      <span className="truncate">{ch.name}</span>
                      <Badge variant={ch.isActive ? 'secondary' : 'outline'} className="shrink-0">
                        {ch.isActive ? '已启用' : '已停用'}
                      </Badge>
                      {(() => {
                        const stage = RELATIONSHIP_STAGE_META[ch.relationshipStage] ?? RELATIONSHIP_STAGE_META.first_meet;
                        return (
                          <Badge
                            variant="outline"
                            className={`shrink-0 text-[11px] font-medium ${stage.className}`}
                          >
                            {stage.label}
                            {ch.sessionCount > 0 ? ` · ${ch.sessionCount}次对话` : ''}
                          </Badge>
                        );
                      })()}
                      {ch.modelOverride?.enabled && (
                        <Badge
                          variant="outline"
                          className="shrink-0 text-[10px] font-normal text-amber-700 border-amber-200 bg-amber-50"
                        >
                          <Cpu className="mr-1 h-3 w-3" />
                          {ch.modelOverride.modelId}
                        </Badge>
                      )}
                    </CardTitle>
                    <CardDescription className="mt-0.5 truncate text-xs">
                      音色：
                      {CHARACTER_VOICE_PRESETS.find((v) => v.id === ch.voiceId)?.label ?? ch.voiceId}
                    </CardDescription>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <Button size="sm" variant="outline" onClick={() => openEdit(ch)}>
                    编辑
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => void handleToggleActive(ch)}>
                    {ch.isActive ? '停用' : '启用'}
                  </Button>
                  <div className="relative" data-char-action-menu>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-8 w-8 p-0 text-slate-500 hover:bg-slate-100 hover:text-slate-700"
                      aria-label={`更多操作：${ch.name}`}
                      aria-expanded={openMenuCharId === ch.id}
                      aria-haspopup="menu"
                      onClick={() =>
                        setOpenMenuCharId((prev) => (prev === ch.id ? null : ch.id))
                      }
                      title="更多操作"
                    >
                      <MoreHorizontal className="h-4 w-4" />
                    </Button>
                    {openMenuCharId === ch.id && (
                      <div
                        role="menu"
                        className="absolute right-0 top-full z-20 mt-1 w-36 rounded-xl border border-slate-200 bg-white p-1 shadow-lg"
                      >
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setOpenMenuCharId(null);
                            openResetConfirm(ch);
                          }}
                          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-amber-700 hover:bg-amber-50"
                        >
                          <Eraser className="h-3.5 w-3.5 shrink-0" />
                          <span>重置记忆</span>
                        </button>
                        <div className="my-1 h-px bg-slate-100" />
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setOpenMenuCharId(null);
                            openDeleteConfirm(ch);
                          }}
                          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-rose-600 hover:bg-rose-50"
                        >
                          <Trash2 className="h-3.5 w-3.5 shrink-0" />
                          <span>删除角色</span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-3">
              <p className="text-xs leading-relaxed text-slate-600">{ch.lore.identity}</p>

              {/* 7-expression SVG / Upload strip */}
              <div className="rounded-2xl bg-slate-50 p-3">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-600">
                    7 态表情图集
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
                    const hasImage =
                      url?.startsWith('/uploads/') || url?.startsWith('/avatars/');
                    return (
                      <label
                        key={key}
                        className="group relative flex flex-col items-center gap-1 rounded-xl border border-slate-200 bg-white p-1.5 text-center cursor-pointer hover:border-amber-400"
                        title={`上传自定义「${label}」表情图片`}
                      >
                        {hasImage ? (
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

      {/* Reset Character Memory Confirmation Dialog */}
      <Dialog
        open={Boolean(resetTarget)}
        onOpenChange={(open) => {
          if (!open && !resetting) {
            setResetTarget(null);
            setResetError(null);
          }
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-amber-700">
              <Eraser className="h-5 w-5" />
              重置「{resetTarget?.name}」的聊天记忆？
            </DialogTitle>
            <DialogDescription>
              此操作无法撤销，重置后该角色将立即回到「初见模式」，以下数据将被清空：
            </DialogDescription>
          </DialogHeader>

          <ul className="list-disc space-y-1.5 rounded-2xl border border-amber-200 bg-amber-50/70 px-6 py-3 text-xs text-slate-700">
            <li>孩子与该角色的专属记忆、昵称称呼、对话次数与关系阶段（恢复为「初见」）</li>
            <li>该角色名下的全部历史聊天会话、对话内容及关联安全告警</li>
            <li>该角色名下保存的探索卡片与悄悄话互动进度日志</li>
          </ul>

          <p className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
            <span className="font-semibold text-slate-700">将保留：</span>
            角色人设、音色、头像与模型配置，以及家长设置的悄悄话任务目标、今日防沉迷时长和其他角色数据。
          </p>

          {resetError && (
            <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{resetError}</span>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              disabled={resetting}
              onClick={() => {
                setResetTarget(null);
                setResetError(null);
              }}
            >
              取消
            </Button>
            <Button
              type="button"
              disabled={resetting}
              onClick={() => void handleConfirmResetMemory()}
              className="bg-amber-600 text-white hover:bg-amber-700"
            >
              {resetting ? (
                <>
                  <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                  重置中...
                </>
              ) : (
                '确认重置为初见'
              )}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Delete Character Confirmation Dialog */}
      <Dialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open && !deleting) {
            setDeleteTarget(null);
            setDeleteError(null);
          }
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-rose-600">
              <Trash2 className="h-5 w-5" />
              确认删除角色「{deleteTarget?.name}」？
            </DialogTitle>
            <DialogDescription>
              此操作为永久删除且无法恢复，删除后以下数据将被一并清除：
            </DialogDescription>
          </DialogHeader>

          <ul className="list-disc space-y-1.5 rounded-2xl border border-rose-100 bg-rose-50/60 px-6 py-3 text-xs text-slate-700">
            <li>角色设定、音色配置及自定义上传或生成的头像文件</li>
            <li>孩子与该角色的专属记忆、关系进度与全部历史对话记录</li>
            <li>该角色名下的探索卡片、安全告警与专属悄悄话</li>
          </ul>

          {deleteError && (
            <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{deleteError}</span>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              disabled={deleting}
              onClick={() => {
                setDeleteTarget(null);
                setDeleteError(null);
              }}
            >
              取消
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={deleting}
              onClick={() => void handleConfirmDelete()}
            >
              {deleting ? (
                <>
                  <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                  删除中...
                </>
              ) : (
                '确认永久删除'
              )}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Create / Edit Character Dialog */}
      <Dialog open={editorOpen} onOpenChange={(next) => !isEditorBusy && setEditorOpen(next)}>
        <DialogContent className="max-w-2xl max-h-[88%] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Sparkles className="h-5 w-5 text-amber-500" />
              {editing ? `编辑伙伴：${editing.name}` : '新建自定义成长伙伴'}
            </DialogTitle>
            <DialogDescription>
              可用上方 AI 助手一句话生成或微调人设并直接填入表单，也可随时手动修改任意字段。
            </DialogDescription>
          </DialogHeader>

          {/* AI Character Assistant Panel */}
          <div className="rounded-2xl border border-amber-200/80 bg-amber-50/50 p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                <Wand2 className="h-3.5 w-3.5 text-amber-500" />
                {isRefineMode
                  ? 'AI 助手（基于当前表单按意见微调）'
                  : 'AI 助手（一句话生成完整角色人设与外貌说明）'}
              </span>
              <span className="text-[11px] text-slate-400">
                模型配置 → 角色生成
              </span>
            </div>

            <div className="flex gap-2">
              <Input
                value={aiInput}
                disabled={isEditorBusy}
                onChange={(e) => setAiInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void handleAiGenerateOrRefine();
                  }
                }}
                placeholder={
                  isRefineMode
                    ? '例如：语气更沉稳硬朗一点、换成成熟男声、把外貌说明改成科幻机甲画风...'
                    : '例如：冷峻但靠谱的星际领航员，说话干练爱用宇宙典故，硬朗科幻动漫风...'
                }
                className="bg-white text-sm"
              />
              <Button
                type="button"
                size="sm"
                disabled={isEditorBusy || !aiInput.trim()}
                onClick={() => void handleAiGenerateOrRefine()}
                className="shrink-0"
              >
                {aiBusy ? (
                  <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5" />
                )}
                {aiBusy
                  ? '生成中...'
                  : isRefineMode
                    ? '按意见微调'
                    : 'AI 一键生成'}
              </Button>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {(isRefineMode ? AI_REFINE_PRESETS : AI_IDEA_PRESETS).map((preset) => (
                <button
                  key={preset}
                  type="button"
                  disabled={isEditorBusy}
                  onClick={() => setAiInput(preset)}
                  className="rounded-full border border-amber-200 bg-white px-2.5 py-0.5 text-[11px] text-slate-600 transition-colors hover:border-amber-400 hover:text-amber-700"
                >
                  + {preset}
                </button>
              ))}
            </div>

            {aiError && (
              <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{aiError}</span>
              </div>
            )}

            {aiNotice && (
              <div className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-700">
                <Check className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{aiNotice}</span>
              </div>
            )}
          </div>

          <form onSubmit={handleSave} className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600">角色名称</label>
                <Input
                  required
                  disabled={isEditorBusy}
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
                  disabled={isEditorBusy}
                  onChange={(e) => setVoiceId(e.target.value)}
                  className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm"
                >
                  {CHARACTER_VOICE_PRESETS.map((v) => (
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
                disabled={isEditorBusy}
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
                <Input
                  disabled={isEditorBusy}
                  value={personality}
                  onChange={(e) => setPersonality(e.target.value)}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600">
                  爱好特点（顿号分隔）
                </label>
                <Input
                  disabled={isEditorBusy}
                  value={hobbies}
                  onChange={(e) => setHobbies(e.target.value)}
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600">
                  标志性习惯 / 反差特点（顿号分隔）
                </label>
                <Input
                  disabled={isEditorBusy}
                  placeholder="例如：思考时会推一推眼镜、嘴上嫌麻烦却总偷偷帮忙"
                  value={quirks}
                  onChange={(e) => setQuirks(e.target.value)}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600">
                  擅长话题（顿号分隔）
                </label>
                <Input
                  disabled={isEditorBusy}
                  placeholder="例如：恐龙化石、十万个为什么、情绪小烦恼"
                  value={favoriteTopics}
                  onChange={(e) => setFavoriteTopics(e.target.value)}
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600">
                常用口头禅（斜杠分隔）
              </label>
              <Input
                disabled={isEditorBusy}
                value={catchphrases}
                onChange={(e) => setCatchphrases(e.target.value)}
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600">说话与引导风格</label>
              <Input
                disabled={isEditorBusy}
                value={speakingStyle}
                onChange={(e) => setSpeakingStyle(e.target.value)}
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600">
                今日开场小状态（增强活人感，可选）
              </label>
              <Input
                disabled={isEditorBusy}
                placeholder="例如：刚在博物馆擦亮了一颗亮晶晶的三角龙化石"
                value={greetingHint}
                onChange={(e) => setGreetingHint(e.target.value)}
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600">
                外貌与风格说明（自动带入 AI 头像工作台，可选）
              </label>
              <textarea
                rows={2}
                disabled={isEditorBusy}
                value={appearancePrompt}
                onChange={(e) => setAppearancePrompt(e.target.value)}
                placeholder="例如：深蓝银色战术服与护目镜的星际领航员，线条硬朗利落的动漫插画风格"
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 placeholder:text-slate-400 focus:border-amber-400 focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600">主题色</label>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    disabled={isEditorBusy}
                    value={themeColor}
                    onChange={(e) => setThemeColor(e.target.value)}
                    className="h-9 w-12 cursor-pointer rounded-lg border border-slate-200"
                  />
                  <Input
                    disabled={isEditorBusy}
                    value={themeColor}
                    onChange={(e) => setThemeColor(e.target.value)}
                  />
                </div>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600">点缀色</label>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    disabled={isEditorBusy}
                    value={accentColor}
                    onChange={(e) => setAccentColor(e.target.value)}
                    className="h-9 w-12 cursor-pointer rounded-lg border border-slate-200"
                  />
                  <Input
                    disabled={isEditorBusy}
                    value={accentColor}
                    onChange={(e) => setAccentColor(e.target.value)}
                  />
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

            <div className="flex flex-wrap justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="outline"
                disabled={isEditorBusy}
                onClick={() => setEditorOpen(false)}
              >
                取消
              </Button>
              <Button
                type="submit"
                variant={editing ? 'default' : 'outline'}
                disabled={isEditorBusy || !name.trim() || !identity.trim()}
              >
                {savingMode === 'save'
                  ? '保存中...'
                  : editing
                    ? '保存修改'
                    : '仅保存角色'}
              </Button>
              {!editing && (
                <Button
                  type="button"
                  disabled={isEditorBusy || !name.trim() || !identity.trim()}
                  onClick={() => void persistCharacter(true)}
                >
                  {savingMode === 'save-avatar' ? (
                    <RefreshCw className="h-4 w-4 animate-spin" />
                  ) : (
                    <Wand2 className="h-4 w-4" />
                  )}
                  {savingMode === 'save-avatar' ? '保存中...' : '保存并去生成 AI 头像'}
                </Button>
              )}
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

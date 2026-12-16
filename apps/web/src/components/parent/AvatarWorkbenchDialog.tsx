import { useEffect, useMemo, useState } from 'react';
import type {
  AvatarGenerationPreviewDTO,
  CharacterExpression,
  ParentCharacterDTO,
} from '@buddy/shared';
import {
  AlertCircle,
  Check,
  History,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Undo2,
  Wand2,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { api } from '@/lib/api';

interface AvatarWorkbenchDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  pinToken: string;
  character: ParentCharacterDTO | null;
  onApplied: () => Promise<void>;
}

interface HistoryVersion {
  id: number;
  label: string;
  preview: AvatarGenerationPreviewDTO;
}

const EXPRESSIONS: Array<{ key: CharacterExpression; label: string }> = [
  { key: 'idle', label: '待机' },
  { key: 'listening', label: '倾听' },
  { key: 'thinking', label: '思考' },
  { key: 'happy', label: '开心' },
  { key: 'surprised', label: '惊讶' },
  { key: 'comforting', label: '安慰' },
  { key: 'sleepy', label: '困倦' },
];

const STYLE_TAG_PRESETS = [
  '绘本萌系',
  '圆润扁平',
  '动物拟人',
  '科幻机甲',
  '童话魔法',
  '戴圆眼镜',
  '戴小帽子',
  '柔和马卡龙色',
];

const QUICK_TWEAKS = [
  '眼睛画更大更有神',
  '线条更圆润可爱',
  '配色更柔和温暖',
  '加一副圆框眼镜',
  '把表情反差做得更明显',
];

const BUILTIN_SLUGS = new Set(['doraemon', 'mike-fox', 'ultraman']);

function svgToDataUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export function AvatarWorkbenchDialog({
  open,
  onOpenChange,
  pinToken,
  character,
  onApplied,
}: AvatarWorkbenchDialogProps) {
  const [appearancePrompt, setAppearancePrompt] = useState('');
  const [selectedTags, setSelectedTags] = useState<string[]>(['绘本萌系']);
  const [revisionText, setRevisionText] = useState('');
  const [targetExpression, setTargetExpression] = useState<CharacterExpression | 'all'>('all');
  const [focusedExpr, setFocusedExpr] = useState<CharacterExpression>('idle');

  const [history, setHistory] = useState<HistoryVersion[]>([]);
  const [activeIndex, setActiveIndex] = useState<number>(-1);
  const [busyMode, setBusyMode] = useState<'generate' | 'refine' | 'fallback' | 'apply' | 'reset' | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (open && character) {
      setAppearancePrompt(character.lore.appearancePrompt ?? '');
      setSelectedTags(['绘本萌系']);
      setRevisionText('');
      setTargetExpression('all');
      setFocusedExpr('idle');
      setHistory([]);
      setActiveIndex(-1);
      setErrorMsg(null);
      setBusyMode(null);
    }
  }, [open, character?.id]);

  const currentVersion = activeIndex >= 0 ? history[activeIndex] ?? null : null;

  const previewUrls = useMemo(() => {
    if (!currentVersion) return null;
    const map = {} as Record<CharacterExpression, string>;
    for (const { key } of EXPRESSIONS) {
      map[key] = svgToDataUrl(currentVersion.preview.svgs[key]);
    }
    return map;
  }, [currentVersion]);

  if (!character) return null;

  const isBuiltin = BUILTIN_SLUGS.has(character.slug);
  const hasCustomUploads = Object.values(character.expressions).some((u) =>
    u?.startsWith('/uploads/'),
  );
  const isBusy = busyMode !== null;

  const toggleTag = (tag: string) => {
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag].slice(0, 6),
    );
  };

  const pushVersion = (label: string, preview: AvatarGenerationPreviewDTO) => {
    setHistory((prev) => {
      const next = [...prev, { id: prev.length + 1, label, preview }];
      setActiveIndex(next.length - 1);
      return next;
    });
  };

  const handleGenerate = async (useFallback = false) => {
    setErrorMsg(null);
    setBusyMode(useFallback ? 'fallback' : 'generate');
    try {
      const { preview } = await api.previewCharacterAvatars(pinToken, character.id, {
        appearancePrompt: appearancePrompt.trim(),
        styleTags: selectedTags,
        useFallbackTemplate: useFallback,
      });
      const label = useFallback
        ? '本地默认模板'
        : preview.draft.summary || `AI 生成 v${history.length + 1}`;
      pushVersion(label, preview);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '生成失败，请稍后重试');
    } finally {
      setBusyMode(null);
    }
  };

  const handleRefine = async (instructionOverride?: string) => {
    if (!currentVersion) return;
    const instruction = (instructionOverride ?? revisionText).trim();
    if (!instruction) return;

    setErrorMsg(null);
    setBusyMode('refine');
    try {
      const { preview } = await api.previewCharacterAvatars(pinToken, character.id, {
        appearancePrompt: appearancePrompt.trim(),
        styleTags: selectedTags,
        currentDraft: currentVersion.preview.draft,
        revisionInstruction: instruction,
        targetExpression,
      });
      const label = preview.draft.summary || `微调：${instruction.slice(0, 14)}`;
      pushVersion(label, preview);
      setRevisionText('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '微调失败，请重试');
    } finally {
      setBusyMode(null);
    }
  };

  const handleApply = async () => {
    if (!currentVersion) return;
    setErrorMsg(null);
    setBusyMode('apply');
    try {
      await api.applyCharacterAvatars(pinToken, character.id, {
        draft: currentVersion.preview.draft,
        appearancePrompt: appearancePrompt.trim(),
      });
      await onApplied();
      onOpenChange(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '应用头像失败');
    } finally {
      setBusyMode(null);
    }
  };

  const handleResetBuiltin = async () => {
    setErrorMsg(null);
    setBusyMode('reset');
    try {
      await api.resetBuiltinCharacterAvatars(pinToken, character.id);
      await onApplied();
      onOpenChange(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '恢复内置形象失败');
    } finally {
      setBusyMode(null);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !isBusy && onOpenChange(next)}>
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Wand2 className="h-5 w-5 text-amber-500" />
            AI 头像工作台：{character.name}
          </DialogTitle>
          <DialogDescription>
            输入外貌与风格说明，由「模型配置 → AI 头像生成」槽位生成共用基底 + 7 态卡通 SVG。预览满意后再点击应用，不会直接覆盖当前头像。
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {/* 1. Appearance description & style tags */}
          <div className="rounded-2xl border border-slate-200 bg-slate-50/80 p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-semibold text-slate-700">
                外貌与风格说明（应用后会自动记住，下次可继续修改）
              </label>
              <span className="text-[11px] text-slate-400">
                主题色 {character.lore.themeColor} · 点缀色 {character.lore.accentColor}
              </span>
            </div>
            <textarea
              rows={3}
              value={appearancePrompt}
              onChange={(e) => setAppearancePrompt(e.target.value)}
              disabled={isBusy}
              placeholder={`例如：戴着圆形金丝眼镜的小绿恐龙博士，头顶有一撮呆毛，脖子系着小领结，大眼睛圆脸蛋，温暖绘本风格（留空则按「${character.name}」人设自动发挥）`}
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 placeholder:text-slate-400 focus:border-amber-400 focus:outline-none"
            />

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-medium text-slate-500 mr-1">快捷风格：</span>
              {STYLE_TAG_PRESETS.map((tag) => {
                const active = selectedTags.includes(tag);
                return (
                  <button
                    key={tag}
                    type="button"
                    disabled={isBusy}
                    onClick={() => toggleTag(tag)}
                    className={`rounded-full px-2.5 py-0.5 text-xs transition-colors ${
                      active
                        ? 'bg-amber-500 text-white font-semibold'
                        : 'bg-white text-slate-600 border border-slate-200 hover:border-amber-300'
                    }`}
                  >
                    {tag}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <Button
                type="button"
                size="sm"
                disabled={isBusy}
                onClick={() => void handleGenerate(false)}
              >
                {busyMode === 'generate' ? (
                  <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5" />
                )}
                {busyMode === 'generate'
                  ? 'AI 正在绘制 7 态 SVG...'
                  : currentVersion
                    ? '按说明重新生成'
                    : 'AI 生成 7 态预览'}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={isBusy}
                onClick={() => void handleGenerate(true)}
              >
                {busyMode === 'fallback' ? (
                  <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Wand2 className="h-3.5 w-3.5 text-slate-500" />
                )}
                使用本地默认模板
              </Button>
            </div>
          </div>

          {/* Error banner */}
          {errorMsg && (
            <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs text-rose-700">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* 2. Preview area */}
          {currentVersion && previewUrls ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Badge variant="secondary" className="text-xs">
                    第 {activeIndex + 1} / {history.length} 版
                  </Badge>
                  <span className="text-xs font-medium text-slate-700">
                    {currentVersion.label}
                  </span>
                  {currentVersion.preview.modelLabel && (
                    <span className="text-[11px] text-slate-400">
                      ({currentVersion.preview.modelLabel})
                    </span>
                  )}
                </div>

                {history.length > 1 && (
                  <div className="flex items-center gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-7 text-xs"
                      disabled={isBusy || activeIndex <= 0}
                      onClick={() => setActiveIndex((i) => Math.max(0, i - 1))}
                    >
                      <Undo2 className="h-3 w-3" />
                      回退上一版
                    </Button>
                    <div className="flex items-center gap-1">
                      <History className="h-3.5 w-3.5 text-slate-400" />
                      {history.map((v, idx) => (
                        <button
                          key={v.id}
                          type="button"
                          disabled={isBusy}
                          onClick={() => setActiveIndex(idx)}
                          className={`h-6 min-w-6 rounded-md px-1.5 text-[11px] font-medium transition-colors ${
                            idx === activeIndex
                              ? 'bg-slate-900 text-white'
                              : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                          }`}
                          title={v.label}
                        >
                          v{v.id}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Focused large preview + 7-state grid */}
              <div className="flex flex-col sm:flex-row items-center gap-4">
                <div className="flex flex-col items-center gap-1.5 shrink-0">
                  <div
                    className="flex h-32 w-32 items-center justify-center rounded-full shadow-md"
                    style={{
                      background: `radial-gradient(circle at 30% 25%, #FFFFFF 0%, ${character.lore.themeColor}22 100%)`,
                      border: `4px solid ${character.lore.themeColor}55`,
                    }}
                  >
                    <img
                      src={previewUrls[focusedExpr]}
                      alt={focusedExpr}
                      className="h-[92%] w-[92%] rounded-full object-cover"
                    />
                  </div>
                  <span className="text-xs font-semibold text-slate-600">
                    放大预览：{EXPRESSIONS.find((e) => e.key === focusedExpr)?.label}
                  </span>
                </div>

                <div className="grid flex-1 w-full grid-cols-4 sm:grid-cols-7 gap-2">
                  {EXPRESSIONS.map(({ key, label }) => {
                    const isFocused = focusedExpr === key;
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setFocusedExpr(key)}
                        className={`flex flex-col items-center gap-1 rounded-xl border p-1.5 transition-all ${
                          isFocused
                            ? 'border-amber-500 bg-amber-50/70 ring-2 ring-amber-200'
                            : 'border-slate-200 bg-slate-50/60 hover:border-amber-300'
                        }`}
                      >
                        <img
                          src={previewUrls[key]}
                          alt={label}
                          className="h-12 w-12 rounded-full object-cover bg-white"
                        />
                        <span className="text-[11px] font-medium text-slate-600">{label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 3. Conversational incremental refinement */}
              <div className="rounded-xl border border-amber-200/80 bg-amber-50/40 p-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-700">
                    对当前版本提修改意见（基于本版增量微调）
                  </span>
                  <div className="flex items-center gap-1.5">
                    <span className="text-[11px] text-slate-500">微调范围：</span>
                    <select
                      value={targetExpression}
                      disabled={isBusy}
                      onChange={(e) =>
                        setTargetExpression(e.target.value as CharacterExpression | 'all')
                      }
                      className="h-7 rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-700"
                    >
                      <option value="all">整体造型 / 全部表情</option>
                      {EXPRESSIONS.map((ex) => (
                        <option key={ex.key} value={ex.key}>
                          仅微调「{ex.label}」表情
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="flex gap-2">
                  <Input
                    value={revisionText}
                    disabled={isBusy}
                    onChange={(e) => setRevisionText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        void handleRefine();
                      }
                    }}
                    placeholder="例如：把耳朵改尖一点、加一顶贝雷帽、把惊讶表情的嘴巴改小..."
                    className="bg-white text-sm"
                  />
                  <Button
                    type="button"
                    size="sm"
                    disabled={isBusy || !revisionText.trim()}
                    onClick={() => void handleRefine()}
                    className="shrink-0"
                  >
                    {busyMode === 'refine' ? (
                      <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="h-3.5 w-3.5" />
                    )}
                    {busyMode === 'refine' ? '微调中...' : '按意见微调'}
                  </Button>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {QUICK_TWEAKS.map((hint) => (
                    <button
                      key={hint}
                      type="button"
                      disabled={isBusy}
                      onClick={() => setRevisionText(hint)}
                      className="rounded-full border border-amber-200 bg-white px-2.5 py-0.5 text-[11px] text-slate-600 hover:border-amber-400 hover:text-amber-700"
                    >
                      + {hint}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50/50 p-6 text-center text-xs text-slate-500">
              点击上方「AI 生成 7 态预览」后，这里会展示全套 7 个表情的圆形预览效果，并可继续输入修改意见迭代微调。
            </div>
          )}

          {/* 4. Footer actions */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-100">
            <div>
              {isBuiltin && hasCustomUploads && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={isBusy}
                  onClick={() => void handleResetBuiltin()}
                  className="text-xs text-slate-500 hover:text-slate-800"
                >
                  {busyMode === 'reset' ? (
                    <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RotateCcw className="h-3.5 w-3.5" />
                  )}
                  恢复内置手绘形象
                </Button>
              )}
            </div>

            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={isBusy}
                onClick={() => onOpenChange(false)}
              >
                取消
              </Button>
              <Button
                type="button"
                disabled={isBusy || !currentVersion}
                onClick={() => void handleApply()}
              >
                {busyMode === 'apply' ? (
                  <RefreshCw className="h-4 w-4 animate-spin" />
                ) : (
                  <Check className="h-4 w-4" />
                )}
                {busyMode === 'apply' ? '正在应用...' : '应用到角色（覆盖 7 态）'}
              </Button>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

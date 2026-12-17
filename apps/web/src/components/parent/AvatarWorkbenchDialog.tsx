import { useEffect, useMemo, useState } from 'react';
import type {
  AvatarGenerationPreviewDTO,
  CharacterExpression,
  ParentCharacterDTO,
} from '@buddy/shared';
import {
  AlertCircle,
  Check,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Wand2,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { useTheme } from '@/contexts/ThemeContext';
import { api } from '@/lib/api';

interface AvatarWorkbenchDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  pinToken: string;
  character: ParentCharacterDTO | null;
  onApplied: () => Promise<void>;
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
  '动漫赛璐璐',
  '科幻机甲',
  '硬朗美漫',
  '国风水墨',
  '写实插画',
  '扁平极简',
  '复古像素',
  '绘本萌系',
];

const QUICK_TWEAKS = [
  '画风更硬朗帅气、减少圆润感',
  '去掉腮红，五官比例更写实成熟',
  '加强光影层次与细节质感',
  '把 7 个表情的神态反差拉大',
  '配色对比度更高更有视觉冲击力',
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
  const { isDark } = useTheme();
  const [appearancePrompt, setAppearancePrompt] = useState('');
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [revisionText, setRevisionText] = useState('');
  const [targetExpression, setTargetExpression] = useState<CharacterExpression | 'all'>('all');
  const [focusedExpr, setFocusedExpr] = useState<CharacterExpression>('idle');

  const [preview, setPreview] = useState<AvatarGenerationPreviewDTO | null>(null);
  const [busyMode, setBusyMode] = useState<'generate' | 'refine' | 'fallback' | 'apply' | 'reset' | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (open && character) {
      setAppearancePrompt(character.lore.appearancePrompt ?? '');
      setSelectedTags([]);
      setRevisionText('');
      setTargetExpression('all');
      setFocusedExpr('idle');
      setPreview(null);
      setErrorMsg(null);
      setBusyMode(null);
    }
  }, [open, character?.id]);

  const previewUrls = useMemo(() => {
    if (!preview) return null;
    const map = {} as Record<CharacterExpression, string>;
    for (const { key } of EXPRESSIONS) {
      map[key] = svgToDataUrl(preview.svgs[key]);
    }
    return map;
  }, [preview]);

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

  const handleGenerate = async (useFallback = false) => {
    setErrorMsg(null);
    setBusyMode(useFallback ? 'fallback' : 'generate');
    try {
      const res = await api.previewCharacterAvatars(pinToken, character.id, {
        appearancePrompt: appearancePrompt.trim(),
        styleTags: selectedTags,
        useFallbackTemplate: useFallback,
      });
      setPreview(res.preview);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '生成失败，请稍后重试');
    } finally {
      setBusyMode(null);
    }
  };

  const handleRefine = async (instructionOverride?: string) => {
    if (!preview) return;
    const instruction = (instructionOverride ?? revisionText).trim();
    if (!instruction) return;

    setErrorMsg(null);
    setBusyMode('refine');
    try {
      const res = await api.previewCharacterAvatars(pinToken, character.id, {
        appearancePrompt: appearancePrompt.trim(),
        styleTags: selectedTags,
        currentDraft: preview.draft,
        revisionInstruction: instruction,
        targetExpression,
      });
      setPreview(res.preview);
      setRevisionText('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '微调失败，请重试');
    } finally {
      setBusyMode(null);
    }
  };

  const handleApply = async () => {
    if (!preview) return;
    setErrorMsg(null);
    setBusyMode('apply');
    try {
      await api.applyCharacterAvatars(pinToken, character.id, {
        draft: preview.draft,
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
      <DialogContent className="max-w-3xl max-h-[90%] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Wand2 className="h-5 w-5 text-amber-500" />
            AI 头像工作台：{character.name}
          </DialogTitle>
          <DialogDescription>
            输入外貌与画风说明，由「模型配置 → AI 头像生成」槽位生成共用基底 + 7 态矢量 SVG。画风完全遵循你的描述与人设，预览满意后再点击应用。
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {/* 1. Appearance description & style tags */}
          <div className="rounded-2xl border border-slate-200 bg-slate-50/80 p-3.5 space-y-3 dark:border-slate-700/80 dark:bg-slate-800/70">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-semibold text-slate-700 dark:text-slate-200">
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
              placeholder={`例如：冷峻的深蓝银色科幻机甲领航员，棱角分明的战术头盔与青色发光护目镜，硬朗动漫风；或青衣束发的国风水墨剑客（留空则按「${character.name}」人设自动匹配画风）`}
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 placeholder:text-slate-400 focus:border-amber-400 focus:outline-none dark:border-slate-700/80 dark:bg-slate-800/90 dark:text-slate-100 dark:placeholder:text-slate-500"
            />

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mr-1">
                可选画风（不选则按说明与人设发挥）：
              </span>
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
                        : 'bg-white text-slate-600 border border-slate-200 hover:border-amber-300 dark:bg-slate-800/80 dark:text-slate-300 dark:border-slate-700/80 dark:hover:border-amber-500/50'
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
                  : preview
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
                  <Wand2 className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400" />
                )}
                使用本地默认模板
              </Button>
            </div>
          </div>

          {/* Error banner */}
          {errorMsg && (
            <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs text-rose-700 dark:border-rose-500/35 dark:bg-rose-500/15 dark:text-rose-300">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* 2. Preview area */}
          {preview && previewUrls ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-4 dark:border-slate-700/80 dark:bg-slate-800/80">
              {(preview.draft.summary || preview.modelLabel) && (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-200">
                    {preview.draft.summary || '当前 7 态预览'}
                  </span>
                  {preview.modelLabel && (
                    <span className="text-[11px] text-slate-400">({preview.modelLabel})</span>
                  )}
                </div>
              )}

              {/* Focused large preview + 7-state grid */}
              <div className="flex flex-col sm:flex-row items-center gap-4">
                <div className="flex flex-col items-center gap-1.5 shrink-0">
                  <div
                    className="flex h-32 w-32 items-center justify-center rounded-full shadow-md"
                    style={{
                      background: isDark
                        ? `radial-gradient(circle at 30% 25%, #1E293B 0%, ${character.lore.themeColor}33 100%)`
                        : `radial-gradient(circle at 30% 25%, #FFFFFF 0%, ${character.lore.themeColor}22 100%)`,
                      border: `4px solid ${character.lore.themeColor}55`,
                    }}
                  >
                    <img
                      src={previewUrls[focusedExpr]}
                      alt={focusedExpr}
                      className="h-[92%] w-[92%] rounded-full object-cover"
                    />
                  </div>
                  <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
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
                            ? 'border-amber-500 bg-amber-50/70 ring-2 ring-amber-200 dark:bg-amber-500/15 dark:ring-amber-500/30'
                            : 'border-slate-200 bg-slate-50/60 hover:border-amber-300 dark:border-slate-700/80 dark:bg-slate-800/70 dark:hover:border-amber-500/50'
                        }`}
                      >
                        <img
                          src={previewUrls[key]}
                          alt={label}
                          className="h-12 w-12 rounded-full object-cover bg-white dark:bg-slate-900"
                        />
                        <span className="text-[11px] font-medium text-slate-600 dark:text-slate-300">{label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 3. Conversational incremental refinement */}
              <div className="rounded-xl border border-amber-200/80 bg-amber-50/40 p-3 space-y-2.5 dark:border-amber-500/30 dark:bg-amber-500/15">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                    对当前预览提修改意见（基于当前结果增量微调）
                  </span>
                  <div className="flex items-center gap-1.5">
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">微调范围：</span>
                    <select
                      value={targetExpression}
                      disabled={isBusy}
                      onChange={(e) =>
                        setTargetExpression(e.target.value as CharacterExpression | 'all')
                      }
                      className="h-7 rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-700 dark:border-slate-700/80 dark:bg-slate-800/90 dark:text-slate-100"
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
                    placeholder="例如：线条改硬朗利落一点、换成深青金属配色、把思考表情的眼神改向右上角..."
                    className="bg-white text-sm dark:bg-slate-800/90"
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
                      className="rounded-full border border-amber-200 bg-white px-2.5 py-0.5 text-[11px] text-slate-600 hover:border-amber-400 hover:text-amber-700 dark:border-amber-500/30 dark:bg-slate-800/80 dark:text-slate-300 dark:hover:border-amber-400/60 dark:hover:text-amber-300"
                    >
                      + {hint}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50/50 p-6 text-center text-xs text-slate-500 dark:border-slate-700/80 dark:bg-slate-800/50 dark:text-slate-400">
              点击上方「AI 生成 7 态预览」后，这里会展示全套 7 个表情的圆形预览效果，并可继续输入修改意见微调。
            </div>
          )}

          {/* 4. Footer actions */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-100 dark:border-slate-800">
            <div>
              {isBuiltin && hasCustomUploads && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={isBusy}
                  onClick={() => void handleResetBuiltin()}
                  className="text-xs text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-100"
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
                disabled={isBusy || !preview}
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

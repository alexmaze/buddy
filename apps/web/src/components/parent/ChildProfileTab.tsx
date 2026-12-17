import { useEffect, useState } from 'react';
import * as SwitchPrimitive from '@radix-ui/react-switch';
import {
  CHILD_AVATAR_PRESETS,
  CHILD_THEME_PRESETS,
  type ChildProfileDTO,
  type ParentCharacterDTO,
  type RelationshipStage,
  type SubtitleMode,
} from '@buddy/shared';
import {
  AlertCircle,
  Check,
  Eraser,
  Lock,
  RefreshCw,
  Trash2,
  Users,
} from 'lucide-react';
import { ChildAvatarBadge } from '@/components/ChildAvatarBadge';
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

const RELATIONSHIP_STAGE_META: Record<
  RelationshipStage,
  { label: string; className: string }
> = {
  first_meet: {
    label: '初见',
    className:
      'border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-700/80 dark:bg-slate-800/70 dark:text-slate-300',
  },
  familiar: {
    label: '熟悉',
    className:
      'border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-500/30 dark:bg-sky-500/15 dark:text-sky-300',
  },
  best_friend: {
    label: '挚友',
    className:
      'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300',
  },
};

interface ChildProfileTabProps {
  pinToken: string;
  child: ChildProfileDTO;
  totalChildren: number;
  characters: ParentCharacterDTO[];
  onRefresh: (overrideChildId?: string) => Promise<void>;
  onChildDeleted: (deletedChildId: string) => Promise<void>;
}

export function ChildProfileTab({
  pinToken,
  child,
  totalChildren,
  characters,
  onRefresh,
  onChildDeleted,
}: ChildProfileTabProps) {
  // Profile & guardrails form state
  const [childName, setChildName] = useState(child.name);
  const [childAvatar, setChildAvatar] = useState(child.avatar || 'bear');
  const [childThemeColor, setChildThemeColor] = useState(child.themeColor || '#F59E0B');
  const [subtitleMode, setSubtitleMode] = useState<SubtitleMode>(child.subtitleMode);
  const [dailyLimitMin, setDailyLimitMin] = useState(child.dailyLimitMin);
  const [singleReminderMin, setSingleReminderMin] = useState(child.singleSessionReminderMin);
  const [bedtimeStart, setBedtimeStart] = useState(child.bedtimeStart);
  const [bedtimeEnd, setBedtimeEnd] = useState(child.bedtimeEnd);
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);

  // Per-child switch PIN state
  const [childPinInput, setChildPinInput] = useState('');
  const [savingChildPin, setSavingChildPin] = useState(false);
  const [childPinMessage, setChildPinMessage] = useState<string | null>(null);
  const [childPinError, setChildPinError] = useState<string | null>(null);

  // Per-child character visibility & memory reset state
  const [togglingCharId, setTogglingCharId] = useState<string | null>(null);
  const [resetTarget, setResetTarget] = useState<ParentCharacterDTO | null>(null);
  const [resetting, setResetting] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);
  const [resetNotice, setResetNotice] = useState<string | null>(null);

  // Delete child dialog state
  const [deleteChildOpen, setDeleteChildOpen] = useState(false);
  const [deleteChildConfirmText, setDeleteChildConfirmText] = useState('');
  const [deletingChild, setDeletingChild] = useState(false);
  const [deleteChildError, setDeleteChildError] = useState<string | null>(null);

  useEffect(() => {
    setChildName(child.name);
    setChildAvatar(child.avatar || 'bear');
    setChildThemeColor(child.themeColor || '#F59E0B');
    setSubtitleMode(child.subtitleMode);
    setDailyLimitMin(child.dailyLimitMin);
    setSingleReminderMin(child.singleSessionReminderMin);
    setBedtimeStart(child.bedtimeStart);
    setBedtimeEnd(child.bedtimeEnd);
    setSaveMessage(null);
    setChildPinInput('');
    setChildPinMessage(null);
    setChildPinError(null);
    setResetNotice(null);
    // Only reset form & status banners when switching to a different child,
    // not when onRefresh returns a new object reference for the same child.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [child.id]);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSaveMessage(null);
    try {
      await api.updateChildSettings(pinToken, child.id, {
        name: childName,
        avatar: childAvatar,
        themeColor: childThemeColor,
        subtitleMode,
        dailyLimitMin,
        singleSessionReminderMin: singleReminderMin,
        bedtimeStart,
        bedtimeEnd,
      });
      setSaveMessage('已保存孩子档案与防沉迷设置');
      await onRefresh(child.id);
    } finally {
      setSaving(false);
    }
  };

  const handleExtend = async () => {
    await api.extendChildTime(pinToken, child.id, 15);
    setSaveMessage('已为孩子临时续时 15 分钟');
    await onRefresh(child.id);
  };

  const handleSaveChildPin = async (e: React.FormEvent) => {
    e.preventDefault();
    setChildPinMessage(null);
    setChildPinError(null);
    const trimmed = childPinInput.trim();
    if (!/^\d{4}$/.test(trimmed)) {
      setChildPinError('请输入 4 位数字 PIN 码');
      return;
    }
    setSavingChildPin(true);
    try {
      await api.updateChildSettings(pinToken, child.id, { pin: trimmed });
      setChildPinInput('');
      setChildPinMessage(`已为「${child.name}」设置专属切换 PIN 码`);
      await onRefresh(child.id);
    } catch (err) {
      setChildPinError(err instanceof Error ? err.message : '设置 PIN 码失败');
    } finally {
      setSavingChildPin(false);
    }
  };

  const handleClearChildPin = async () => {
    setChildPinMessage(null);
    setChildPinError(null);
    setSavingChildPin(true);
    try {
      await api.updateChildSettings(pinToken, child.id, { clearPin: true });
      setChildPinMessage(`已清除「${child.name}」的切换 PIN 码`);
      await onRefresh(child.id);
    } catch (err) {
      setChildPinError(err instanceof Error ? err.message : '清除 PIN 码失败');
    } finally {
      setSavingChildPin(false);
    }
  };

  const handleToggleVisibility = async (ch: ParentCharacterDTO, nextVisible: boolean) => {
    setTogglingCharId(ch.id);
    try {
      await api.setChildCharacterVisibility(pinToken, child.id, ch.id, nextVisible);
      await onRefresh(child.id);
    } finally {
      setTogglingCharId(null);
    }
  };

  const handleConfirmResetMemory = async () => {
    if (!resetTarget || resetting) return;
    setResetting(true);
    setResetError(null);
    try {
      const targetName = resetTarget.name;
      const result = await api.resetCharacterMemory(pinToken, resetTarget.id, child.id);
      setResetTarget(null);
      await onRefresh(child.id);
      const details: string[] = [];
      if (result.deletedSessions > 0) details.push(`${result.deletedSessions} 次会话`);
      if (result.deletedCards > 0) details.push(`${result.deletedCards} 张探索卡片`);
      if (result.clearedWhisperProgress > 0) {
        details.push(`${result.clearedWhisperProgress} 条悄悄话进度`);
      }
      const detailSuffix = details.length > 0 ? `（已清理 ${details.join('、')}）` : '';
      setResetNotice(
        `已重置「${child.name}」与「${targetName}」的聊天记忆，角色已回到初见模式${detailSuffix}。`,
      );
    } catch (err) {
      setResetError(err instanceof Error ? err.message : '重置记忆失败，请重试');
    } finally {
      setResetting(false);
    }
  };

  const handleConfirmDeleteChild = async () => {
    if (deletingChild) return;
    if (deleteChildConfirmText.trim() !== child.name.trim()) {
      setDeleteChildError(`请输入「${child.name}」以确认删除`);
      return;
    }
    setDeletingChild(true);
    setDeleteChildError(null);
    try {
      await api.deleteChild(pinToken, child.id);
      setDeleteChildOpen(false);
      setDeleteChildConfirmText('');
      await onChildDeleted(child.id);
    } catch (err) {
      setDeleteChildError(err instanceof Error ? err.message : '删除孩子档案失败');
    } finally {
      setDeletingChild(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* 1. Profile & Guardrails */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <ChildAvatarBadge avatar={childAvatar} themeColor={childThemeColor} size="md" />
              <div>
                <CardTitle>基础档案与防沉迷作息</CardTitle>
                <CardDescription>
                  配置「{child.name}」的头像、主题色、字幕模式、护眼提醒、每日上限与夜间休眠。
                </CardDescription>
              </div>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={totalChildren <= 1}
              title={
                totalChildren <= 1 ? '至少需要保留 1 个孩子档案' : `删除「${child.name}」的档案`
              }
              className="text-rose-600 hover:bg-rose-50 hover:text-rose-700 dark:text-rose-400 dark:hover:bg-rose-500/15 dark:hover:text-rose-300"
              onClick={() => {
                setDeleteChildConfirmText('');
                setDeleteChildError(null);
                setDeleteChildOpen(true);
              }}
            >
              <Trash2 className="h-3.5 w-3.5" />
              删除档案
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSaveSettings} className="grid gap-4 sm:grid-cols-2">
            <label className="space-y-1.5 text-sm font-medium">
              <span>孩子昵称</span>
              <Input value={childName} onChange={(e) => setChildName(e.target.value)} />
            </label>

            <label className="space-y-1.5 text-sm font-medium">
              <span>默认字幕模式</span>
              <select
                value={subtitleMode}
                onChange={(e) => setSubtitleMode(e.target.value as SubtitleMode)}
                className="flex h-11 w-full rounded-2xl border border-slate-200 bg-white px-4 text-sm dark:border-slate-700/80 dark:bg-slate-800/90 dark:text-slate-100"
              >
                <option value="pinyin">带拼音（识字辅助）</option>
                <option value="hanzi">纯汉字</option>
                <option value="hidden">隐藏字幕</option>
              </select>
            </label>

            <div className="space-y-1.5 text-sm font-medium sm:col-span-2">
              <span>孩子头像</span>
              <div className="flex flex-wrap gap-2">
                {CHILD_AVATAR_PRESETS.map((preset) => {
                  const selected = childAvatar === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => setChildAvatar(preset.id)}
                      className={`flex items-center gap-1.5 rounded-2xl border px-3 py-1.5 text-sm transition cursor-pointer ${
                        selected
                          ? 'border-amber-400 bg-amber-50 font-semibold text-slate-900 shadow-2xs dark:border-amber-500/60 dark:bg-amber-500/15 dark:text-slate-100'
                          : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 dark:border-slate-700/80 dark:bg-slate-800/80 dark:text-slate-300 dark:hover:border-slate-600'
                      }`}
                    >
                      <span className="text-lg leading-none">{preset.emoji}</span>
                      <span className="text-xs">{preset.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-1.5 text-sm font-medium sm:col-span-2">
              <span>专属主题色</span>
              <div className="flex flex-wrap items-center gap-2">
                {CHILD_THEME_PRESETS.map((preset) => {
                  const selected = childThemeColor.toLowerCase() === preset.color.toLowerCase();
                  return (
                    <button
                      key={preset.color}
                      type="button"
                      onClick={() => setChildThemeColor(preset.color)}
                      title={preset.label}
                      className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition cursor-pointer ${
                        selected
                          ? 'border-slate-800 bg-slate-100 font-semibold text-slate-900 dark:border-slate-300 dark:bg-slate-700/80 dark:text-slate-100'
                          : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 dark:border-slate-700/80 dark:bg-slate-800/80 dark:text-slate-300 dark:hover:border-slate-600'
                      }`}
                    >
                      <span
                        className="h-4 w-4 rounded-full border border-black/10 dark:border-white/20"
                        style={{ backgroundColor: preset.color }}
                      />
                      <span>{preset.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <label className="space-y-1.5 text-sm font-medium">
              <span>单次护眼提醒（分钟）</span>
              <Input
                type="number"
                min={5}
                max={120}
                value={singleReminderMin}
                onChange={(e) => setSingleReminderMin(Number(e.target.value))}
              />
            </label>

            <label className="space-y-1.5 text-sm font-medium">
              <span>每日总时长上限（分钟）</span>
              <Input
                type="number"
                min={5}
                max={240}
                value={dailyLimitMin}
                onChange={(e) => setDailyLimitMin(Number(e.target.value))}
              />
            </label>

            <label className="space-y-1.5 text-sm font-medium">
              <span>夜间休眠开始</span>
              <Input
                type="time"
                value={bedtimeStart}
                onChange={(e) => setBedtimeStart(e.target.value)}
              />
            </label>

            <label className="space-y-1.5 text-sm font-medium">
              <span>夜间休眠结束</span>
              <Input
                type="time"
                value={bedtimeEnd}
                onChange={(e) => setBedtimeEnd(e.target.value)}
              />
            </label>

            <div className="flex flex-wrap items-center gap-3 pt-2 sm:col-span-2">
              <Button type="submit" variant="warm" disabled={saving}>
                {saving ? '保存中...' : '保存档案设置'}
              </Button>
              <Button type="button" variant="outline" onClick={() => void handleExtend()}>
                临时续时 +15 分钟
              </Button>
              {saveMessage && (
                <span className="text-sm font-medium text-emerald-600 dark:text-emerald-400">{saveMessage}</span>
              )}
            </div>
          </form>
        </CardContent>
      </Card>

      {/* 2. Per-Child Switch PIN */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="flex items-center gap-2 text-base">
                <Lock className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                专属切换 PIN 码
              </CardTitle>
              <CardDescription>
                设置后，孩子端选人或切换至「{child.name}」时需要输入这组 4 位数字 PIN 码，防止兄弟姐妹互相误入。
              </CardDescription>
            </div>
            <Badge variant={child.hasPin ? 'secondary' : 'outline'}>
              {child.hasPin ? '已开启 4 位 PIN 码' : '未设置（切换无需 PIN）'}
            </Badge>
          </div>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSaveChildPin} className="flex flex-wrap items-center gap-2.5">
            <Input
              type="password"
              inputMode="numeric"
              maxLength={4}
              placeholder={child.hasPin ? '输入新的 4 位 PIN 码' : '输入 4 位数字 PIN 码'}
              value={childPinInput}
              onChange={(e) => setChildPinInput(e.target.value.replace(/\D/g, '').slice(0, 4))}
              className="w-48 bg-white dark:bg-slate-800/90"
            />
            <Button type="submit" size="sm" variant="warm" disabled={savingChildPin}>
              {child.hasPin ? '修改 PIN 码' : '设置 PIN 码'}
            </Button>
            {child.hasPin && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={savingChildPin}
                onClick={() => void handleClearChildPin()}
              >
                清除 PIN 码
              </Button>
            )}
            {childPinMessage && (
              <span className="text-xs font-medium text-emerald-600 dark:text-emerald-400">{childPinMessage}</span>
            )}
            {childPinError && (
              <span className="text-xs font-medium text-rose-600 dark:text-rose-400">{childPinError}</span>
            )}
          </form>
        </CardContent>
      </Card>

      {/* 3. Per-Child Character Visibility & Memory */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Users className="h-4 w-4 text-sky-600 dark:text-sky-400" />
            伙伴权限与记忆（仅针对「{child.name}」）
          </CardTitle>
          <CardDescription>
            控制哪些已启用的伙伴对「{child.name}」可见，并查看当前关系阶段或单独重置该孩子的聊天记忆。
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {resetNotice && (
            <div className="flex items-center justify-between gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300">
              <div className="flex items-center gap-2">
                <Check className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                <span>{resetNotice}</span>
              </div>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setResetNotice(null)}
                className="h-7 px-2 text-xs text-emerald-700 hover:bg-emerald-100 dark:text-emerald-300 dark:hover:bg-emerald-500/20"
              >
                知道了
              </Button>
            </div>
          )}

          {characters.length === 0 ? (
            <p className="py-4 text-center text-sm text-slate-400">
              角色工坊里还没有伙伴，请先前往「家庭与系统 → 角色工坊」创建。
            </p>
          ) : (
            <div className="divide-y divide-slate-100 rounded-2xl border border-slate-200/80 bg-white dark:divide-slate-800 dark:border-slate-700/80 dark:bg-slate-800/80">
              {characters.map((ch) => {
                const stage =
                  RELATIONSHIP_STAGE_META[ch.relationshipStage] ??
                  RELATIONSHIP_STAGE_META.first_meet;
                return (
                  <div
                    key={ch.id}
                    className={`flex flex-wrap items-center justify-between gap-3 px-4 py-3 ${
                      !ch.isActive ? 'opacity-60' : ''
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <span
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-sm font-extrabold text-white shadow-2xs"
                        style={{ backgroundColor: ch.lore.themeColor }}
                      >
                        {ch.name.slice(0, 1)}
                      </span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="truncate text-sm font-bold text-slate-900 dark:text-slate-100">
                            {ch.name}
                          </span>
                          {!ch.isActive && (
                            <Badge variant="outline" className="text-[10px]">
                              全局已停用
                            </Badge>
                          )}
                          <Badge
                            variant="outline"
                            className={`text-[11px] font-medium ${stage.className}`}
                          >
                            {stage.label}
                            {ch.sessionCount > 0 ? ` · ${ch.sessionCount}次对话` : ''}
                          </Badge>
                        </div>
                        <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                          {ch.visibleForChild
                            ? `对「${child.name}」可见`
                            : `已对「${child.name}」隐藏`}
                        </p>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-3">
                      <div className="flex items-center gap-2">
                        <span className="text-xs text-slate-500 dark:text-slate-400">可见</span>
                        <SwitchPrimitive.Root
                          checked={ch.visibleForChild}
                          disabled={togglingCharId === ch.id}
                          onCheckedChange={(checked) => void handleToggleVisibility(ch, checked)}
                          aria-label={`切换 ${ch.name} 对 ${child.name} 的可见性`}
                          className="relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent bg-slate-200 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:bg-emerald-500 dark:bg-slate-700"
                        >
                          <SwitchPrimitive.Thumb className="pointer-events-none block h-4 w-4 rounded-full bg-white shadow-sm ring-0 transition-transform data-[state=checked]:translate-x-4 data-[state=unchecked]:translate-x-0" />
                        </SwitchPrimitive.Root>
                      </div>

                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-8 text-xs text-amber-700 hover:bg-amber-50 hover:text-amber-800 dark:text-amber-400 dark:hover:bg-amber-500/15 dark:hover:text-amber-300"
                        onClick={() => {
                          setResetError(null);
                          setResetTarget(ch);
                        }}
                      >
                        <Eraser className="h-3.5 w-3.5" />
                        重置记忆
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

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
            <DialogTitle className="flex items-center gap-2 text-amber-700 dark:text-amber-400">
              <Eraser className="h-5 w-5" />
              重置「{child.name}」与「{resetTarget?.name}」的聊天记忆？
            </DialogTitle>
            <DialogDescription>
              此操作无法撤销，仅影响「{child.name}」的数据（不影响其他孩子）。重置后该角色将立即回到「初见模式」：
            </DialogDescription>
          </DialogHeader>

          <ul className="list-disc space-y-1.5 rounded-2xl border border-amber-200 bg-amber-50/70 px-6 py-3 text-xs text-slate-700 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-slate-200">
            <li>该孩子与该角色的专属记忆、昵称称呼、对话次数与关系阶段（恢复为「初见」）</li>
            <li>该角色名下的全部历史聊天会话、对话内容及关联安全告警</li>
            <li>该角色名下保存的探索卡片与悄悄话互动进度日志</li>
          </ul>

          {resetError && (
            <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-500/35 dark:bg-rose-500/15 dark:text-rose-300">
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

      {/* Delete Child Confirmation Dialog */}
      <Dialog
        open={deleteChildOpen}
        onOpenChange={(open) => {
          if (!deletingChild) setDeleteChildOpen(open);
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-rose-600 dark:text-rose-400">
              <Trash2 className="h-5 w-5" />
              永久删除「{child.name}」的档案？
            </DialogTitle>
            <DialogDescription>
              此操作不可撤销，将级联删除该孩子的全部角色记忆、历史会话、探索卡片、悄悄话、管理者对话记录、告警与每日时长数据。
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <label className="block space-y-1.5 text-sm font-medium">
              <span>
                请输入孩子名字 <strong className="text-rose-600 dark:text-rose-400">{child.name}</strong> 以确认删除：
              </span>
              <Input
                value={deleteChildConfirmText}
                onChange={(e) => setDeleteChildConfirmText(e.target.value)}
                placeholder={child.name}
              />
            </label>
            {deleteChildError && (
              <p className="text-xs font-medium text-rose-600 dark:text-rose-400">{deleteChildError}</p>
            )}
            <div className="flex justify-end gap-2 pt-1">
              <Button
                type="button"
                variant="outline"
                disabled={deletingChild}
                onClick={() => setDeleteChildOpen(false)}
              >
                取消
              </Button>
              <Button
                type="button"
                disabled={deletingChild || deleteChildConfirmText.trim() !== child.name.trim()}
                onClick={() => void handleConfirmDeleteChild()}
                className="bg-rose-600 text-white hover:bg-rose-700"
              >
                {deletingChild ? '删除中...' : '确认永久删除'}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

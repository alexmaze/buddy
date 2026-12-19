import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { ChildProfileDTO } from '@buddy/shared';
import { ArrowLeftRight, Check, Lock, MessageCircle, Sparkles } from 'lucide-react';
import { CharacterAvatar } from '@/components/CharacterAvatar';
import { ChildAvatarBadge } from '@/components/ChildAvatarBadge';
import { ChildPinDialog } from '@/components/ChildPinDialog';
import { PwaInstallBanner } from '@/components/PwaInstallPrompt';
import { ThemeCycleButton } from '@/components/ThemeToggle';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useChildRoster } from '@/contexts/ChildRosterContext';
import { useTheme } from '@/contexts/ThemeContext';

export function BuddyHubPage() {
  const navigate = useNavigate();
  const { isDark } = useTheme();
  const {
    childrenList,
    child,
    needsChildSelection,
    characters,
    loading,
    switchingChild,
    error,
    refresh,
    selectChild,
  } = useChildRoster();

  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [pinTarget, setPinTarget] = useState<ChildProfileDTO | null>(null);

  const handleRequestSelectChild = (target: ChildProfileDTO) => {
    if (child && target.id === child.id) {
      setSwitcherOpen(false);
      return;
    }
    setSwitcherOpen(false);
    if (target.hasPin) {
      setPinTarget(target);
      return;
    }
    void selectChild(target.id);
  };

  const handlePinVerified = (childId: string) => {
    setPinTarget(null);
    void selectChild(childId);
  };

  if (loading || switchingChild) {
    return (
      <div className="bg-buddy-hub flex min-h-dvh items-center justify-center px-4 text-sm font-medium text-slate-500 dark:text-slate-400">
        {switchingChild ? '正在进入小小世界...' : '好朋友们正在赶来...'}
      </div>
    );
  }

  if (error) {
    return (
      <div className="bg-buddy-hub flex min-h-dvh flex-col items-center justify-center gap-4 px-4 text-center">
        <p className="text-sm font-medium text-rose-500 dark:text-rose-400">{error}</p>
        <button
          type="button"
          onClick={() => void refresh()}
          className="rounded-full bg-gradient-to-b from-amber-400 to-amber-500 px-6 py-2.5 text-sm font-bold text-slate-900 shadow-md shadow-amber-400/30 transition-all active:scale-95 cursor-pointer"
        >
          再试一次
        </button>
      </div>
    );
  }

  // A protected profile needs verification even on single-child devices.
  if (needsChildSelection) {
    return (
      <div className="bg-buddy-hub relative flex min-h-dvh w-full flex-col items-center justify-center overflow-x-hidden px-4 py-10 sm:px-6">
        <div className="fixed right-4 top-4 z-20 flex items-center gap-3 sm:right-6 sm:top-6">
          <button type="button" onClick={() => navigate('/parent')} className="rounded-full bg-white/80 px-4 py-2 text-sm font-semibold text-slate-700 shadow-sm">家长入口</button>
          <ThemeCycleButton />
        </div>
        <div className="mx-auto flex w-full max-w-3xl flex-col items-center gap-8">
          <header className="flex flex-col items-center gap-2.5 text-center">
            <div className="inline-flex items-center gap-1.5 rounded-full border border-white/90 bg-white/85 px-3.5 py-1 text-xs font-bold text-amber-700 shadow-xs backdrop-blur-md dark:border-slate-700/80 dark:bg-slate-800/85 dark:text-amber-300">
              <Sparkles className="h-3.5 w-3.5 text-amber-500 dark:text-amber-400" />
              小小世界
            </div>
            <h1 className="text-2xl font-extrabold tracking-tight text-slate-900 dark:text-slate-100 sm:text-3xl">
              今天是谁来玩？
            </h1>
            <p className="max-w-md text-sm text-slate-500 dark:text-slate-400">
              点一下自己的头像，进入专属的好朋友空间吧
            </p>
          </header>

          <section className="grid w-full grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-3">
            {childrenList.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => handleRequestSelectChild(c)}
                className="group relative flex flex-col items-center gap-4 overflow-hidden rounded-3xl border border-white/90 bg-white/80 p-6 text-center shadow-[0_8px_30px_rgb(15,23,42,0.05)] backdrop-blur-md transition-all duration-200 hover:-translate-y-1 hover:shadow-[0_14px_34px_rgb(15,23,42,0.09)] active:scale-[0.98] dark:border-slate-700/70 dark:shadow-[0_10px_32px_rgb(0,0,0,0.35)] dark:hover:shadow-[0_16px_38px_rgb(0,0,0,0.5)] cursor-pointer"
                style={{
                  background: isDark
                    ? `radial-gradient(circle at 50% 18%, ${c.themeColor}22 0%, rgba(22,30,46,0.88) 65%)`
                    : `radial-gradient(circle at 50% 18%, ${c.themeColor}1C 0%, rgba(255,255,255,0.88) 65%)`,
                }}
              >
                {c.hasPin && (
                  <span
                    className="absolute right-4 top-4 inline-flex items-center gap-1 rounded-full border border-white/90 bg-white/85 px-2.5 py-0.5 text-[11px] font-semibold text-slate-600 shadow-2xs backdrop-blur-xs dark:border-slate-700/80 dark:bg-slate-800/85 dark:text-slate-300"
                    title="需要输入 4 位 PIN 码"
                  >
                    <Lock className="h-3 w-3 text-slate-400" />
                    PIN
                  </span>
                )}

                <div className="relative flex flex-col items-center pt-1">
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute -inset-3 rounded-full blur-xl opacity-60 transition-opacity group-hover:opacity-90"
                    style={{ backgroundColor: `${c.themeColor}28` }}
                  />
                  <ChildAvatarBadge avatar={c.avatar} themeColor={c.themeColor} size="lg" />
                  <div
                    className="relative z-10 -mt-3 inline-flex max-w-[160px] items-center gap-1.5 rounded-full border bg-white/95 px-3.5 py-1 shadow-[0_4px_14px_rgba(15,23,42,0.08)] backdrop-blur-md dark:bg-slate-900/95 dark:shadow-[0_4px_14px_rgba(0,0,0,0.4)]"
                    style={{ borderColor: `${c.themeColor}55` }}
                  >
                    <span
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{
                        backgroundColor: c.themeColor,
                        boxShadow: `0 0 6px ${c.themeColor}88`,
                      }}
                      aria-hidden="true"
                    />
                    <span className="truncate text-sm font-extrabold text-slate-800 dark:text-slate-100">{c.name}</span>
                  </div>
                </div>

                <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  {c.hasPin ? '输入专属 PIN 进入' : '点击进入我的空间'}
                </p>
              </button>
            ))}
          </section>
        </div>

        <ChildPinDialog
          childProfile={pinTarget}
          open={Boolean(pinTarget)}
          onOpenChange={(open) => {
            if (!open) setPinTarget(null);
          }}
          onVerified={handlePinVerified}
        />
      </div>
    );
  }

  return (
    <div className="bg-buddy-hub min-h-dvh w-full overflow-x-hidden px-4 py-5 sm:px-6 sm:py-9">
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-6 sm:gap-8">
        {/* Top bar: optional child switcher (left) + theme toggle (right) */}
        <div className="flex items-center justify-between gap-2">
          {childrenList.length > 1 && child && (
            <button
              type="button"
              onClick={() => setSwitcherOpen(true)}
              className="inline-flex items-center gap-2 rounded-full border border-white/90 bg-white/85 py-1.5 pl-2 pr-3 text-xs font-bold text-slate-700 shadow-xs backdrop-blur-md transition-all hover:bg-white active:scale-95 dark:border-slate-700/80 dark:bg-slate-800/85 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
            >
              <ChildAvatarBadge avatar={child.avatar} themeColor={child.themeColor} size="xs" />
              <span>{child.name}</span>
              <span className="inline-flex items-center gap-1 rounded-full bg-slate-900 px-2.5 py-0.5 text-[11px] font-semibold text-white dark:bg-amber-400 dark:text-slate-950">
                <ArrowLeftRight className="h-3 w-3" />
                切换
              </span>
            </button>
          )}
          <ThemeCycleButton className="ml-auto" />
        </div>

        {/* Welcome Header */}
        <header className="flex flex-col items-center gap-2 text-center">
          <div className="inline-flex items-center gap-1.5 rounded-full border border-white/90 bg-white/85 px-3.5 py-1 text-xs font-bold text-amber-700 shadow-xs backdrop-blur-md dark:border-slate-700/80 dark:bg-slate-800/85 dark:text-amber-300">
            <Sparkles className="h-3.5 w-3.5 text-amber-500 dark:text-amber-400" />
            {child ? `${child.name}的小小世界` : '小小世界'}
          </div>
          <h1 className="text-2xl font-extrabold tracking-tight text-slate-900 dark:text-slate-100 sm:text-3xl">
            {child ? `${child.name}，今天想去找谁玩？` : '今天想去找哪位好朋友玩？'}
          </h1>
          <p className="max-w-md text-sm text-slate-500 dark:text-slate-400">
            点一下想见的好朋友，开启你们的专属时光吧
          </p>
        </header>

        <PwaInstallBanner className="mx-auto w-full max-w-2xl" />

        {/* Character Cards Grid */}
        {characters.length === 0 ? (
          <div className="rounded-3xl border border-dashed border-amber-200 bg-white/80 p-10 text-center text-sm text-slate-500 backdrop-blur-md dark:border-amber-500/30 dark:bg-slate-900/70 dark:text-slate-400">
            小小世界里暂时还没有好朋友入住哦～
          </div>
        ) : (
          <section className="grid w-full grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {characters.map((ch) => (
              <button
                key={ch.id}
                type="button"
                onClick={() => navigate(`/chat/${encodeURIComponent(ch.slug)}`)}
                className="group relative flex w-full flex-col items-center gap-3.5 overflow-hidden rounded-3xl border border-white/90 bg-white/80 p-5 text-center shadow-[0_8px_30px_rgb(15,23,42,0.05)] backdrop-blur-md transition-all duration-200 hover:-translate-y-1 hover:shadow-[0_14px_34px_rgb(15,23,42,0.09)] active:scale-[0.98] dark:border-slate-700/70 dark:shadow-[0_10px_32px_rgb(0,0,0,0.35)] dark:hover:shadow-[0_16px_38px_rgb(0,0,0,0.5)] cursor-pointer"
                style={{
                  background: isDark
                    ? `radial-gradient(circle at 50% 16%, ${ch.lore.themeColor}22 0%, rgba(22,30,46,0.88) 65%)`
                    : `radial-gradient(circle at 50% 16%, ${ch.lore.themeColor}1C 0%, rgba(255,255,255,0.88) 65%)`,
                }}
              >
                {!ch.hasMet && (
                  <span className="absolute right-4 top-4 rounded-full bg-gradient-to-b from-amber-300 to-amber-400 px-2.5 py-0.5 text-[11px] font-bold text-slate-900 shadow-xs">
                    初见
                  </span>
                )}

                {/* Avatar + Anchored Floating Nameplate */}
                <div className="relative flex flex-col items-center pt-1">
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute -inset-3 rounded-full blur-xl opacity-55 transition-opacity group-hover:opacity-85"
                    style={{ backgroundColor: `${ch.lore.themeColor}2A` }}
                  />
                  <CharacterAvatar
                    slug={ch.slug}
                    name={ch.name}
                    expression="idle"
                    phase="idle"
                    themeColor={ch.lore.themeColor}
                    imageUrl={ch.expressions.idle}
                    size="md"
                  />
                  <div
                    className="relative z-10 -mt-3 inline-flex max-w-[170px] items-center gap-1.5 rounded-full border bg-white/95 px-3.5 py-1 shadow-[0_4px_14px_rgba(15,23,42,0.08)] backdrop-blur-md dark:bg-slate-900/95 dark:shadow-[0_4px_14px_rgba(0,0,0,0.4)]"
                    style={{ borderColor: `${ch.lore.themeColor}55` }}
                  >
                    <span
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{
                        backgroundColor: ch.lore.themeColor,
                        boxShadow: `0 0 6px ${ch.lore.themeColor}88`,
                      }}
                      aria-hidden="true"
                    />
                    <h2 className="truncate text-sm font-extrabold tracking-wide text-slate-800 dark:text-slate-100">
                      {ch.name}
                    </h2>
                  </div>
                </div>

                <p className="line-clamp-2 w-full min-w-0 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                  {ch.todayStatus || ch.lore.identity}
                </p>

                {ch.lore.personality.length > 0 && (
                  <div className="flex flex-wrap items-center justify-center gap-1.5">
                    {ch.lore.personality.slice(0, 3).map((tag) => (
                      <Badge
                        key={tag}
                        variant="secondary"
                        className="border border-white/80 bg-white/80 px-2.5 py-0.5 text-[11px] font-medium text-slate-600 shadow-2xs dark:border-slate-700/80 dark:bg-slate-800/80 dark:text-slate-300"
                      >
                        {tag}
                      </Badge>
                    ))}
                  </div>
                )}

                <div
                  className="mt-auto inline-flex items-center gap-1.5 rounded-full px-5 py-2 text-xs font-bold text-white shadow-md transition-transform group-hover:scale-105"
                  style={{
                    backgroundColor: ch.lore.themeColor,
                    boxShadow: `0 8px 18px -6px ${ch.lore.themeColor}88`,
                  }}
                >
                  <MessageCircle className="h-3.5 w-3.5" />
                  去找 {ch.name}
                </div>
              </button>
            ))}
          </section>
        )}
      </div>

      {/* Switch Child Dialog */}
      <Dialog open={switcherOpen} onOpenChange={setSwitcherOpen}>
        <DialogContent className="max-w-md rounded-3xl">
          <DialogHeader>
            <DialogTitle>切换使用者</DialogTitle>
            <DialogDescription>
              选择要切换的小朋友，设置了 PIN 码的档案需要验证后进入。
            </DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-1 gap-2.5 pt-2 sm:grid-cols-2">
            {childrenList.map((c) => {
              const isCurrent = child?.id === c.id;
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => handleRequestSelectChild(c)}
                  className="flex items-center gap-3 rounded-2xl border p-3 text-left transition-all hover:shadow-xs active:scale-[0.98] cursor-pointer"
                  style={{
                    borderColor: isCurrent ? c.themeColor : `${c.themeColor}44`,
                    backgroundColor: isCurrent
                      ? `${c.themeColor}1F`
                      : isDark
                        ? 'rgba(30,41,59,0.85)'
                        : 'rgba(255,255,255,0.9)',
                  }}
                >
                  <ChildAvatarBadge avatar={c.avatar} themeColor={c.themeColor} size="md" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-sm font-bold text-slate-900 dark:text-slate-100">{c.name}</span>
                      {isCurrent && <Check className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />}
                    </div>
                    <div className="mt-0.5 flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400">
                      {isCurrent ? (
                        '当前使用中'
                      ) : c.hasPin ? (
                        <>
                          <Lock className="h-3 w-3" />
                          需要 PIN 码
                        </>
                      ) : (
                        '点击切换'
                      )}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </DialogContent>
      </Dialog>

      <ChildPinDialog
        childProfile={pinTarget}
        open={Boolean(pinTarget)}
        onOpenChange={(open) => {
          if (!open) setPinTarget(null);
        }}
        onVerified={handlePinVerified}
      />
    </div>
  );
}

import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { ChildProfileDTO } from '@buddy/shared';
import { ArrowLeftRight, Check, Lock, MessageCircle, Sparkles } from 'lucide-react';
import { CharacterAvatar } from '@/components/CharacterAvatar';
import { ChildAvatarBadge } from '@/components/ChildAvatarBadge';
import { ChildPinDialog } from '@/components/ChildPinDialog';
import { PwaInstallBanner } from '@/components/PwaInstallPrompt';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useChildRoster } from '@/contexts/ChildRosterContext';

export function BuddyHubPage() {
  const navigate = useNavigate();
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
      <div className="flex min-h-dvh items-center justify-center bg-[#FFFDF7] px-4 text-slate-500">
        {switchingChild ? '正在进入小小世界...' : '好朋友们正在赶来...'}
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center gap-3 bg-[#FFFDF7] px-4 text-center">
        <p className="text-sm text-rose-500">{error}</p>
        <button
          type="button"
          onClick={() => void refresh()}
          className="rounded-full bg-amber-400 px-5 py-2 text-sm font-bold text-slate-900 shadow-sm hover:bg-amber-500 cursor-pointer"
        >
          再试一次
        </button>
      </div>
    );
  }

  // First-time picker when there are multiple children and none is selected on this device
  if (needsChildSelection) {
    return (
      <div
        className="flex min-h-dvh w-full flex-col items-center justify-center overflow-x-hidden px-4 py-10 sm:px-6"
        style={{
          background:
            'radial-gradient(circle at 20% 0%, #FEF3C755 0%, transparent 48%), radial-gradient(circle at 85% 15%, #E0F2FE66 0%, transparent 48%), #FFFDF7',
        }}
      >
        <div className="mx-auto flex w-full max-w-3xl flex-col items-center gap-8">
          <header className="flex flex-col items-center gap-2 text-center">
            <div className="inline-flex items-center gap-1.5 rounded-full bg-amber-100/80 px-3.5 py-1 text-xs font-bold text-amber-800">
              <Sparkles className="h-3.5 w-3.5 text-amber-500" />
              小小世界
            </div>
            <h1 className="text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl">
              今天是谁来玩？
            </h1>
            <p className="max-w-md text-sm text-slate-500">
              点一下自己的头像，进入专属的好朋友空间吧
            </p>
          </header>

          <section className="grid w-full grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-3">
            {childrenList.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => handleRequestSelectChild(c)}
                className="group relative flex flex-col items-center gap-3.5 rounded-3xl border bg-white/95 p-6 text-center shadow-sm transition-all duration-200 hover:-translate-y-1 hover:shadow-md active:scale-[0.98] cursor-pointer"
                style={{
                  borderColor: `${c.themeColor}44`,
                  background: `linear-gradient(170deg, #FFFFFF 45%, ${c.themeColor}14 100%)`,
                }}
              >
                {c.hasPin && (
                  <span
                    className="absolute right-4 top-4 inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600"
                    title="需要输入 4 位 PIN 码"
                  >
                    <Lock className="h-3 w-3" />
                    PIN
                  </span>
                )}
                <ChildAvatarBadge avatar={c.avatar} themeColor={c.themeColor} size="lg" />
                <div className="space-y-1">
                  <h2 className="text-xl font-extrabold text-slate-900">{c.name}</h2>
                  <p className="text-xs text-slate-500">
                    {c.hasPin ? '输入专属 PIN 进入' : '点击进入'}
                  </p>
                </div>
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
    <div
      className="min-h-dvh w-full overflow-x-hidden px-4 py-6 sm:px-6 sm:py-10"
      style={{
        background:
          'radial-gradient(circle at 20% 0%, #FEF3C744 0%, transparent 45%), radial-gradient(circle at 85% 15%, #E0F2FE55 0%, transparent 45%), #FFFDF7',
      }}
    >
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-6 sm:gap-8">
        {/* Top bar child switcher (only shown when multiple children exist) */}
        {childrenList.length > 1 && child && (
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => setSwitcherOpen(true)}
              className="inline-flex items-center gap-2 rounded-full border border-amber-200/80 bg-white/90 py-1.5 pl-2 pr-3.5 text-xs font-bold text-slate-700 shadow-2xs transition hover:border-amber-300 hover:bg-white cursor-pointer"
            >
              <ChildAvatarBadge avatar={child.avatar} themeColor={child.themeColor} size="xs" />
              <span>{child.name}</span>
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-700">
                <ArrowLeftRight className="h-3 w-3" />
                切换
              </span>
            </button>
          </div>
        )}

        {/* Welcome Header */}
        <header className="flex flex-col items-center gap-2 text-center">
          <div className="inline-flex items-center gap-1.5 rounded-full bg-amber-100/80 px-3.5 py-1 text-xs font-bold text-amber-800">
            <Sparkles className="h-3.5 w-3.5 text-amber-500" />
            {child ? `${child.name}的小小世界` : '小小世界'}
          </div>
          <h1 className="text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl">
            {child ? `${child.name}，今天想去找谁玩？` : '今天想去找哪位好朋友玩？'}
          </h1>
          <p className="max-w-md text-sm text-slate-500">
            点一下想见的好朋友，开启你们的专属时光吧
          </p>
        </header>

        <PwaInstallBanner className="mx-auto w-full max-w-2xl" />

        {/* Character Cards Grid */}
        {characters.length === 0 ? (
          <div className="rounded-3xl border border-dashed border-amber-200 bg-white/80 p-10 text-center text-sm text-slate-500">
            小小世界里暂时还没有好朋友入住哦～
          </div>
        ) : (
          <section className="grid w-full grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {characters.map((ch) => (
              <button
                key={ch.id}
                type="button"
                onClick={() => navigate(`/chat/${encodeURIComponent(ch.slug)}`)}
                className="group relative flex w-full flex-col items-center gap-3 rounded-3xl border border-white/90 bg-white/90 p-5 text-center shadow-sm transition-all duration-200 hover:-translate-y-1 hover:shadow-md active:scale-[0.98] cursor-pointer"
                style={{
                  background: `linear-gradient(170deg, #FFFFFF 45%, ${ch.lore.themeColor}14 100%)`,
                  borderColor: `${ch.lore.themeColor}33`,
                }}
              >
                {!ch.hasMet && (
                  <span className="absolute right-4 top-4 rounded-full bg-amber-300 px-2.5 py-0.5 text-[11px] font-bold text-slate-900 shadow-2xs">
                    初见
                  </span>
                )}

                <CharacterAvatar
                  slug={ch.slug}
                  name={ch.name}
                  expression="idle"
                  phase="idle"
                  themeColor={ch.lore.themeColor}
                  imageUrl={ch.expressions.idle}
                  size="md"
                />

                <div className="w-full min-w-0 space-y-1.5">
                  <h2 className="truncate text-lg font-extrabold text-slate-900">{ch.name}</h2>
                  <p className="line-clamp-2 text-xs leading-relaxed text-slate-500">
                    {ch.todayStatus || ch.lore.identity}
                  </p>
                </div>

                {ch.lore.personality.length > 0 && (
                  <div className="flex flex-wrap items-center justify-center gap-1.5">
                    {ch.lore.personality.slice(0, 3).map((tag) => (
                      <Badge
                        key={tag}
                        variant="secondary"
                        className="bg-white/85 px-2.5 py-0.5 text-[11px] font-medium text-slate-600"
                      >
                        {tag}
                      </Badge>
                    ))}
                  </div>
                )}

                <div
                  className="mt-auto inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-bold text-white shadow-2xs transition-transform group-hover:scale-105"
                  style={{ backgroundColor: ch.lore.themeColor }}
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
        <DialogContent className="max-w-md">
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
                  className="flex items-center gap-3 rounded-2xl border p-3 text-left transition hover:shadow-xs cursor-pointer"
                  style={{
                    borderColor: isCurrent ? c.themeColor : `${c.themeColor}44`,
                    backgroundColor: isCurrent ? `${c.themeColor}14` : '#FFFFFF',
                  }}
                >
                  <ChildAvatarBadge avatar={c.avatar} themeColor={c.themeColor} size="md" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-sm font-bold text-slate-900">{c.name}</span>
                      {isCurrent && <Check className="h-4 w-4 shrink-0 text-emerald-600" />}
                    </div>
                    <div className="mt-0.5 flex items-center gap-1 text-[11px] text-slate-500">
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

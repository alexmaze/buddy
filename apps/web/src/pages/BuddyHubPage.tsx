import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { getInvitation, type ChildProfileDTO } from '@buddy/shared';
import {
  ArrowLeftRight,
  Check,
  Lock,
  CloudSun,
  Search,
  Rocket,
  Sparkles,
  ArrowRight,
} from 'lucide-react';
import { CharacterAvatar } from '@/components/CharacterAvatar';
import { ChildAvatarBadge } from '@/components/ChildAvatarBadge';
import { ChildPinDialog } from '@/components/ChildPinDialog';
import { PwaInstallBanner } from '@/components/PwaInstallPrompt';
import { ThemeCycleButton } from '@/components/ThemeToggle';
import { PartnerTools, sceneStyle } from '@/components/PartnerTools';
import { BuddyBrand, BuddyWelcome } from '@/components/BuddyBrand';
import { Button } from '@/components/ui/button';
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

  // The shell keeps the roster mounted across chat routes. Refresh once on
  // return so a consumed preview cannot be clicked again, including via Back.
  const [returning, setReturning] = useState(!loading && !!child);
  useEffect(() => {
    if (returning) void refresh().finally(() => setReturning(false));
  }, [returning, refresh]);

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

  if (loading || switchingChild || returning) {
    return <BuddyWelcome>{switchingChild ? '正在进入小小世界…' : '好朋友们正在赶来…'}</BuddyWelcome>;
  }
  if (error) {
    return (
      <BuddyWelcome loading={false}>
        {error}
        <Button className="mx-auto mt-5 flex" onClick={() => void refresh()}>
          再试一次
        </Button>
      </BuddyWelcome>
    );
  }

  if (needsChildSelection) {
    return (
      <div className="buddy-hub buddy-surface">
        <header className="buddy-bar">
          <BuddyBrand />
          <div className="flex items-center gap-2">
            <button type="button" className="buddy-pill" onClick={() => navigate('/parent')}>
              <Lock size={16} />
              家长入口
            </button>
            <ThemeCycleButton />
          </div>
        </header>
        <main className="buddy-home">
          <h1>
            今天是谁来玩？
            <Sparkles aria-hidden="true" />
          </h1>
          <section className="partner-grid">
            {childrenList.map((c) => (
              <button
                key={c.id}
                className="partner-card profile-choice"
                type="button"
                style={
                  {
                    '--top': c.themeColor,
                    '--tint': `color-mix(in srgb,${c.themeColor} 17%,white)`,
                    '--ink': '#283452',
                  } as React.CSSProperties
                }
                onClick={() => handleRequestSelectChild(c)}
              >
                <span className="scene scene-custom">
                  <ChildAvatarBadge
                    avatar={c.avatar}
                    themeColor={c.themeColor}
                    size="lg"
                    className="profile-picture"
                  />
                </span>
                <strong>{c.name}</strong>
                <span className="invite">{c.hasPin ? '输入专属 PIN 进入' : '点一下自己的头像吧'}</span>
                <span className="enter">
                  {c.hasPin && <Lock size={16} />}进入我的空间
                  <ArrowRight size={18} />
                </span>
              </button>
            ))}
          </section>
        </main>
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
    <div className="buddy-hub buddy-surface">
      <header className="buddy-bar">
        {childrenList.length > 1 && child ? (
          <button
            className="buddy-pill"
            type="button"
            onClick={() => setSwitcherOpen(true)}
            aria-label="切换孩子"
          >
            <ChildAvatarBadge avatar={child.avatar} themeColor={child.themeColor} size="xs" />
            <span className="max-w-20 truncate">{child.name}</span>
            <ArrowLeftRight size={17} />
          </button>
        ) : (
          <BuddyBrand />
        )}
        <PartnerTools />
      </header>
      <main className="buddy-home">
        <h1>
          {child?.name}，今天想找谁玩？
          <Sparkles aria-hidden="true" />
        </h1>
        {characters.length === 0 ? (
          <p className="mt-16">还没有伙伴入住，请家长到设置里添加吧。</p>
        ) : (
          <section className="partner-grid">
            {characters.map((ch) => {
              const theme = getInvitation(ch.slug, ch.lore);
              const invite = ch.invitation ?? theme;
              const Icon = { cloud: CloudSun, tracks: Search, space: Rocket, custom: Sparkles }[
                theme.scene
              ];
              return (
                <button
                  key={ch.id}
                  className="partner-card"
                  type="button"
                  style={sceneStyle(ch)}
                  onClick={() => navigate('/chat/' + encodeURIComponent(ch.slug))}
                >
                  <span className={'scene scene-' + theme.scene}>
                    <CharacterAvatar
                      slug={ch.slug}
                      name={ch.name}
                      expression="idle"
                      phase="idle"
                      themeColor={ch.lore.themeColor}
                      imageUrl={ch.expressions.idle}
                      size="md"
                    />
                    <span className="topic">
                      <Icon />
                    </span>
                  </span>
                  <strong>{ch.name}</strong>
                  <span className="invite">{invite.question}</span>
                  <span className="enter">
                    {invite.action}
                    <ArrowRight size={20} />
                  </span>
                </button>
              );
            })}
          </section>
        )}
        <PwaInstallBanner className="mx-auto w-full max-w-2xl" />
      </main>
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
                    backgroundColor: isCurrent ? `${c.themeColor}1F` : 'var(--paper)',
                  }}
                >
                  <ChildAvatarBadge avatar={c.avatar} themeColor={c.themeColor} size="md" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-sm font-bold text-slate-900 dark:text-slate-100">
                        {c.name}
                      </span>
                      {isCurrent && (
                        <Check className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                      )}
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

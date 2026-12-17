import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import type { SubtitleMode } from '@buddy/shared';
import {
  ArrowLeft,
  BookOpen,
  Hand,
  Keyboard,
  Mic,
  MicOff,
  Moon,
  Palette,
  Send,
  Sparkles,
  Subtitles,
} from 'lucide-react';
import { CharacterAvatar } from '@/components/CharacterAvatar';
import { PinInputDialog } from '@/components/PinInputDialog';
import { PinyinSubtitle } from '@/components/PinyinSubtitle';
import { ScienceCanvas } from '@/components/ScienceCanvas';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useChildRoster } from '@/contexts/ChildRosterContext';
import { useVoiceSession } from '@/hooks/useVoiceSession';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';

const SUBTITLE_LABELS: Record<SubtitleMode, string> = {
  pinyin: '带拼音',
  hanzi: '纯汉字',
  hidden: '隐字幕',
};

const NEXT_SUBTITLE_MODE: Record<SubtitleMode, SubtitleMode> = {
  pinyin: 'hanzi',
  hanzi: 'hidden',
  hidden: 'pinyin',
};

export function ChildChatPage() {
  const { slug } = useParams<{ slug: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const { child, characters, loading, refresh, updateSubtitleMode } = useChildRoster();

  const [showTextBar, setShowTextBar] = useState(false);
  const [draftText, setDraftText] = useState('');
  const [extendDialogOpen, setExtendDialogOpen] = useState(false);

  const activeChar =
    characters.find((c) => c.slug === slug) ??
    characters.find((c) => c.id === slug) ??
    null;

  // Redirect back to Buddy Hub if no child is selected or slug is invalid/hidden
  useEffect(() => {
    if (!loading && (!child || (characters.length > 0 && !activeChar))) {
      navigate('/', { replace: true });
    }
  }, [loading, child, characters.length, activeChar, navigate]);

  const subtitleMode: SubtitleMode = child?.subtitleMode ?? 'pinyin';

  const session = useVoiceSession({
    childId: child?.id ?? null,
    characterId: activeChar?.id ?? null,
  });

  // Canvas fullscreen state synced with URL hash (#canvas-full) so mobile Back exits fullscreen first
  const isCanvasFullscreen = Boolean(session.canvas) && location.hash === '#canvas-full';

  // Clean up stale #canvas-full hash if canvas is dismissed
  useEffect(() => {
    if (!session.canvas && location.hash === '#canvas-full') {
      navigate(location.pathname, { replace: true });
    }
  }, [session.canvas, location.hash, location.pathname, navigate]);

  const handleToggleCanvasFullscreen = () => {
    if (isCanvasFullscreen) {
      navigate(-1);
    } else {
      navigate(`${location.pathname}#canvas-full`);
    }
  };

  const handleDismissCanvas = () => {
    session.dismissCanvas();
    if (location.hash === '#canvas-full') {
      navigate(-1);
    }
  };

  // Auto-scroll subtitle containers to bottom as streaming text arrives
  const subtitleScrollRef = useRef<HTMLDivElement | null>(null);
  const mobileCanvasSubtitleRef = useRef<HTMLDivElement | null>(null);
  const desktopCanvasSubtitleRef = useRef<HTMLDivElement | null>(null);
  const autoScrollEnabledRef = useRef(true);

  const handleSubtitleScroll = (el: HTMLDivElement) => {
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    autoScrollEnabledRef.current = distanceFromBottom < 36;
  };

  useEffect(() => {
    autoScrollEnabledRef.current = true;
  }, [activeChar?.id]);

  useEffect(() => {
    if (!autoScrollEnabledRef.current) return;
    const targets = [
      subtitleScrollRef.current,
      mobileCanvasSubtitleRef.current,
      desktopCanvasSubtitleRef.current,
    ];
    for (const el of targets) {
      if (el) {
        el.scrollTop = el.scrollHeight;
      }
    }
  }, [session.subtitleText, session.partialUserText, session.lastUserText, subtitleMode]);

  const handleCycleSubtitle = async () => {
    if (!child) return;
    const next = NEXT_SUBTITLE_MODE[subtitleMode];
    await updateSubtitleMode(next);
  };

  const handleSendText = (e: React.FormEvent) => {
    e.preventDefault();
    if (!draftText.trim()) return;
    autoScrollEnabledRef.current = true;
    session.sendTextInput(draftText);
    setDraftText('');
  };

  const handleExtendVerified = async (pinToken: string) => {
    setExtendDialogOpen(false);
    if (!child) return;
    await api.extendChildTime(pinToken, child.id, 15);
    await refresh();
    window.location.reload();
  };

  if (loading || !activeChar) {
    return (
      <div className="flex h-dvh items-center justify-center bg-[#FFFDF7] text-slate-500">
        正在前往好朋友的小天地...
      </div>
    );
  }

  const isBusySpeaking = session.phase === 'speaking' || session.phase === 'thinking';
  const isRecognizingUser = Boolean(session.partialUserText);
  const displayUserText = session.partialUserText || session.lastUserText;
  const showUserTranscript = subtitleMode !== 'hidden' && Boolean(displayUserText);

  const statusText = session.guardrailLocked
    ? `${activeChar.name} 已经去休息啦`
    : session.phase === 'listening'
      ? '正在认真听你说...'
      : session.phase === 'thinking'
        ? `${activeChar.name} ${session.toolStatus ?? '正在想点子...'}（轻触可打断）`
        : session.phase === 'speaking'
          ? `${activeChar.name} 正在说话（轻触可打断）`
          : session.connected
            ? `点下方按钮和 ${activeChar.name} 聊天`
            : session.reconnecting
              ? '网络重连中...'
              : '正在呼唤好朋友...';

  const avatarTapHandler = session.guardrailLocked
    ? undefined
    : isBusySpeaking
      ? session.triggerBargeIn
      : session.toggleListening;

  const primaryVoiceButton =
    session.inputMode === 'hold_to_talk' ? (
      <button
        type="button"
        disabled={session.guardrailLocked || !session.connected}
        onPointerDown={(e) => {
          e.preventDefault();
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            // ignore synthetic events
          }
          void session.startHoldToTalk();
        }}
        onPointerUp={() => {
          session.stopHoldToTalk();
        }}
        onPointerCancel={() => {
          session.stopHoldToTalk();
        }}
        className={cn(
          'flex h-13 w-full max-w-[280px] touch-none items-center justify-center gap-2 rounded-full px-6 text-base font-bold shadow-md transition-all active:scale-95 cursor-pointer select-none disabled:cursor-not-allowed disabled:opacity-50 sm:h-14 sm:w-auto sm:min-w-[210px] sm:px-7 sm:text-lg',
          session.micActive
            ? 'bg-emerald-500 text-white'
            : 'bg-amber-400 text-slate-900 hover:bg-amber-500',
        )}
      >
        <Mic className="h-5 w-5 sm:h-6 sm:w-6" />
        {session.guardrailLocked ? '休息时间到啦' : session.micActive ? '松开发送' : '按住说话'}
      </button>
    ) : (
      <button
        type="button"
        disabled={session.guardrailLocked || !session.connected}
        onClick={session.toggleListening}
        className={cn(
          'flex h-13 w-full max-w-[280px] items-center justify-center gap-2 rounded-full px-6 text-base font-bold shadow-md transition-all active:scale-95 cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 sm:h-14 sm:w-auto sm:min-w-[210px] sm:px-7 sm:text-lg',
          isBusySpeaking
            ? 'bg-rose-500 text-white hover:bg-rose-600'
            : session.micActive
              ? 'bg-emerald-500 text-white hover:bg-emerald-600'
              : 'bg-amber-400 text-slate-900 hover:bg-amber-500',
        )}
      >
        {session.guardrailLocked ? (
          <>
            <Moon className="h-5 w-5 sm:h-6 sm:w-6" />
            伙伴已休眠
          </>
        ) : isBusySpeaking ? (
          <>
            <Hand className="h-5 w-5 sm:h-6 sm:w-6" />
            轻触打断
          </>
        ) : session.micActive ? (
          <>
            <MicOff className="h-5 w-5 sm:h-6 sm:w-6" />
            说完点我发送
          </>
        ) : (
          <>
            <Mic className="h-5 w-5 sm:h-6 sm:w-6" />
            开始聊天
          </>
        )}
      </button>
    );

  return (
    <div
      className="flex h-dvh w-full max-w-full flex-col overflow-hidden transition-colors duration-500"
      style={{
        background: `linear-gradient(160deg, #FFFDF7 0%, ${activeChar.lore.themeColor}14 100%)`,
      }}
    >
      {/* Top Bar: Back to Hub + Current Buddy Name + Utility Controls (NO character switcher, NO parent entry) */}
      <header className="flex shrink-0 items-center justify-between gap-2 px-3 py-2.5 sm:px-6 sm:py-3">
        <div className="flex min-w-0 items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => navigate('/')}
            className="h-9 shrink-0 rounded-full bg-white/90 px-3 text-xs sm:text-sm"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>小小世界</span>
          </Button>
          <div className="hidden min-w-0 items-center gap-1.5 sm:flex">
            <span
              className="h-2.5 w-2.5 shrink-0 rounded-full"
              style={{ backgroundColor: activeChar.lore.themeColor }}
            />
            <span className="truncate text-sm font-bold text-slate-800">{activeChar.name}</span>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={handleCycleSubtitle}
            className="h-9 rounded-full bg-white/90 px-2.5 text-xs sm:px-3.5 sm:text-sm"
          >
            <Subtitles className="h-4 w-4" />
            <span>{SUBTITLE_LABELS[subtitleMode]}</span>
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => navigate(`/chat/${encodeURIComponent(activeChar.slug)}/archive`)}
            className="h-9 rounded-full bg-white/90 px-2.5 text-xs sm:px-3.5 sm:text-sm"
          >
            <BookOpen className="h-4 w-4" />
            <span>探索档案</span>
          </Button>
        </div>
      </header>

      {/* Main Stage (Locked to remaining viewport height, never causes page scroll) */}
      <main
        className={cn(
          'mx-auto flex min-h-0 w-full flex-1 flex-col items-center gap-2.5 px-3 py-1 sm:gap-4 sm:px-6 sm:py-2',
          session.canvas ? 'max-w-6xl' : 'max-w-3xl',
        )}
      >
        {session.guardrailNotice && (
          <div className="flex shrink-0 items-center gap-2 rounded-full bg-amber-100 px-3.5 py-1.5 text-xs font-semibold text-amber-900 shadow-xs sm:text-sm">
            <Moon className="h-4 w-4 shrink-0 text-amber-600" />
            <span className="truncate">{session.guardrailNotice}</span>
          </div>
        )}

        {session.canvas ? (
          <>
            {/* Mobile Canvas Layout: Compact top companion+subtitle strip + 70%+ interactive canvas */}
            <div className="flex min-h-0 w-full flex-1 flex-col gap-2.5 lg:hidden">
              <div className="flex shrink-0 items-start gap-2.5 rounded-2xl border border-white/85 bg-white/85 px-3 py-2 shadow-xs backdrop-blur-xs">
                <CharacterAvatar
                  slug={activeChar.slug}
                  name={activeChar.name}
                  expression={session.expression}
                  phase={session.phase}
                  themeColor={activeChar.lore.themeColor}
                  imageUrl={activeChar.expressions[session.expression]}
                  size="xs"
                  onTap={avatarTapHandler}
                />
                <div
                  ref={mobileCanvasSubtitleRef}
                  onScroll={(e) => handleSubtitleScroll(e.currentTarget)}
                  className="max-h-[4.5rem] min-w-0 flex-1 overflow-y-auto pr-1"
                >
                  {showUserTranscript && (
                    <p
                      className={cn(
                        'mb-0.5 text-[11px] font-medium',
                        isRecognizingUser ? 'text-emerald-600' : 'text-slate-400',
                      )}
                    >
                      你说：「{displayUserText}」
                    </p>
                  )}
                  <PinyinSubtitle
                    text={session.subtitleText || '点一点下面的互动科普图试试看！'}
                    mode={subtitleMode}
                    compact
                    align="left"
                  />
                </div>
              </div>

              <div className="min-h-0 w-full flex-1">
                <ScienceCanvas
                  canvas={session.canvas}
                  onSaveCard={session.saveCurrentCard}
                  onDismiss={handleDismissCanvas}
                  onRetryDraw={() => session.requestDraw(session.canvas?.title)}
                  fullscreen={isCanvasFullscreen}
                  onToggleFullscreen={handleToggleCanvasFullscreen}
                />
              </div>
            </div>

            {/* Desktop Canvas Layout: Left Companion+Scrolling Subtitles (260px) + Right Full Canvas */}
            <div className="hidden min-h-0 w-full flex-1 grid-cols-[260px_1fr] items-stretch gap-4 lg:grid">
              <div className="flex min-h-0 flex-col items-center gap-3 rounded-3xl border border-white/80 bg-white/80 p-4 shadow-sm backdrop-blur-xs">
                <div className="flex shrink-0 flex-col items-center gap-1.5">
                  <CharacterAvatar
                    slug={activeChar.slug}
                    name={activeChar.name}
                    expression={session.expression}
                    phase={session.phase}
                    themeColor={activeChar.lore.themeColor}
                    imageUrl={activeChar.expressions[session.expression]}
                    size="sm"
                    onTap={avatarTapHandler}
                  />
                  <span className="text-sm font-bold text-slate-700">{activeChar.name}</span>
                  <Badge variant="secondary" className="text-[11px]">
                    {session.phase === 'listening' && '正在听你说...'}
                    {session.phase === 'thinking' && '正在思考...'}
                    {session.phase === 'speaking' && '正在讲解（轻触打断）'}
                    {session.phase === 'idle' && '随时可以追问哦'}
                  </Badge>
                </div>

                <div
                  ref={desktopCanvasSubtitleRef}
                  onScroll={(e) => handleSubtitleScroll(e.currentTarget)}
                  className="min-h-0 w-full flex-1 overflow-y-auto rounded-2xl bg-amber-50/70 p-3 text-slate-700"
                >
                  {showUserTranscript && (
                    <p
                      className={cn(
                        'mb-2 flex items-center justify-center gap-1 text-center text-xs font-medium transition-colors',
                        isRecognizingUser ? 'text-emerald-600' : 'text-slate-400',
                      )}
                    >
                      {isRecognizingUser && (
                        <span
                          className="inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500"
                          aria-hidden="true"
                        />
                      )}
                      <span>你说：「{displayUserText}」</span>
                    </p>
                  )}
                  <PinyinSubtitle
                    text={session.subtitleText || '看右边的画布，点一点试试看！'}
                    mode={subtitleMode}
                    compact
                  />
                </div>
              </div>

              <div className="min-h-0 min-w-0 flex-1">
                <ScienceCanvas
                  canvas={session.canvas}
                  onSaveCard={session.saveCurrentCard}
                  onDismiss={handleDismissCanvas}
                  onRetryDraw={() => session.requestDraw(session.canvas?.title)}
                  fullscreen={isCanvasFullscreen}
                  onToggleFullscreen={handleToggleCanvasFullscreen}
                />
              </div>
            </div>
          </>
        ) : (
          /* Normal Chat Stage: Adaptive Avatar + Elastic Auto-Scrolling Subtitle Area */
          <div className="flex min-h-0 w-full flex-1 flex-col items-center gap-3 sm:gap-4">
            <div className="flex shrink-0 flex-col items-center gap-2 pt-1">
              <CharacterAvatar
                slug={activeChar.slug}
                name={activeChar.name}
                expression={session.expression}
                phase={session.phase}
                themeColor={activeChar.lore.themeColor}
                imageUrl={activeChar.expressions[session.expression]}
                size="lg"
                onTap={avatarTapHandler}
              />

              <div className="flex flex-wrap items-center justify-center gap-1.5">
                <Badge variant="secondary" className="max-w-full truncate px-3 py-1 text-xs">
                  {statusText}
                </Badge>
                {session.voiceMode === 'browser_fallback' && (
                  <Badge variant="outline" className="text-[11px]">
                    本地语音模式
                  </Badge>
                )}
              </div>
            </div>

            {/* Elastic Subtitle Box: fills remaining height and scrolls internally */}
            <div
              ref={subtitleScrollRef}
              onScroll={(e) => handleSubtitleScroll(e.currentTarget)}
              className="min-h-0 w-full flex-1 overflow-y-auto rounded-2xl border border-white/85 bg-white/85 px-4 py-3.5 shadow-sm backdrop-blur-xs sm:rounded-3xl sm:px-6 sm:py-5"
            >
              <div className="flex min-h-full flex-col justify-center gap-2">
                {showUserTranscript && (
                  <p
                    className={cn(
                      'flex items-center justify-center gap-1.5 text-center text-xs font-medium transition-colors sm:text-sm',
                      isRecognizingUser ? 'text-emerald-600' : 'text-slate-400',
                    )}
                  >
                    {isRecognizingUser && (
                      <span
                        className="inline-block h-2 w-2 shrink-0 animate-pulse rounded-full bg-emerald-500"
                        aria-hidden="true"
                      />
                    )}
                    <span className="break-words">
                      你说：「{displayUserText}
                      {isRecognizingUser && (
                        <span
                          className="ml-0.5 inline-block h-3 w-0.5 animate-pulse bg-emerald-500 align-middle"
                          aria-hidden="true"
                        />
                      )}
                      」
                    </span>
                  </p>
                )}
                {subtitleMode === 'hidden' ? (
                  <p className="text-center text-sm text-slate-400">
                    字幕已隐藏，正在专注语音聊天中～
                  </p>
                ) : (
                  <PinyinSubtitle
                    text={session.subtitleText || `点击下面的大按钮，和 ${activeChar.name} 打个招呼吧！`}
                    mode={subtitleMode}
                  />
                )}
              </div>
            </div>
          </div>
        )}

        {session.errorMessage && (
          <p className="shrink-0 text-center text-xs font-medium text-rose-500 sm:text-sm">
            {session.errorMessage}
          </p>
        )}

        {/* Bedtime / Limit Soft Gate & Lock (keeps PIN extend button only) */}
        {(session.bedtimeActive || session.dailyLimitReached || session.guardrailLocked) && (
          <div className="flex shrink-0 flex-col items-center gap-2 rounded-2xl border border-indigo-200 bg-indigo-50/90 px-4 py-3 text-center sm:flex-row sm:gap-3 sm:rounded-3xl sm:px-6">
            <p className="text-xs font-semibold text-indigo-900 sm:text-sm">
              {session.guardrailLocked
                ? session.bedtimeActive
                  ? '伙伴已经进入夜间休眠啦，明天再继续聊吧！'
                  : '今天的聊天能量已全部用完，让眼睛好好休息吧！'
                : session.bedtimeActive
                  ? '现在是夜间休息时间，和伙伴道个晚安准备睡觉啦。'
                  : '今天的聊天时长已经达成护眼目标啦，和伙伴告别休息一下吧！'}
            </p>
            <Button
              variant="outline"
              size="sm"
              className="shrink-0"
              onClick={() => setExtendDialogOpen(true)}
            >
              家长输入 PIN 临时续时 15 分钟
            </Button>
          </div>
        )}
      </main>

      {/* Bottom Voice Controls: Dual-tier on mobile (zero overflow), single-row on desktop */}
      <footer className="mx-auto w-full max-w-3xl shrink-0 px-3 pb-3 pt-2 sm:px-6 sm:pb-5">
        <div className="flex flex-col items-center gap-2 sm:gap-3">
          {/* Mobile Dual-Tier Controls */}
          <div className="flex w-full flex-col items-center gap-2 sm:hidden">
            <div className="flex w-full items-center justify-center gap-2">
              <Button
                variant="outline"
                size="sm"
                className="h-8 rounded-full bg-white/90 px-3 text-xs"
                onClick={() =>
                  session.setInputMode(
                    session.inputMode === 'continuous' ? 'hold_to_talk' : 'continuous',
                  )
                }
              >
                <Sparkles className="h-3.5 w-3.5 text-amber-500" />
                {session.inputMode === 'continuous' ? '连续对话' : '按住说话'}
              </Button>

              <Button
                variant="outline"
                size="sm"
                className="h-8 rounded-full bg-white/90 px-3 text-xs"
                onClick={() => session.requestDraw()}
                disabled={!session.connected || session.guardrailLocked}
                title="让伙伴把刚才的内容画成互动科普图"
              >
                <Palette className="h-3.5 w-3.5 text-sky-500" />
                画给我看
              </Button>

              <Button
                variant={showTextBar ? 'secondary' : 'outline'}
                size="sm"
                className="h-8 rounded-full bg-white/90 px-3 text-xs"
                disabled={session.guardrailLocked}
                onClick={() => setShowTextBar((v) => !v)}
                title="文字输入"
              >
                <Keyboard className="h-3.5 w-3.5" />
                打字
              </Button>
            </div>

            {primaryVoiceButton}
          </div>

          {/* Desktop Single-Row Controls */}
          <div className="hidden w-full items-center justify-center gap-3 sm:flex">
            <Button
              variant="outline"
              size="sm"
              className="bg-white/90"
              onClick={() =>
                session.setInputMode(
                  session.inputMode === 'continuous' ? 'hold_to_talk' : 'continuous',
                )
              }
            >
              <Sparkles className="h-4 w-4 text-amber-500" />
              {session.inputMode === 'continuous' ? '连续对话' : '按住说话'}
            </Button>

            {primaryVoiceButton}

            <Button
              variant="outline"
              size="sm"
              className="bg-white/90"
              onClick={() => session.requestDraw()}
              disabled={!session.connected || session.guardrailLocked}
              title="让伙伴把刚才的内容画成互动科普图"
            >
              <Palette className="h-4 w-4 text-sky-500" />
              画给我看
            </Button>

            <Button
              variant={showTextBar ? 'secondary' : 'outline'}
              size="icon"
              className="bg-white/90"
              disabled={session.guardrailLocked}
              onClick={() => setShowTextBar((v) => !v)}
              title="文字输入"
            >
              <Keyboard className="h-4 w-4" />
            </Button>
          </div>

          {showTextBar && !session.guardrailLocked && (
            <form onSubmit={handleSendText} className="flex w-full max-w-xl gap-2 pt-0.5">
              <Input
                placeholder={`给 ${activeChar.name} 发一句话...`}
                value={draftText}
                onChange={(e) => setDraftText(e.target.value)}
                disabled={!session.connected}
                className="h-10 min-w-0 flex-1 bg-white"
              />
              <Button
                type="submit"
                variant="default"
                size="sm"
                className="h-10 shrink-0 px-4"
                disabled={!draftText.trim() || !session.connected}
              >
                <Send className="h-4 w-4" />
                发送
              </Button>
            </form>
          )}
        </div>
      </footer>

      <PinInputDialog
        open={extendDialogOpen}
        onOpenChange={setExtendDialogOpen}
        title="家长临时续时验证"
        description="输入家长 PIN 码即可为孩子临时续时 15 分钟。"
        onVerified={handleExtendVerified}
      />
    </div>
  );
}

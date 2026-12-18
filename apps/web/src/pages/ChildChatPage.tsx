import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import type { SubtitleMode } from '@buddy/shared';
import {
  ArrowLeft,
  BookOpen,
  ChevronRight,
  Hand,
  Keyboard,
  Mic,
  MicOff,
  Moon,
  MoreHorizontal,
  Send,
  Subtitles,
  SunMoon,
  X,
} from 'lucide-react';
import { CharacterAvatar } from '@/components/CharacterAvatar';
import { PinInputDialog } from '@/components/PinInputDialog';
import { PinyinSubtitle } from '@/components/PinyinSubtitle';
import { ScienceCanvas } from '@/components/ScienceCanvas';
import { ThemeSegmentedControl } from '@/components/ThemeToggle';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useChildRoster } from '@/contexts/ChildRosterContext';
import { useTheme } from '@/contexts/ThemeContext';
import { useVoiceSession, type AssistantPhase } from '@/hooks/useVoiceSession';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';

const SUBTITLE_OPTIONS: Array<{ value: SubtitleMode; label: string }> = [
  { value: 'pinyin', label: '带拼音' },
  { value: 'hanzi', label: '纯汉字' },
  { value: 'hidden', label: '隐藏' },
];

const LIVE_WAVE_WEIGHTS = [0.48, 0.82, 1.0, 0.78, 0.52];

function PhaseStatusPill({
  phase,
  characterName,
  themeColor,
  toolStatus,
  micLevel,
  voiceBargeInActive,
  guardrailLocked,
  connected,
  reconnecting,
}: {
  phase: AssistantPhase;
  characterName: string;
  themeColor: string;
  toolStatus: string | null;
  micLevel: number;
  voiceBargeInActive: boolean;
  guardrailLocked: boolean;
  connected: boolean;
  reconnecting: boolean;
}) {
  if (guardrailLocked) {
    return (
      <div className="inline-flex max-w-full items-center gap-2 rounded-full bg-indigo-600 px-4 py-1.5 text-xs font-bold text-white shadow-md shadow-indigo-600/20 sm:text-sm">
        <Moon className="h-3.5 w-3.5 shrink-0" />
        <span className="truncate">{characterName} 已经去休息啦</span>
      </div>
    );
  }

  if (phase === 'listening') {
    const level = Math.min(1, Math.max(0, micLevel));
    return (
      <div
        role="status"
        aria-live="polite"
        className="inline-flex max-w-full items-center gap-2.5 rounded-full bg-emerald-500 px-4 py-1.5 text-xs font-bold text-white shadow-md shadow-emerald-500/25 sm:text-sm"
      >
        <span className="flex h-4 items-center gap-[3px]" aria-hidden="true">
          {LIVE_WAVE_WEIGHTS.map((weight, idx) => {
            const pct = Math.round(28 + level * 72 * weight);
            return (
              <span
                key={idx}
                className="w-[3px] rounded-full bg-white transition-all duration-100 ease-out"
                style={{ height: `${Math.min(100, pct)}%` }}
              />
            );
          })}
        </span>
        <span className="truncate">正在听你说...</span>
      </div>
    );
  }

  if (phase === 'thinking') {
    return (
      <div
        role="status"
        aria-live="polite"
        className="inline-flex max-w-full items-center gap-2 rounded-full bg-amber-500 px-4 py-1.5 text-xs font-bold text-white shadow-md shadow-amber-500/25 sm:text-sm"
      >
        <span className="flex items-center gap-1" aria-hidden="true">
          {[0, 150, 300].map((delay) => (
            <span
              key={delay}
              className="animate-buddy-dot-bounce h-1.5 w-1.5 rounded-full bg-white"
              style={{ animationDelay: `${delay}ms` }}
            />
          ))}
        </span>
        <span className="truncate">
          {toolStatus ? `${characterName} ${toolStatus}` : `${characterName} 正在思考...`}
        </span>
        <span className="hidden text-[11px] font-medium text-amber-100 sm:inline">
          {voiceBargeInActive ? '· 说话或轻触打断' : '· 轻触可打断'}
        </span>
      </div>
    );
  }

  if (phase === 'speaking') {
    return (
      <div
        role="status"
        aria-live="polite"
        className="inline-flex max-w-full items-center gap-2 rounded-full border-2 bg-white/95 px-4 py-1.5 text-xs font-bold text-slate-800 shadow-md backdrop-blur-md dark:bg-slate-900/95 dark:text-slate-100 sm:text-sm"
        style={{
          borderColor: themeColor,
          boxShadow: `0 8px 20px -6px ${themeColor}45`,
        }}
      >
        <span className="flex h-3.5 items-center gap-[3px]" aria-hidden="true">
          {[0, 140, 280, 110].map((delay, idx) => (
            <span
              key={idx}
              className="animate-buddy-wave-bar h-full w-[3px] rounded-full"
              style={{
                backgroundColor: themeColor,
                animationDelay: `${delay}ms`,
              }}
            />
          ))}
        </span>
        <span className="truncate">{characterName} 正在说话</span>
        <span className="shrink-0 text-[11px] font-medium text-slate-500 dark:text-slate-400">
          {voiceBargeInActive ? '说话/轻触打断' : '轻触打断'}
        </span>
      </div>
    );
  }

  if (connected) {
    return null;
  }

  return (
    <div
      role="status"
      className="inline-flex max-w-full items-center gap-2 rounded-full border border-white/90 bg-white/85 px-4 py-1.5 text-xs font-semibold text-slate-600 shadow-xs backdrop-blur-md dark:border-slate-700/80 dark:bg-slate-800/85 dark:text-slate-300 sm:text-sm"
    >
      <span
        className={cn(
          'h-2 w-2 shrink-0 rounded-full',
          reconnecting ? 'animate-pulse bg-amber-400' : 'bg-slate-300',
        )}
        aria-hidden="true"
      />
      <span className="truncate">
        {reconnecting ? '网络重连中...' : '正在呼唤好朋友...'}
      </span>
    </div>
  );
}

export function ChildChatPage() {
  const { slug } = useParams<{ slug: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const { child, characters, loading, refresh, updateSubtitleMode } = useChildRoster();
  const { isDark } = useTheme();

  const [showTextBar, setShowTextBar] = useState(false);
  const [draftText, setDraftText] = useState('');
  const [extendDialogOpen, setExtendDialogOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const holdPointerIdRef = useRef<number | null>(null);
  const moreMenuRef = useRef<HTMLDivElement | null>(null);

  const activeChar =
    characters.find((c) => c.slug === slug) ??
    characters.find((c) => c.id === slug) ??
    null;

  // Redirect back to Buddy Hub if no child is selected or slug is invalid/hidden
  useEffect(() => {
    if (!loading && (!child || !activeChar)) {
      navigate('/', { replace: true });
    }
  }, [loading, child, activeChar, navigate]);

  // Close the top-right "more" popover on outside click or Escape
  useEffect(() => {
    if (!moreMenuOpen) return;
    const handlePointerDown = (e: PointerEvent) => {
      if (moreMenuRef.current && !moreMenuRef.current.contains(e.target as Node)) {
        setMoreMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMoreMenuOpen(false);
    };
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [moreMenuOpen]);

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

  const handleSelectSubtitleMode = async (next: SubtitleMode) => {
    if (!child || next === subtitleMode) return;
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
      <div className="flex h-dvh items-center justify-center bg-[#FFFDF7] text-slate-500 dark:bg-[#0F1420] dark:text-slate-400">
        正在前往好朋友的小天地...
      </div>
    );
  }

  const isBusySpeaking = session.phase === 'speaking' || session.phase === 'thinking';
  const voiceBargeInActive = session.inputMode === 'continuous' && session.voiceBargeIn;
  const isRecognizingUser = Boolean(session.partialUserText);
  const displayUserText = session.partialUserText || session.lastUserText;
  const showUserTranscript = subtitleMode !== 'hidden' && Boolean(displayUserText);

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
          if (!e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0)) return;
          e.preventDefault();
          holdPointerIdRef.current = e.pointerId;
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            // ignore synthetic events
          }
          void session.startHoldToTalk();
        }}
        onPointerUp={(e) => {
          if (holdPointerIdRef.current !== e.pointerId) return;
          holdPointerIdRef.current = null;
          session.stopHoldToTalk();
        }}
        onPointerCancel={(e) => {
          if (holdPointerIdRef.current !== e.pointerId) return;
          holdPointerIdRef.current = null;
          session.stopHoldToTalk();
        }}
        className={cn(
          'flex h-14 flex-1 max-w-[260px] touch-none items-center justify-center gap-2.5 rounded-full px-6 text-base font-bold shadow-lg transition-all active:scale-[0.97] cursor-pointer select-none disabled:cursor-not-allowed disabled:opacity-50 sm:h-15 sm:text-lg',
          session.micActive
            ? 'bg-gradient-to-b from-emerald-500 to-emerald-600 text-white shadow-emerald-500/30'
            : 'bg-gradient-to-b from-amber-400 to-amber-500 text-slate-900 shadow-amber-400/30 hover:from-amber-400 hover:to-amber-500/95',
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
          'flex h-14 flex-1 max-w-[260px] items-center justify-center gap-2.5 rounded-full px-6 text-base font-bold shadow-lg transition-all active:scale-[0.97] cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 sm:h-15 sm:text-lg',
          isBusySpeaking
            ? 'bg-gradient-to-b from-rose-500 to-rose-600 text-white shadow-rose-500/30 hover:from-rose-500 hover:to-rose-700'
            : session.micActive
              ? 'bg-gradient-to-b from-emerald-500 to-emerald-600 text-white shadow-emerald-500/30 hover:from-emerald-500 hover:to-emerald-700'
              : 'bg-gradient-to-b from-amber-400 to-amber-500 text-slate-900 shadow-amber-400/30 hover:from-amber-400 hover:to-amber-500/95',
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

  const textBarVisible = showTextBar && !session.guardrailLocked;

  return (
    <div
      className="flex h-dvh w-full max-w-full flex-col overflow-hidden transition-colors duration-500"
      style={{
        background: isDark
          ? `radial-gradient(circle at 50% 18%, ${activeChar.lore.themeColor}22 0%, #0F1420 55%, ${activeChar.lore.themeColor}14 100%)`
          : `radial-gradient(circle at 50% 18%, ${activeChar.lore.themeColor}1A 0%, #FFFDF7 52%, ${activeChar.lore.themeColor}10 100%)`,
      }}
    >
      {/* Top Bar: Circular Back + Unambiguous Voice Mode & Barge-In Switch + Circular More Menu */}
      <header className="relative z-20 flex shrink-0 items-center justify-between gap-2 px-3 py-2.5 sm:px-6 sm:py-3.5">
        {/* Left: Compact Circular Back Button */}
        <div className="flex shrink-0 items-center">
          <button
            type="button"
            onClick={() => navigate('/')}
            aria-label="返回小小世界"
            title="返回小小世界"
            className="flex h-9 w-9 items-center justify-center rounded-full border border-white/90 bg-white/85 text-slate-700 shadow-xs backdrop-blur-md transition-all hover:bg-white active:scale-95 dark:border-slate-700/80 dark:bg-slate-800/85 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
        </div>

        {/* Center: Clear Input Mode Segmented Control + Real Toggle Switch for Voice Barge-In */}
        <div className="flex min-w-0 items-center justify-center">
          <div
            role="group"
            aria-label="说话模式"
            className="relative inline-grid shrink-0 grid-cols-2 items-center rounded-full border border-slate-200/80 bg-white/80 p-0.5 shadow-xs backdrop-blur-md dark:border-slate-700/80 dark:bg-slate-800/85"
          >
            <span
              aria-hidden="true"
              className={cn(
                'pointer-events-none absolute inset-y-0.5 left-0.5 w-[calc(50%-2px)] rounded-full bg-slate-900 shadow-xs transition-transform duration-300 ease-out dark:bg-amber-400',
                session.inputMode === 'hold_to_talk' ? 'translate-x-full' : 'translate-x-0',
              )}
            />
            <button
              type="button"
              aria-pressed={session.inputMode === 'continuous'}
              onClick={() => session.setInputMode('continuous')}
              className={cn(
                'relative z-10 rounded-full px-2.5 py-1 text-xs font-semibold transition-colors cursor-pointer sm:px-3',
                session.inputMode === 'continuous'
                  ? 'text-white dark:text-slate-950'
                  : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-100',
              )}
            >
              <span className="sm:hidden">连续</span>
              <span className="hidden sm:inline">连续对话</span>
            </button>
            <button
              type="button"
              aria-pressed={session.inputMode === 'hold_to_talk'}
              onClick={() => session.setInputMode('hold_to_talk')}
              className={cn(
                'relative z-10 rounded-full px-2.5 py-1 text-xs font-semibold transition-colors cursor-pointer sm:px-3',
                session.inputMode === 'hold_to_talk'
                  ? 'text-white dark:text-slate-950'
                  : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-100',
              )}
            >
              <span className="sm:hidden">按住</span>
              <span className="hidden sm:inline">按住说话</span>
            </button>
          </div>

          {/* 常驻渲染并过渡宽度，避免开关显隐时左侧分段按钮瞬移 */}
          <div
            className={cn(
              'grid min-w-0 transition-[grid-template-columns] duration-300 ease-out',
              session.inputMode === 'continuous' ? 'grid-cols-[1fr]' : 'grid-cols-[0fr]',
            )}
          >
            <div
              className={cn(
                'flex h-8 min-w-0 items-center overflow-hidden transition-opacity duration-300',
                session.inputMode === 'continuous' ? 'opacity-100' : 'opacity-0',
              )}
            >
              <button
                type="button"
                role="switch"
                aria-checked={session.voiceBargeIn}
                aria-hidden={session.inputMode !== 'continuous'}
                tabIndex={session.inputMode === 'continuous' ? 0 : -1}
                disabled={session.guardrailLocked}
                onClick={() => session.setVoiceBargeIn(!session.voiceBargeIn)}
                title={
                  session.voiceBargeIn
                    ? '语音打断已开启：AI 说话或思考时直接开口即可打断（建议安静环境或戴耳机）'
                    : '语音打断已关闭：开启后 AI 说话或思考时可直接开口打断'
                }
                className={cn(
                  'ml-1.5 flex h-8 w-max shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 text-xs font-semibold shadow-xs backdrop-blur-md transition-all active:scale-95 cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 sm:ml-2.5 sm:px-3',
                  session.voiceBargeIn
                    ? 'border-emerald-300/90 bg-emerald-50/95 text-emerald-800 dark:border-emerald-500/40 dark:bg-emerald-500/15 dark:text-emerald-300'
                    : 'border-slate-200/80 bg-white/80 text-slate-600 hover:bg-white dark:border-slate-700/80 dark:bg-slate-800/85 dark:text-slate-300 dark:hover:bg-slate-800',
                )}
              >
                <span>语音打断</span>
                <span
                  aria-hidden="true"
                  className={cn(
                    'relative inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors',
                    session.voiceBargeIn ? 'bg-emerald-500' : 'bg-slate-300 dark:bg-slate-600',
                  )}
                >
                  <span
                    className={cn(
                      'inline-block h-3 w-3 rounded-full bg-white shadow-xs transition-transform',
                      session.voiceBargeIn ? 'translate-x-3.5' : 'translate-x-0.5',
                    )}
                  />
                </span>
              </button>
            </div>
          </div>
        </div>

        {/* Right: Circular More Menu (Subtitles + Theme + Exploration Archive) */}
        <div ref={moreMenuRef} className="relative shrink-0">
          <button
            type="button"
            onClick={() => setMoreMenuOpen((v) => !v)}
            aria-label="更多选项"
            aria-expanded={moreMenuOpen}
            aria-haspopup="menu"
            className={cn(
              'flex h-9 w-9 items-center justify-center rounded-full border shadow-xs backdrop-blur-md transition-all active:scale-95 cursor-pointer',
              moreMenuOpen
                ? 'border-slate-900 bg-slate-900 text-white dark:border-amber-400 dark:bg-amber-400 dark:text-slate-950'
                : 'border-white/90 bg-white/85 text-slate-700 hover:bg-white dark:border-slate-700/80 dark:bg-slate-800/85 dark:text-slate-200 dark:hover:bg-slate-800',
            )}
          >
            <MoreHorizontal className="h-4 w-4" />
          </button>

          {moreMenuOpen && (
            <div
              role="menu"
              className="absolute right-0 top-11 z-30 w-64 rounded-2xl border border-slate-200/80 bg-white/95 p-3 shadow-xl shadow-slate-900/10 backdrop-blur-lg dark:border-slate-700/80 dark:bg-slate-900/95 dark:shadow-black/50"
            >
              <div className="space-y-2">
                <div className="flex items-center gap-1.5 px-1 text-xs font-semibold text-slate-500 dark:text-slate-400">
                  <Subtitles className="h-3.5 w-3.5" />
                  <span>字幕显示</span>
                </div>
                <div
                  role="group"
                  aria-label="字幕显示模式"
                  className="grid grid-cols-3 gap-1 rounded-xl bg-slate-100 p-1 dark:bg-slate-800/90"
                >
                  {SUBTITLE_OPTIONS.map((opt) => {
                    const active = subtitleMode === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        aria-pressed={active}
                        onClick={() => void handleSelectSubtitleMode(opt.value)}
                        className={cn(
                          'rounded-lg py-1.5 text-xs font-semibold transition-all cursor-pointer',
                          active
                            ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-slate-50'
                            : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200',
                        )}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="my-2.5 h-px bg-slate-100 dark:bg-slate-800" />

              <div className="space-y-2">
                <div className="flex items-center gap-1.5 px-1 text-xs font-semibold text-slate-500 dark:text-slate-400">
                  <SunMoon className="h-3.5 w-3.5" />
                  <span>外观主题</span>
                </div>
                <ThemeSegmentedControl compact />
              </div>

              <div className="my-2.5 h-px bg-slate-100 dark:bg-slate-800" />

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMoreMenuOpen(false);
                  navigate(`/chat/${encodeURIComponent(activeChar.slug)}/archive`);
                }}
                className="flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
              >
                <span className="flex items-center gap-2">
                  <BookOpen className="h-4 w-4 text-sky-500 dark:text-sky-400" />
                  探索档案
                </span>
                <ChevronRight className="h-4 w-4 text-slate-400" />
              </button>
            </div>
          )}
        </div>
      </header>

      {/* Main Stage (Locked to remaining viewport height, never causes page scroll) */}
      <main
        className={cn(
          'mx-auto flex min-h-0 w-full flex-1 flex-col items-center py-1 sm:gap-4 sm:px-6 sm:py-2',
          session.canvas ? 'max-w-6xl gap-1.5 px-1 sm:gap-4 sm:px-6' : 'max-w-3xl gap-3 px-4',
        )}
      >
        {session.guardrailNotice && (
          <div className="flex shrink-0 items-center gap-2 rounded-full bg-amber-100 px-3.5 py-1.5 text-xs font-semibold text-amber-900 shadow-xs dark:bg-amber-500/20 dark:text-amber-200 sm:text-sm">
            <Moon className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <span className="truncate">{session.guardrailNotice}</span>
          </div>
        )}

        {session.canvas ? (
          <div className="flex min-h-0 w-full flex-1 flex-col gap-1.5 lg:grid lg:grid-cols-[260px_1fr] lg:grid-rows-[minmax(0,1fr)] lg:items-stretch lg:gap-4">
            {/* Mobile compact companion + subtitle strip */}
            <div className="flex shrink-0 items-start gap-2 rounded-2xl border border-white/90 bg-white/85 px-2.5 py-1.5 shadow-xs backdrop-blur-md dark:border-slate-700/70 dark:bg-slate-900/80 lg:hidden">
              <CharacterAvatar
                slug={activeChar.slug}
                name={activeChar.name}
                expression={session.expression}
                phase={session.phase}
                themeColor={activeChar.lore.themeColor}
                imageUrl={activeChar.expressions[session.expression]}
                size="xs"
                micLevel={session.micLevel}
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
                  text={session.subtitleText || '看下面的画布，点一点试试看！'}
                  mode={subtitleMode}
                  compact
                  align="left"
                />
              </div>
            </div>

            {/* Desktop left companion + scrolling subtitles column */}
            <div className="hidden min-h-0 flex-col items-center gap-3 rounded-3xl border border-white/90 bg-white/80 p-4 shadow-sm backdrop-blur-md dark:border-slate-700/70 dark:bg-slate-900/80 lg:flex">
              <div className="flex shrink-0 flex-col items-center gap-2">
                <CharacterAvatar
                  slug={activeChar.slug}
                  name={activeChar.name}
                  expression={session.expression}
                  phase={session.phase}
                  themeColor={activeChar.lore.themeColor}
                  imageUrl={activeChar.expressions[session.expression]}
                  size="sm"
                  micLevel={session.micLevel}
                  onTap={avatarTapHandler}
                />
                <span className="text-sm font-bold text-slate-700 dark:text-slate-200">{activeChar.name}</span>
                <Badge
                  variant="secondary"
                  className={cn(
                    'text-[11px] font-semibold',
                    session.phase === 'listening' && 'bg-emerald-500 text-white',
                    session.phase === 'thinking' && 'bg-amber-500 text-white',
                  )}
                >
                  {session.phase === 'listening' && '正在听你说...'}
                  {session.phase === 'thinking' &&
                    (voiceBargeInActive ? '正在思考（说话/轻触打断）' : '正在思考...')}
                  {session.phase === 'speaking' &&
                    (voiceBargeInActive ? '正在讲解（说话/轻触打断）' : '正在讲解（轻触打断）')}
                  {session.phase === 'idle' && '随时可以追问哦'}
                </Badge>
              </div>

              <div
                ref={desktopCanvasSubtitleRef}
                onScroll={(e) => handleSubtitleScroll(e.currentTarget)}
                className="min-h-0 w-full flex-1 overflow-y-auto rounded-2xl bg-amber-50/70 p-3 text-slate-700 dark:bg-slate-800/75 dark:text-slate-200"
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

            {/* Single ScienceCanvas instance shared across mobile & desktop breakpoints */}
            <div className="min-h-0 min-w-0 w-full flex-1">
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
        ) : (
          /* Normal Chat Stage: Warm Companion Call UI */
          <div className="flex min-h-0 w-full flex-1 flex-col items-center gap-3.5 sm:gap-4">
            <div className="flex shrink-0 flex-col items-center gap-2.5 pt-2 sm:pt-3">
              {/* Avatar with anchored floating character nameplate */}
              <div className="relative flex flex-col items-center">
                <CharacterAvatar
                  slug={activeChar.slug}
                  name={activeChar.name}
                  expression={session.expression}
                  phase={session.phase}
                  themeColor={activeChar.lore.themeColor}
                  imageUrl={activeChar.expressions[session.expression]}
                  size="lg"
                  micLevel={session.micLevel}
                  onTap={avatarTapHandler}
                />
                <div
                  className="relative z-10 -mt-3.5 inline-flex max-w-[180px] items-center gap-1.5 rounded-full border bg-white/95 px-3.5 py-1 shadow-[0_4px_14px_rgba(15,23,42,0.08)] backdrop-blur-md dark:bg-slate-900/95 dark:shadow-[0_4px_14px_rgba(0,0,0,0.45)]"
                  style={{
                    borderColor: `${activeChar.lore.themeColor}55`,
                  }}
                >
                  <span
                    className="h-2 w-2 shrink-0 rounded-full ring-2 ring-white dark:ring-slate-900"
                    style={{
                      backgroundColor: activeChar.lore.themeColor,
                      boxShadow: `0 0 6px ${activeChar.lore.themeColor}88`,
                    }}
                    aria-hidden="true"
                  />
                  <span className="truncate text-xs font-extrabold tracking-wide text-slate-800 dark:text-slate-100 sm:text-sm">
                    {activeChar.name}
                  </span>
                </div>
              </div>

              {(session.guardrailLocked ||
                session.phase !== 'idle' ||
                !session.connected ||
                session.voiceMode === 'browser_fallback') && (
                <div className="flex max-w-full flex-wrap items-center justify-center gap-1.5">
                  <PhaseStatusPill
                    phase={session.phase}
                    characterName={activeChar.name}
                    themeColor={activeChar.lore.themeColor}
                    toolStatus={session.toolStatus}
                    micLevel={session.micLevel}
                    voiceBargeInActive={voiceBargeInActive}
                    guardrailLocked={session.guardrailLocked}
                    connected={session.connected}
                    reconnecting={session.reconnecting}
                  />
                  {session.voiceMode === 'browser_fallback' && (
                    <Badge variant="outline" className="bg-white/75 text-[11px] backdrop-blur-xs dark:bg-slate-800/80">
                      本地语音
                    </Badge>
                  )}
                </div>
              )}
            </div>

            {/* Elastic Frosted Subtitle Card */}
            <div
              ref={subtitleScrollRef}
              onScroll={(e) => handleSubtitleScroll(e.currentTarget)}
              className="min-h-0 w-full flex-1 overflow-y-auto rounded-3xl border border-white/90 bg-white/80 px-5 py-4 shadow-[0_8px_30px_rgb(15,23,42,0.05)] backdrop-blur-md dark:border-slate-700/70 dark:bg-slate-900/75 dark:shadow-[0_10px_34px_rgb(0,0,0,0.4)] sm:px-7 sm:py-6"
            >
              <div className="flex min-h-full flex-col justify-center gap-2.5">
                {showUserTranscript && (
                  <p
                    className={cn(
                      'mx-auto inline-flex max-w-full items-center justify-center gap-1.5 rounded-full px-3 py-1 text-center text-xs font-medium transition-colors sm:text-sm',
                      isRecognizingUser
                        ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300'
                        : 'text-slate-400 dark:text-slate-400',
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
          <div className="flex shrink-0 flex-col items-center gap-2 rounded-2xl border border-indigo-200 bg-indigo-50/90 px-4 py-3 text-center dark:border-indigo-500/35 dark:bg-indigo-950/70 sm:flex-row sm:gap-3 sm:rounded-3xl sm:px-6">
            <p className="text-xs font-semibold text-indigo-900 dark:text-indigo-200 sm:text-sm">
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

      {/* Bottom Call Dock: Spacious Primary Voice Button + Dedicated Circular Keyboard Button */}
      <footer className="mx-auto w-full max-w-xl shrink-0 px-4 pb-4 pt-2.5 sm:px-6 sm:pb-6 sm:pt-3">
        <div className="flex flex-col items-center">
          {/* 常驻渲染并过渡行高，输入框从下方升起、上方字幕区平滑收缩 */}
          <div
            className={cn(
              'grid w-full transition-[grid-template-rows] duration-300 ease-out',
              textBarVisible ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]',
            )}
          >
            <div
              className={cn(
                'min-h-0 overflow-hidden transition-opacity duration-300',
                textBarVisible ? 'opacity-100' : 'opacity-0',
              )}
            >
              <form
                onSubmit={handleSendText}
                inert={!textBarVisible}
                aria-hidden={!textBarVisible}
                className="mb-3 flex w-full items-center gap-2 rounded-full border border-white/90 bg-white/90 p-1.5 shadow-md backdrop-blur-md dark:border-slate-700/80 dark:bg-slate-900/90"
              >
                <Input
                  placeholder={`给 ${activeChar.name} 发一句话...`}
                  value={draftText}
                  onChange={(e) => setDraftText(e.target.value)}
                  disabled={!session.connected}
                  className="h-9 min-w-0 flex-1 border-0 bg-transparent px-3 shadow-none focus-visible:bg-transparent focus-visible:ring-0 dark:bg-transparent dark:focus-visible:bg-transparent"
                />
                <Button
                  type="submit"
                  variant="default"
                  size="sm"
                  className="h-9 shrink-0 rounded-full px-4"
                  disabled={!draftText.trim() || !session.connected}
                >
                  <Send className="h-3.5 w-3.5" />
                  发送
                </Button>
              </form>
            </div>
          </div>

          <div className="flex w-full items-center justify-center gap-4">
            {primaryVoiceButton}

            <button
              type="button"
              disabled={session.guardrailLocked}
              onClick={() => setShowTextBar((v) => !v)}
              aria-label={showTextBar ? '收起文字输入' : '打开文字输入'}
              aria-pressed={showTextBar}
              title={showTextBar ? '收起文字输入' : '文字输入'}
              className={cn(
                'flex h-14 w-14 shrink-0 items-center justify-center rounded-full border shadow-md backdrop-blur-md transition-all active:scale-95 cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 sm:h-15 sm:w-15',
                showTextBar
                  ? 'border-slate-900 bg-slate-900 text-white dark:border-amber-400 dark:bg-amber-400 dark:text-slate-950'
                  : 'border-white/90 bg-white/90 text-slate-700 hover:bg-white dark:border-slate-700/80 dark:bg-slate-800/90 dark:text-slate-200 dark:hover:bg-slate-800',
              )}
            >
              {showTextBar ? <X className="h-5 w-5" /> : <Keyboard className="h-5 w-5" />}
            </button>
          </div>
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

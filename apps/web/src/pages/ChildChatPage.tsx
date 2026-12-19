import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import type { SubtitleMode } from '@buddy/shared';
import {
  ArrowLeft,
  AudioLines,
  Hand,
  Keyboard,
  MessageCircle,
  Mic,
  MicOff,
  Moon,
  Pause,
  PencilLine,
  Send,
} from 'lucide-react';
import { CharacterAvatar } from '@/components/CharacterAvatar';
import { PartnerTools, sceneStyle } from '@/components/PartnerTools';
import { PinInputDialog } from '@/components/PinInputDialog';
import { PinyinSubtitle } from '@/components/PinyinSubtitle';
import { ScienceCanvas } from '@/components/ScienceCanvas';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useChildRoster } from '@/contexts/ChildRosterContext';
import { useVoiceSession } from '@/hooks/useVoiceSession';
import { api } from '@/lib/api';
import {BuddyWelcome} from '@/components/BuddyBrand';

const subtitles: Array<[SubtitleMode, string]> = [
  ['pinyin', '带拼音'],
  ['hanzi', '纯汉字'],
  ['hidden', '隐藏'],
];

export function ChildChatPage() {
  // Opening even the same saved work starts a fresh session. Fullscreen only
  // changes the presentation and must keep the current socket and iframe alive.
  const location = useLocation();
  const chatKey = location.state?.chatKey ?? location.key;
  return <ChatSession key={chatKey} chatKey={chatKey} />;
}

function ChatSession({ chatKey }: { chatKey: string }) {
  const { slug } = useParams<{ slug: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const cardId = new URLSearchParams(location.search).get('card') || undefined;
  const { child, characters, loading, refresh, updateSubtitleMode } = useChildRoster();
  const partner = characters.find((c) => c.slug === slug || c.id === slug);
  const [helpOpen, setHelpOpen] = useState(false);
  const [typing, setTyping] = useState(false);
  const [draft, setDraft] = useState('');
  const [extending, setExtending] = useState(false);
  const [notice, setNotice] = useState('');
  const held = useRef<number | null>(null);
  const subtitleBox = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const mode = child?.subtitleMode ?? 'pinyin';
  const session = useVoiceSession({
    childId: child?.id ?? null,
    characterId: partner?.id ?? null,
    previewToken: partner?.invitation?.previewToken,
    invitationId: partner?.invitation?.id || undefined,
    cardId,
  });
  const {
    phase,
    connected,
    guardrailLocked: locked,
    canvas,
    micActive,
    paused,
    subtitleText,
    lastUserText,
    partialUserText,
  } = session;
  const busy = phase === 'speaking' || phase === 'thinking';
  const hold = session.inputMode === 'hold_to_talk';
  const disabled = !connected || locked || session.changingOpening;
  const resting = session.bedtimeActive || session.dailyLimitReached || locked;
  const fullscreen = !!canvas && location.hash === '#canvas-full';

  useEffect(() => {
    if (!loading && (!child || !partner)) navigate('/', { replace: true });
  }, [loading, child, partner, navigate]);
  useEffect(() => {
    if (!canvas && location.hash === '#canvas-full' && !location.state?.chatKey)
      navigate(location.pathname + location.search, { replace: true, state: { chatKey } });
  }, [canvas, location, navigate, chatKey]);
  useEffect(() => {
    const el = subtitleBox.current;
    if (el && following.current) el.scrollTop = el.scrollHeight;
  }, [subtitleText, lastUserText, partialUserText, mode, canvas?.diagramId]);
  useEffect(() => {
    following.current = true;
  }, [partner?.id, lastUserText]);

  if (loading || !partner || !child)
    return <BuddyWelcome>正在找伙伴…</BuddyWelcome>;
  const status = locked
    ? session.safetyPending ? '请先找信任的大人陪你' : '伙伴已经休息啦'
    : !connected
      ? session.reconnecting
        ? '正在重新连接…'
        : '正在找伙伴…'
      : phase === 'thinking'
        ? session.toolStatus || '让我想想…'
        : phase === 'speaking'
          ? partner.name + '正在说'
          : micActive
            ? hold
              ? '我在听，松开发送'
              : '我在听，说完会自动发'
            : phase === 'listening'
              ? '正在听清这句话…'
              : paused
                ? '已暂停收音'
                : partner.name;
  const voiceLabel = locked
    ? '休息时间到啦'
    : hold
      ? micActive
        ? '松开发送'
        : '按住说话'
      : busy
        ? '我想说'
        : micActive
          ? '暂停'
          : paused
            ? '继续聊天'
            : '开始聊天';
  const VoiceIcon = locked ? Moon : hold ? Mic : busy ? Hand : micActive ? Pause : Mic;
  const transcript = partialUserText || lastUserText;
  const reply = lastUserText || cardId ? '再讲一点吧' : session.suggestedReply ?? '再讲一点吧';
  const closeCanvas = () => {
    if (fullscreen) navigate(-1);
    session.dismissCanvas();
  };
  const send = (text: string, suggested = false) => {
    if (disabled || !text.trim()) return;
    following.current = true;
    session.sendTextInput(text, suggested);
  };
  const extend = async (token: string) => {
    setExtending(false);
    try {
      await api.extendChildTime(token, child.id, 15);
      await refresh();
      window.location.reload();
    } catch {
      setNotice('暂时没能续时，请稍后重试。');
    }
  };

  return (
    <div
      className="buddy-surface buddy-chat"
      style={sceneStyle(partner)}
      onContextMenuCapture={(event) => event.preventDefault()}
    >
      <header className="buddy-bar">
        <button className="buddy-pill" onClick={() => navigate('/')} aria-label="返回小小世界">
          <ArrowLeft size={21} />
          <span className="hidden sm:inline">伙伴们</span>
        </button>
        <PartnerTools partner={partner} onOpen={session.pauseListening}>
          <div>
            说话模式
            <div className="buddy-options">
              <button aria-pressed={!hold} onClick={() => session.setInputMode('continuous')}>
                连续对话
              </button>
              <button aria-pressed={hold} onClick={() => session.setInputMode('hold_to_talk')}>
                按住说话
              </button>
            </div>
          </div>
          {!hold && (
            <label className="flex min-h-10 items-center justify-between gap-3">
              <span>
                语音打断
                <small className="block font-normal text-slate-500 dark:text-slate-300">
                  伙伴说话时，直接开口就能插话
                </small>
              </span>
              <input
                type="checkbox"
                role="switch"
                className="size-6 accent-emerald-600"
                checked={session.voiceBargeIn}
                onChange={(e) => session.setVoiceBargeIn(e.target.checked)}
              />
            </label>
          )}
          <div>
            字幕显示
            <div className="buddy-options">
              {subtitles.map(([value, label]) => (
                <button
                  key={value}
                  aria-pressed={mode === value}
                  onClick={() =>
                    void updateSubtitleMode(value).catch(() =>
                      setNotice('字幕设置没有保存，请再试一次。'),
                    )
                  }
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </PartnerTools>
      </header>

      {session.guardrailNotice && !resting && (
        <p role="status" className="buddy-notice">
          {session.guardrailNotice}
        </p>
      )}
      <main className={canvas ? 'buddy-main with-canvas' : 'buddy-main'}>
        <div className="partner-stage">
          <CharacterAvatar
            slug={partner.slug}
            name={partner.name}
            expression={session.expression}
            phase={phase}
            themeColor={partner.lore.themeColor}
            imageUrl={partner.expressions[session.expression]}
            size="lg"
            micLevel={session.micLevel}
            onTap={disabled || hold ? undefined : session.toggleListening}
          />
          <div role="status" className="partner-status">
            {micActive || phase === 'speaking' ? (
              <AudioLines size={20} />
            ) : paused && !busy ? (
              <MicOff size={18} />
            ) : null}
            <span>{status}</span>
          </div>
          {mode !== 'hidden' && (transcript || subtitleText) && (
            <div className="partner-bubble">
              <div
                ref={subtitleBox}
                className="partner-text"
                onScroll={(e) => {
                  const el = e.currentTarget;
                  following.current = el.scrollHeight - el.scrollTop - el.clientHeight < 36;
                }}
              >
                {transcript && (
                  <p className="mb-1 text-center text-sm break-words text-slate-500 dark:text-slate-300">
                    你说「{transcript}」
                  </p>
                )}
                <PinyinSubtitle text={subtitleText} mode={mode} compact={!!canvas} />
              </div>
            </div>
          )}
        </div>
        {canvas && (
          <div className="min-h-0 min-w-0 flex-1">
            <ScienceCanvas
              canvas={canvas}
              onSaveCard={session.saveCurrentCard}
              onDismiss={closeCanvas}
              onRetryDraw={() => session.requestDraw(canvas.title)}
              fullscreen={fullscreen}
              onToggleFullscreen={() =>
                fullscreen
                  ? navigate(-1)
                  : navigate(location.pathname + location.search + '#canvas-full', {
                      state: { chatKey },
                    })
              }
            />
          </div>
        )}
      </main>
      {(notice || session.errorMessage) && (
        <p role="alert" className="buddy-notice text-rose-700 dark:text-rose-300">
          {notice || session.errorMessage}
        </p>
      )}
      {session.safetyPending && (
        <p className="buddy-notice" role="status">
          {session.helpSaved
            ? '提醒已保存在家长端，可能不会马上被看到。请直接找信任的大人。'
            : '请先到安全的地方，找信任的大人陪你。这里不能替你联系他们。'}
          {!locked && connected && !busy && (
            <Button className="ml-2" variant="outline" size="sm" onClick={() => send('我现在安全了。')}>
              我现在安全了
            </Button>
          )}
        </p>
      )}
      {resting && (!session.safetyPending || locked) && (
        <div className="buddy-notice flex flex-wrap items-center justify-center gap-2">
          {!session.safetyPending && <p>
            {locked
              ? '伙伴已经休息啦，明天再聊吧！'
              : session.bedtimeActive
                ? '到睡觉时间了，和伙伴道个晚安吧。'
                : '今天聊得够久啦，和伙伴告别休息一下吧！'}
          </p>}
          {locked && !session.helpSaved && (
            <Button size="sm" onClick={() => setHelpOpen(true)}>我需要帮助</Button>
          )}
          <Button variant="outline" size="sm" onClick={() => setExtending(true)}>
            家长续时 15 分钟
          </Button>
        </div>
      )}
      <footer className="buddy-controls">
        {!canvas && !resting && !session.safetyPending && connected && !partialUserText && (
          <div className="quick-replies">
            <button disabled={busy || disabled} className="buddy-pill" onClick={() => send(reply, true)}>
              <MessageCircle size={18} />
              {reply}
            </button>
            <button disabled={busy || disabled} className="buddy-pill" onClick={session.changeTopic}>
              {session.changingOpening ? '正在换…' : '换个话题'}
            </button>
          </div>
        )}
        <div className="buddy-dock">
          <button
            className="buddy-tool"
            aria-label={canvas ? '回到聊天' : '画给我看'}
            disabled={!canvas && (disabled || resting || session.safetyPending)}
            onClick={() => (canvas ? closeCanvas() : session.requestDraw())}
          >
            {canvas ? <MessageCircle /> : <PencilLine />}
          </button>
          <button
            type="button"
            className={'buddy-voice' + (micActive ? ' listening' : '')}
            disabled={disabled}
            onBlur={() => {
              if (hold && held.current === null && micActive) session.pauseListening();
            }}
            onClick={hold ? undefined : session.toggleListening}
            onPointerDown={(e) => {
              if (!hold || !e.isPrimary || e.button !== 0) return;
              e.preventDefault();
              held.current = e.pointerId;
              e.currentTarget.setPointerCapture(e.pointerId);
              session.startHoldToTalk();
            }}
            onPointerUp={(e) => {
              if (held.current === e.pointerId) {
                held.current = null;
                session.stopHoldToTalk();
              }
            }}
            onLostPointerCapture={(e) => {
              if (held.current === e.pointerId) {
                held.current = null;
                session.pauseListening();
              }
            }}
            onKeyDown={(e) => {
              if (hold && (e.key === ' ' || e.key === 'Enter')) {
                e.preventDefault();
                if (!e.repeat) session.startHoldToTalk();
              }
            }}
            onKeyUp={(e) => {
              if (hold && (e.key === ' ' || e.key === 'Enter')) session.stopHoldToTalk();
            }}
          >
            <VoiceIcon />
            {voiceLabel}
          </button>
          <button
            className="buddy-tool"
            aria-label="打字"
            disabled={disabled}
            onClick={() => {
              session.pauseListening();
              setTyping(true);
            }}
          >
            <Keyboard />
          </button>
        </div>
      </footer>
      <Dialog open={helpOpen} onOpenChange={setHelpOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>现在有危险吗？</DialogTitle>
            <DialogDescription>
              请先到安全的地方，直接告诉身边信任的大人「我需要帮助，请陪着我」。
              这里不能替你打电话，也不能保证有人马上看到提醒。
            </DialogDescription>
          </DialogHeader>
          {connected ? (
            <Button onClick={() => {
              session.askForHelp();
              setHelpOpen(false);
            }}>我现在有危险，在家长端留下提醒</Button>
          ) : <p>现在没有连上，不能留下提醒。请直接找身边的大人。</p>}
          <Button variant="outline" onClick={() => setHelpOpen(false)}>返回</Button>
        </DialogContent>
      </Dialog>
      <Dialog open={typing} onOpenChange={setTyping}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>给{partner.name}说句话</DialogTitle>
            <DialogDescription className="sr-only">输入后点发送</DialogDescription>
          </DialogHeader>
          <form
            className="flex items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (!draft.trim() || disabled) return;
              send(draft);
              setDraft('');
              setTyping(false);
            }}
          >
            <Input
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="想聊点什么？"
              maxLength={2000}
              className="h-12 min-w-0 flex-1 rounded-2xl text-base"
            />
            <Button type="submit" disabled={disabled || !draft.trim()} className="h-12 rounded-2xl">
              <Send size={16} />
              发送
            </Button>
          </form>
        </DialogContent>
      </Dialog>
      <PinInputDialog
        open={extending}
        onOpenChange={setExtending}
        title="家长临时续时验证"
        description="输入家长 PIN 码即可为孩子临时续时 15 分钟。"
        onVerified={extend}
      />
    </div>
  );
}

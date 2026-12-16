import { useEffect, useState } from 'react';
import type { CharacterPublicDTO, ChildProfileDTO, SubtitleMode } from '@buddy/shared';
import {
  BookOpen,
  Hand,
  Keyboard,
  Mic,
  MicOff,
  Moon,
  Palette,
  Send,
  ShieldCheck,
  Sparkles,
  Subtitles,
} from 'lucide-react';
import { CharacterAvatar } from '@/components/CharacterAvatar';
import { ExplorationArchiveDrawer } from '@/components/ExplorationArchiveDrawer';
import { PinInputDialog } from '@/components/PinInputDialog';
import { PinyinSubtitle } from '@/components/PinyinSubtitle';
import { ScienceCanvas } from '@/components/ScienceCanvas';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useVoiceSession } from '@/hooks/useVoiceSession';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';

interface ChildHomePageProps {
  onOpenParentConsole: (pinToken: string) => void;
}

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

export function ChildHomePage({ onOpenParentConsole }: ChildHomePageProps) {
  const [child, setChild] = useState<ChildProfileDTO | null>(null);
  const [characters, setCharacters] = useState<CharacterPublicDTO[]>([]);
  const [selectedCharId, setSelectedCharId] = useState<string | null>(null);
  const [subtitleMode, setSubtitleMode] = useState<SubtitleMode>('pinyin');
  const [showTextBar, setShowTextBar] = useState(false);
  const [draftText, setDraftText] = useState('');
  const [memoriesOpen, setMemoriesOpen] = useState(false);
  const [pinDialogMode, setPinDialogMode] = useState<'parent' | 'extend' | null>(null);

  const loadData = async () => {
    const { children } = await api.getChildren();
    const firstChild = children[0];
    if (!firstChild) return;
    setChild(firstChild);
    setSubtitleMode(firstChild.subtitleMode);

    const { characters: chars } = await api.getChildCharacters(firstChild.id);
    setCharacters(chars);
    if (!selectedCharId && chars[0]) {
      setSelectedCharId(chars[0].id);
    }
  };

  useEffect(() => {
    void loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const activeChar = characters.find((c) => c.id === selectedCharId) ?? characters[0] ?? null;

  const session = useVoiceSession({
    childId: child?.id ?? null,
    characterId: activeChar?.id ?? null,
  });

  const handleCycleSubtitle = async () => {
    if (!child) return;
    const next = NEXT_SUBTITLE_MODE[subtitleMode];
    setSubtitleMode(next);
    await api.updateSubtitleMode(child.id, next).catch(() => {});
  };

  const handleSendText = (e: React.FormEvent) => {
    e.preventDefault();
    if (!draftText.trim()) return;
    session.sendTextInput(draftText);
    setDraftText('');
  };

  const handlePinVerified = async (pinToken: string) => {
    const mode = pinDialogMode;
    setPinDialogMode(null);
    if (mode === 'parent') {
      onOpenParentConsole(pinToken);
    } else if (mode === 'extend' && child) {
      await api.extendChildTime(pinToken, child.id, 15);
      await loadData();
      window.location.reload();
    }
  };

  const isBusySpeaking = session.phase === 'speaking' || session.phase === 'thinking';
  const isRecognizingUser = Boolean(session.partialUserText);
  const displayUserText = session.partialUserText || session.lastUserText;
  const showUserTranscript = subtitleMode !== 'hidden' && Boolean(displayUserText);

  return (
    <div
      className="flex min-h-screen flex-col justify-between transition-colors duration-500"
      style={{
        background: activeChar
          ? `linear-gradient(160deg, #FFFDF7 0%, ${activeChar.lore.themeColor}14 100%)`
          : '#FFFDF7',
      }}
    >
      {/* Top Bar: Character Switcher + Subtle Utility Controls */}
      <header className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
        <div className="flex items-center gap-2 overflow-x-auto py-1">
          {characters.map((ch) => {
            const isSelected = ch.id === activeChar?.id;
            return (
              <button
                key={ch.id}
                type="button"
                onClick={() => setSelectedCharId(ch.id)}
                className={cn(
                  'flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-sm font-bold transition-all cursor-pointer',
                  isSelected
                    ? 'border-slate-900 bg-slate-900 text-white shadow-sm'
                    : 'border-slate-200/80 bg-white/90 text-slate-700 hover:bg-white',
                )}
              >
                <span
                  className="h-3 w-3 rounded-full"
                  style={{ backgroundColor: ch.lore.themeColor }}
                />
                <span>{ch.name}</span>
                {!ch.hasMet && (
                  <span className="rounded-full bg-amber-300 px-1.5 py-0.5 text-[10px] font-bold text-slate-900">
                    初见
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={handleCycleSubtitle}>
            <Subtitles className="h-4 w-4" />
            {SUBTITLE_LABELS[subtitleMode]}
          </Button>
          <Button variant="outline" size="sm" onClick={() => setMemoriesOpen(true)}>
            <BookOpen className="h-4 w-4" />
            探索档案
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setPinDialogMode('parent')}
            className="text-slate-500"
          >
            <ShieldCheck className="h-4 w-4" />
            家长
          </Button>
        </div>
      </header>

      {/* Main Stage */}
      <main
        className={cn(
          'mx-auto flex w-full flex-1 flex-col items-center justify-center gap-4 px-6 py-4',
          session.canvas ? 'max-w-6xl' : 'max-w-4xl gap-6',
        )}
      >
        {session.guardrailNotice && (
          <div className="flex items-center gap-2 rounded-full bg-amber-100 px-4 py-2 text-sm font-semibold text-amber-900 shadow-xs">
            <Moon className="h-4 w-4 text-amber-600" />
            {session.guardrailNotice}
          </div>
        )}

        {session.canvas && activeChar ? (
          <div className="grid w-full flex-1 grid-cols-1 items-stretch gap-5 lg:grid-cols-[240px_1fr]">
            {/* Corner Companion Column */}
            <div className="flex flex-col items-center justify-between gap-4 rounded-3xl border border-white/80 bg-white/75 p-4 shadow-sm backdrop-blur-xs">
              <div className="flex flex-col items-center gap-2">
                <CharacterAvatar
                  slug={activeChar.slug}
                  name={activeChar.name}
                  expression={session.expression}
                  phase={session.phase}
                  themeColor={activeChar.lore.themeColor}
                  imageUrl={activeChar.expressions[session.expression]}
                  size="sm"
                  onTap={
                    session.guardrailLocked
                      ? undefined
                      : isBusySpeaking
                        ? session.triggerBargeIn
                        : session.toggleListening
                  }
                />
                <span className="text-sm font-bold text-slate-700">{activeChar.name}</span>
                <Badge variant="secondary" className="text-[11px]">
                  {session.phase === 'listening' && '正在听你说...'}
                  {session.phase === 'thinking' && '正在思考...'}
                  {session.phase === 'speaking' && '正在讲解（轻触打断）'}
                  {session.phase === 'idle' && '随时可以追问哦'}
                </Badge>
              </div>
              <div className="w-full rounded-2xl bg-amber-50/70 p-3 text-sm leading-relaxed text-slate-700 max-h-56 overflow-y-auto">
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
                    <span>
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
                <PinyinSubtitle
                  text={session.subtitleText || '看右边的画布，点一点试试看！'}
                  mode={subtitleMode}
                />
              </div>
            </div>

            {/* Interactive Sandboxed HTML+SVG Canvas */}
            <ScienceCanvas
              canvas={session.canvas}
              onSaveCard={session.saveCurrentCard}
              onDismiss={session.dismissCanvas}
              onRetryDraw={() => session.requestDraw(session.canvas?.title)}
            />
          </div>
        ) : (
          <>
            {activeChar && (
              <div className="flex flex-col items-center gap-3">
                <CharacterAvatar
                  slug={activeChar.slug}
                  name={activeChar.name}
                  expression={session.expression}
                  phase={session.phase}
                  themeColor={activeChar.lore.themeColor}
                  imageUrl={activeChar.expressions[session.expression]}
                  onTap={
                    session.guardrailLocked
                      ? undefined
                      : isBusySpeaking
                        ? session.triggerBargeIn
                        : session.toggleListening
                  }
                />

                <div className="flex items-center gap-2">
                  <Badge variant="secondary" className="px-3 py-1 text-xs">
                    {session.guardrailLocked
                      ? `${activeChar.name} 已经去休息啦`
                      : session.phase === 'listening'
                        ? '正在认真听你说...'
                        : session.phase === 'thinking'
                          ? `${activeChar.name} 正在想点子...（轻触可打断）`
                          : session.phase === 'speaking'
                            ? `${activeChar.name} 正在说话（轻触角色即可打断）`
                            : session.connected
                              ? `点击下方麦克风和 ${activeChar.name} 聊天`
                              : session.reconnecting
                                ? '网络重连中...'
                                : '正在连接伙伴...'}
                  </Badge>
                  {session.voiceMode === 'browser_fallback' && (
                    <Badge variant="outline" className="text-[11px]">
                      本地语音模式
                    </Badge>
                  )}
                </div>
              </div>
            )}

            {/* Subtitles Area */}
            <div className="min-h-[104px] w-full max-w-3xl rounded-3xl border border-white/80 bg-white/85 px-6 py-5 shadow-sm backdrop-blur-xs">
              {showUserTranscript && (
                <p
                  className={cn(
                    'mb-2 flex items-center justify-center gap-1.5 text-center text-sm font-medium transition-colors',
                    isRecognizingUser ? 'text-emerald-600' : 'text-slate-400',
                  )}
                >
                  {isRecognizingUser && (
                    <span
                      className="inline-block h-2 w-2 animate-pulse rounded-full bg-emerald-500"
                      aria-hidden="true"
                    />
                  )}
                  <span>
                    你说：「{displayUserText}
                    {isRecognizingUser && (
                      <span
                        className="ml-0.5 inline-block h-3.5 w-0.5 animate-pulse bg-emerald-500 align-middle"
                        aria-hidden="true"
                      />
                    )}
                    」
                  </span>
                </p>
              )}
              <PinyinSubtitle
                text={session.subtitleText || '点击下面的大按钮，跟我打个招呼吧！'}
                mode={subtitleMode}
              />
            </div>
          </>
        )}

        {session.errorMessage && (
          <p className="text-center text-sm font-medium text-rose-500">{session.errorMessage}</p>
        )}

        {/* Bedtime / Limit Soft Gate & Lock */}
        {(session.bedtimeActive || session.dailyLimitReached || session.guardrailLocked) && (
          <div className="flex flex-col items-center gap-3 rounded-3xl border border-indigo-200 bg-indigo-50/90 px-6 py-4 text-center">
            <p className="text-sm font-semibold text-indigo-900">
              {session.guardrailLocked
                ? session.bedtimeActive
                  ? '伙伴已经进入夜间休眠啦，明天再继续聊吧！'
                  : '今天的聊天能量已全部用完，让眼睛好好休息吧！'
                : session.bedtimeActive
                  ? '现在是夜间休息时间，和伙伴道个晚安准备睡觉啦。'
                  : '今天的聊天时长已经达成护眼目标啦，和伙伴告别休息一下吧！'}
            </p>
            <Button variant="outline" size="sm" onClick={() => setPinDialogMode('extend')}>
              家长输入 PIN 临时续时 15 分钟
            </Button>
          </div>
        )}
      </main>

      {/* Bottom Voice Controls */}
      <footer className="mx-auto w-full max-w-3xl px-6 pb-6 pt-2">
        <div className="flex flex-col items-center gap-3">
          <div className="flex w-full items-center justify-center gap-3">
            {/* Dual-mode toggle: Continuous + Tap-to-Barge-In vs Hold-to-Talk */}
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                session.setInputMode(
                  session.inputMode === 'continuous' ? 'hold_to_talk' : 'continuous',
                )
              }
            >
              <Sparkles className="h-4 w-4 text-amber-500" />
              {session.inputMode === 'continuous' ? '连续对话' : '按住说话'}
            </Button>

            {/* Primary Big Tactile Voice / Barge-In Button */}
            {session.inputMode === 'hold_to_talk' ? (
              <button
                type="button"
                disabled={session.guardrailLocked || !session.connected}
                onMouseDown={session.startHoldToTalk}
                onMouseUp={session.stopHoldToTalk}
                onTouchStart={session.startHoldToTalk}
                onTouchEnd={session.stopHoldToTalk}
                className={cn(
                  'flex h-16 min-w-[220px] items-center justify-center gap-2.5 rounded-full px-8 text-lg font-bold shadow-md transition-all active:scale-95 cursor-pointer select-none disabled:cursor-not-allowed disabled:opacity-50',
                  session.micActive
                    ? 'bg-emerald-500 text-white'
                    : 'bg-amber-400 text-slate-900 hover:bg-amber-500',
                )}
              >
                <Mic className="h-6 w-6" />
                {session.guardrailLocked ? '休息时间到啦' : session.micActive ? '松开发送' : '按住说话'}
              </button>
            ) : (
              <button
                type="button"
                disabled={session.guardrailLocked || !session.connected}
                onClick={session.toggleListening}
                className={cn(
                  'flex h-16 min-w-[220px] items-center justify-center gap-2.5 rounded-full px-8 text-lg font-bold shadow-md transition-all active:scale-95 cursor-pointer disabled:cursor-not-allowed disabled:opacity-50',
                  isBusySpeaking
                    ? 'bg-rose-500 text-white hover:bg-rose-600'
                    : session.micActive
                      ? 'bg-emerald-500 text-white hover:bg-emerald-600'
                      : 'bg-amber-400 text-slate-900 hover:bg-amber-500',
                )}
              >
                {session.guardrailLocked ? (
                  <>
                    <Moon className="h-6 w-6" />
                    伙伴已休眠
                  </>
                ) : isBusySpeaking ? (
                  <>
                    <Hand className="h-6 w-6" />
                    轻触打断
                  </>
                ) : session.micActive ? (
                  <>
                    <MicOff className="h-6 w-6" />
                    说完点我发送
                  </>
                ) : (
                  <>
                    <Mic className="h-6 w-6" />
                    开始聊天
                  </>
                )}
              </button>
            )}

            <Button
              variant="outline"
              size="sm"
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
              disabled={session.guardrailLocked}
              onClick={() => setShowTextBar((v) => !v)}
              title="文字输入"
            >
              <Keyboard className="h-4 w-4" />
            </Button>
          </div>

          {showTextBar && !session.guardrailLocked && (
            <form onSubmit={handleSendText} className="flex w-full max-w-xl gap-2 pt-1">
              <Input
                placeholder={`给 ${activeChar?.name ?? '伙伴'} 发一句话...`}
                value={draftText}
                onChange={(e) => setDraftText(e.target.value)}
                disabled={!session.connected}
              />
              <Button type="submit" variant="default" disabled={!draftText.trim() || !session.connected}>
                <Send className="h-4 w-4" />
                发送
              </Button>
            </form>
          )}
        </div>
      </footer>

      {/* Exploration Archive & Shared Memories Drawer */}
      {child && activeChar && (
        <ExplorationArchiveDrawer
          open={memoriesOpen}
          onOpenChange={setMemoriesOpen}
          childId={child.id}
          characterId={activeChar.id}
          characterName={activeChar.name}
        />
      )}

      <PinInputDialog
        open={pinDialogMode !== null}
        onOpenChange={(open) => {
          if (!open) setPinDialogMode(null);
        }}
        title={pinDialogMode === 'extend' ? '家长临时续时验证' : '进入家长控制台'}
        description={
          pinDialogMode === 'extend'
            ? '输入家长 PIN 码即可为孩子临时续时 15 分钟。'
            : '请输入家长 PIN 码以进入控制台。'
        }
        onVerified={handlePinVerified}
      />
    </div>
  );
}

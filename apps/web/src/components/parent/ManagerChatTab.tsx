import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { StickToBottom, useStickToBottomContext } from 'use-stick-to-bottom';
import type { ManagerMessageDTO } from '@buddy/shared';
import {
  ArrowDown,
  Bot,
  Check,
  Copy,
  Loader2,
  Maximize2,
  Minimize2,
  Send,
  Sparkles,
  Trash2,
  User,
  Wrench,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useTheme } from '@/contexts/ThemeContext';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';

interface ManagerChatTabProps {
  pinToken: string;
  childId: string;
  childName: string;
  onWhispersChanged?: () => void;
}

const QUICK_PROMPTS = [
  '大宝这周情绪和聊天近况怎么样？',
  '目前有哪些伙伴？分别是什么人设？',
  '安排奥特曼这周多鼓励他克服怕黑',
  '查看目前有哪些进行中的悄悄话',
];

function ManagerMarkdown({ content }: { content: string }) {
  return (
    <div className="min-w-0 space-y-2 break-words text-sm leading-relaxed text-slate-800 dark:text-slate-200">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          h1: ({ children }) => (
            <h1 className="mt-2 text-base font-bold text-slate-900 dark:text-slate-100 first:mt-0">{children}</h1>
          ),
          h2: ({ children }) => (
            <h2 className="mt-2 text-[15px] font-bold text-slate-900 dark:text-slate-100 first:mt-0">{children}</h2>
          ),
          h3: ({ children }) => (
            <h3 className="mt-1.5 text-sm font-bold text-slate-900 dark:text-slate-100 first:mt-0">{children}</h3>
          ),
          p: ({ children }) => <p className="leading-relaxed">{children}</p>,
          ul: ({ children }) => <ul className="list-disc space-y-1 pl-5">{children}</ul>,
          ol: ({ children }) => <ol className="list-decimal space-y-1 pl-5">{children}</ol>,
          li: ({ children }) => <li className="leading-relaxed">{children}</li>,
          blockquote: ({ children }) => (
            <blockquote className="rounded-r-lg border-l-2 border-sky-300 bg-sky-50/60 px-3 py-1.5 text-slate-600 dark:border-sky-500/50 dark:bg-sky-500/15 dark:text-slate-300">
              {children}
            </blockquote>
          ),
          code: ({ className, children }) => {
            const isBlock = Boolean(className);
            if (isBlock) {
              return (
                <code className="block overflow-x-auto rounded-xl bg-slate-900 p-3 font-mono text-xs text-slate-100 dark:border dark:border-slate-800 dark:bg-slate-950">
                  {children}
                </code>
              );
            }
            return (
              <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs text-slate-800 dark:bg-slate-700/80 dark:text-amber-300">
                {children}
              </code>
            );
          },
          pre: ({ children }) => <pre className="my-1.5 overflow-x-auto">{children}</pre>,
          table: ({ children }) => (
            <div className="my-2 w-full overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700/80">
              <table className="w-full border-collapse text-left text-xs">{children}</table>
            </div>
          ),
          thead: ({ children }) => (
            <thead className="bg-slate-100/80 text-slate-700 dark:bg-slate-800/80 dark:text-slate-200">
              {children}
            </thead>
          ),
          th: ({ children }) => (
            <th className="border-b border-slate-200 px-2.5 py-1.5 font-semibold dark:border-slate-700/80">
              {children}
            </th>
          ),
          td: ({ children }) => (
            <td className="border-b border-slate-100 px-2.5 py-1.5 align-top dark:border-slate-800">
              {children}
            </td>
          ),
          hr: () => <hr className="my-2 border-slate-200 dark:border-slate-700/80" />,
          a: ({ href, children }) => (
            <a
              href={href}
              target="_blank"
              rel="noreferrer"
              className="font-medium text-sky-600 underline underline-offset-2 hover:text-sky-700 dark:text-sky-400 dark:hover:text-sky-300"
            >
              {children}
            </a>
          ),
          strong: ({ children }) => (
            <strong className="font-bold text-slate-900 dark:text-slate-100">{children}</strong>
          ),
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}

function LoadEarlierButton({
  loadingMore,
  onLoadEarlier,
}: {
  loadingMore: boolean;
  onLoadEarlier: () => Promise<boolean>;
}) {
  const { scrollRef } = useStickToBottomContext();

  const handleClick = async () => {
    const el = scrollRef.current;
    const prevScrollHeight = el?.scrollHeight ?? 0;
    const prevScrollTop = el?.scrollTop ?? 0;
    const prepended = await onLoadEarlier();
    if (prepended && el) {
      requestAnimationFrame(() => {
        const delta = el.scrollHeight - prevScrollHeight;
        if (delta > 0) {
          el.scrollTop = prevScrollTop + delta;
        }
      });
    }
  };

  return (
    <div className="flex justify-center">
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="rounded-full bg-white text-xs text-slate-600 dark:bg-slate-800/90 dark:text-slate-300"
        disabled={loadingMore}
        onClick={() => void handleClick()}
      >
        {loadingMore && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
        {loadingMore ? '正在加载...' : '加载更早的对话记录'}
      </Button>
    </div>
  );
}

function ScrollToBottomButton() {
  const { isAtBottom, scrollToBottom } = useStickToBottomContext();
  if (isAtBottom) return null;

  return (
    <button
      type="button"
      onClick={() => void scrollToBottom()}
      aria-label="滚动到底部"
      className="absolute bottom-3 left-1/2 z-10 flex -translate-x-1/2 items-center gap-1 rounded-full border border-slate-200 bg-white/95 px-3 py-1.5 text-xs font-medium text-slate-600 shadow-md transition hover:bg-slate-50 cursor-pointer dark:border-slate-700/80 dark:bg-slate-800/95 dark:text-slate-200 dark:hover:bg-slate-700"
    >
      <ArrowDown className="h-3.5 w-3.5" />
      回到底部
    </button>
  );
}

function CopyReplyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failures in insecure contexts
    }
  };

  return (
    <button
      type="button"
      onClick={() => void handleCopy()}
      className="inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] text-slate-400 transition hover:bg-slate-100 hover:text-slate-600 cursor-pointer dark:hover:bg-slate-800 dark:hover:text-slate-200"
      title="复制回复"
    >
      {copied ? (
        <>
          <Check className="h-3 w-3 text-emerald-500" />
          已复制
        </>
      ) : (
        <>
          <Copy className="h-3 w-3" />
          复制
        </>
      )}
    </button>
  );
}

export function ManagerChatTab({
  pinToken,
  childId,
  childName,
  onWhispersChanged,
}: ManagerChatTabProps) {
  const { isDark } = useTheme();
  const location = useLocation();
  const navigate = useNavigate();
  const [messages, setMessages] = useState<ManagerMessageDTO[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [draft, setDraft] = useState('');
  const [sendingByChild, setSendingByChild] = useState<Record<string, boolean>>({});
  const sending = Boolean(sendingByChild[childId]);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const activeChildIdRef = useRef(childId);
  activeChildIdRef.current = childId;
  const [sendError, setSendError] = useState<string | null>(null);

  const isFullscreen = location.hash === '#manager-full';

  const handleToggleFullscreen = () => {
    if (isFullscreen) {
      navigate(location.pathname, { replace: true });
    } else {
      navigate(`${location.pathname}#manager-full`);
    }
  };

  useEffect(() => {
    if (!isFullscreen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        navigate(location.pathname, { replace: true });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isFullscreen, location.pathname, navigate]);

  useEffect(() => {
    let cancelled = false;
    setSendError(null);
    setHasMore(false);
    setNextCursor(null);
    void api
      .getManagerMessages(pinToken, childId, { limit: 30 })
      .then((res) => {
        if (!cancelled) {
          setMessages(res.messages);
          setHasMore(res.hasMore);
          setNextCursor(res.nextCursor);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setSendError(err instanceof Error ? err.message : '加载对话记录失败');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [pinToken, childId]);

  const handleLoadEarlier = async (): Promise<boolean> => {
    if (!hasMore || !nextCursor || loadingMore) return false;
    const targetChildId = childId;
    setLoadingMore(true);
    setSendError(null);
    let prepended = false;
    try {
      const res = await api.getManagerMessages(pinToken, targetChildId, {
        limit: 30,
        before: nextCursor,
      });
      if (activeChildIdRef.current !== targetChildId) return false;
      setMessages((prev) => {
        const existingIds = new Set(prev.map((m) => m.id));
        const older = res.messages.filter((m) => !existingIds.has(m.id));
        if (older.length > 0) {
          prepended = true;
          return [...older, ...prev];
        }
        return prev;
      });
      setHasMore(res.hasMore);
      setNextCursor(res.nextCursor);
      return prepended;
    } catch (err) {
      if (activeChildIdRef.current === targetChildId) {
        setSendError(err instanceof Error ? err.message : '加载更早对话失败');
      }
      return false;
    } finally {
      setLoadingMore(false);
    }
  };

  // Auto-resize composer textarea up to 140px
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
  }, [draft]);

  const handleSend = async (text?: string) => {
    const content = (text ?? draft).trim();
    if (!content || sending) return;
    const targetChildId = childId;
    const prevDraft = draft;
    setDraft('');
    setSendError(null);
    setSendingByChild((prev) => ({ ...prev, [targetChildId]: true }));
    try {
      const res = await api.sendManagerMessage(pinToken, targetChildId, content);
      if (activeChildIdRef.current === targetChildId) {
        setMessages((prev) => {
          const existingIds = new Set(prev.map((m) => m.id));
          const additions = [res.userMessage, res.replyMessage].filter(
            (m) => !existingIds.has(m.id),
          );
          return additions.length > 0 ? [...prev, ...additions] : prev;
        });
      }
      if (
        res.replyMessage.toolActions.some(
          (a) =>
            a.tool === 'create_whisper' ||
            a.tool === 'update_whisper' ||
            a.tool === 'archive_whisper',
        )
      ) {
        onWhispersChanged?.();
      }
    } catch (err) {
      if (activeChildIdRef.current === targetChildId) {
        if (!text) setDraft(prevDraft);
        setSendError(err instanceof Error ? err.message : '发送失败，请稍后重试');
      }
    } finally {
      setSendingByChild((prev) => ({ ...prev, [targetChildId]: false }));
    }
  };

  const handleClear = async () => {
    const targetChildId = childId;
    try {
      await api.clearManagerMessages(pinToken, targetChildId);
      if (activeChildIdRef.current === targetChildId) {
        setMessages([]);
        setHasMore(false);
        setNextCursor(null);
      }
    } catch (err) {
      if (activeChildIdRef.current === targetChildId) {
        setSendError(err instanceof Error ? err.message : '清空对话失败');
      }
    }
  };

  const handleComposerKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void handleSend();
    }
  };

  return (
    <div
      className={cn(
        'flex min-h-0 flex-1 flex-col overflow-hidden backdrop-blur-md',
        isFullscreen
          ? 'fixed inset-0 z-50 rounded-none border-0 shadow-none'
          : 'rounded-3xl border border-white/90 bg-white/80 shadow-[0_10px_35px_rgb(15,23,42,0.055)] dark:border-slate-700/70 dark:bg-slate-900/80 dark:shadow-[0_10px_35px_rgb(0,0,0,0.3)]',
      )}
      style={
        isFullscreen
          ? {
              background: isDark
                ? 'radial-gradient(circle at 18% 6%, rgba(245,158,11,0.12) 0%, transparent 45%), radial-gradient(circle at 86% 12%, rgba(56,189,248,0.12) 0%, transparent 45%), #0F1420'
                : 'radial-gradient(circle at 18% 6%, #FEF3C755 0%, transparent 45%), radial-gradient(circle at 86% 12%, #E0F2FE66 0%, transparent 45%), #FDFBF7',
            }
          : undefined
      }
    >
      {/* Agent Chat Header */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-200/60 bg-white/75 px-4 py-3 backdrop-blur-md sm:px-5 dark:border-slate-800 dark:bg-slate-900/75">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-b from-sky-400 to-sky-500 text-white shadow-sm shadow-sky-400/30 ring-2 ring-white dark:ring-slate-800">
            <Bot className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h2 className="truncate text-sm font-extrabold tracking-tight text-slate-900 sm:text-base dark:text-slate-100">
              角色管理者 AI（幕后管家）
            </h2>
            <p className="truncate text-xs text-slate-500 dark:text-slate-400">
              查询 {childName} 近况、伙伴人设与防沉迷状态，或安排悄悄话 · 独立存储不入角色记忆
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {messages.length > 0 && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => void handleClear()}
              className="h-8 px-2.5 text-xs text-slate-500 hover:border-rose-200 hover:text-rose-600 dark:text-slate-400 dark:hover:border-rose-500/40 dark:hover:text-rose-400"
              title="清空对话记录"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">清空</span>
            </Button>
          )}
          <Button
            variant="outline"
            size="sm"
            onClick={handleToggleFullscreen}
            className="h-8 px-2.5 text-xs text-slate-700 dark:text-slate-200"
            title={isFullscreen ? '退出全屏' : '全屏放大'}
            aria-label={isFullscreen ? '退出全屏' : '全屏放大'}
          >
            {isFullscreen ? (
              <>
                <Minimize2 className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">退出全屏</span>
              </>
            ) : (
              <>
                <Maximize2 className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">全屏</span>
              </>
            )}
          </Button>
        </div>
      </div>

      {/* Scrollable Message Viewport powered by use-stick-to-bottom */}
      <StickToBottom
        className="relative flex min-h-0 flex-1 flex-col overflow-y-auto bg-gradient-to-b from-amber-50/25 via-transparent to-sky-50/20 dark:from-amber-500/5 dark:via-transparent dark:to-sky-500/5"
        resize="smooth"
        initial="instant"
      >
        <StickToBottom.Content
          className={cn(
            'mx-auto flex w-full flex-col gap-4 px-3 py-4 sm:px-5 sm:py-5',
            isFullscreen ? 'max-w-4xl' : 'max-w-full',
          )}
        >
          {hasMore && (
            <LoadEarlierButton loadingMore={loadingMore} onLoadEarlier={handleLoadEarlier} />
          )}
          {messages.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-5 py-10 text-center sm:py-16">
              <div className="relative flex flex-col items-center">
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute -inset-3 rounded-full bg-sky-300/25 blur-xl dark:bg-sky-500/20"
                />
                <div className="relative flex h-16 w-16 items-center justify-center rounded-full bg-gradient-to-b from-sky-400 to-sky-500 text-white shadow-lg shadow-sky-400/30 ring-4 ring-white dark:ring-slate-800">
                  <Bot className="h-8 w-8" />
                </div>
              </div>
              <div className="max-w-md space-y-1.5">
                <p className="text-base font-extrabold tracking-tight text-slate-900 dark:text-slate-100">
                  你好！我是所有伙伴的幕后管家
                </p>
                <p className="text-xs leading-relaxed text-slate-500 sm:text-sm dark:text-slate-400">
                  我可以帮你查询 {childName} 的情绪摘要、各伙伴人设详情、安全告警与防沉迷时长，也可以一句话创建或修改悄悄话。
                </p>
              </div>
              <div className="grid w-full max-w-xl grid-cols-1 gap-2.5 sm:grid-cols-2">
                {QUICK_PROMPTS.map((q) => (
                  <button
                    key={q}
                    type="button"
                    disabled={sending}
                    onClick={() => void handleSend(q)}
                    className="flex items-start gap-2.5 rounded-2xl border border-white/90 bg-white/85 px-4 py-3 text-left text-xs font-semibold text-slate-700 shadow-xs backdrop-blur-sm transition-all hover:-translate-y-0.5 hover:border-amber-300/80 hover:bg-white hover:shadow-sm active:scale-[0.98] cursor-pointer disabled:opacity-50 dark:border-slate-700/70 dark:bg-slate-800/80 dark:text-slate-200 dark:hover:border-amber-500/50 dark:hover:bg-slate-800"
                  >
                    <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-500" />
                    <span>{q}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((m) => {
              const isParent = m.role === 'parent';
              return (
                <div
                  key={m.id}
                  className={cn('flex items-start gap-2.5', isParent ? 'flex-row-reverse' : 'flex-row')}
                >
                  <div
                    className={cn(
                      'mt-0.5 hidden h-8 w-8 shrink-0 items-center justify-center rounded-full shadow-xs ring-2 ring-white sm:flex dark:ring-slate-800',
                      isParent
                        ? 'bg-slate-900 text-white dark:bg-slate-700 dark:text-slate-100'
                        : 'bg-gradient-to-b from-sky-400 to-sky-500 text-white',
                    )}
                  >
                    {isParent ? <User className="h-4 w-4" /> : <Bot className="h-4 w-4" />}
                  </div>

                  <div
                    className={cn(
                      'flex min-w-0 max-w-[92%] flex-col sm:max-w-[82%]',
                      isParent ? 'items-end' : 'items-start',
                    )}
                  >
                    {m.toolActions.length > 0 && (
                      <div className="mb-1.5 flex flex-wrap gap-1.5">
                        {m.toolActions.map((act, i) => (
                          <Badge
                            key={i}
                            variant="secondary"
                            className="border border-emerald-200/80 bg-emerald-50/90 text-[11px] font-semibold text-emerald-800 shadow-2xs dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300"
                          >
                            <Wrench className="mr-1 h-3 w-3 shrink-0 text-emerald-600 dark:text-emerald-400" />
                            {act.summary}
                          </Badge>
                        ))}
                      </div>
                    )}

                    <div
                      className={cn(
                        'w-full px-4 py-3 sm:px-4.5',
                        isParent
                          ? 'rounded-3xl rounded-tr-lg bg-slate-900 text-sm leading-relaxed whitespace-pre-wrap break-words text-white shadow-sm dark:border dark:border-slate-600/50 dark:bg-slate-700/90 dark:text-slate-50'
                          : 'rounded-3xl rounded-tl-lg border border-white/90 bg-white/90 shadow-xs backdrop-blur-sm dark:border-slate-700/70 dark:bg-slate-800/85',
                      )}
                    >
                      {isParent ? m.content : <ManagerMarkdown content={m.content} />}
                    </div>

                    {!isParent && (
                      <div className="mt-1 flex items-center gap-2 pl-1">
                        <CopyReplyButton text={m.content} />
                      </div>
                    )}
                  </div>
                </div>
              );
            })
          )}

          {sending && (
            <div className="flex items-center gap-2.5">
              <div className="hidden h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-b from-sky-400 to-sky-500 text-white shadow-xs ring-2 ring-white sm:flex dark:ring-slate-800">
                <Bot className="h-4 w-4" />
              </div>
              <div className="inline-flex items-center gap-2 rounded-full border border-white/90 bg-white/90 px-4 py-2 text-xs font-semibold text-slate-600 shadow-xs backdrop-blur-sm dark:border-slate-700/70 dark:bg-slate-800/85 dark:text-slate-300">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-500" />
                管理者 AI 正在查阅档案并处理...
              </div>
            </div>
          )}
        </StickToBottom.Content>

        <ScrollToBottomButton />
      </StickToBottom>

      {/* Multiline Composer Footer */}
      <div className="shrink-0 border-t border-slate-200/60 bg-white/75 px-3 py-3 backdrop-blur-md sm:px-5 sm:py-3.5 dark:border-slate-800 dark:bg-slate-900/75">
        {sendError && (
          <div className="mx-auto mb-2 max-w-4xl rounded-2xl border border-rose-200 bg-rose-50/90 px-3.5 py-2 text-xs font-medium text-rose-700 dark:border-rose-500/35 dark:bg-rose-500/15 dark:text-rose-300">
            {sendError}
          </div>
        )}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleSend();
          }}
          className={cn(
            'mx-auto flex items-end gap-2 rounded-3xl border border-white/90 bg-white/90 p-1.5 shadow-sm focus-within:border-amber-300 focus-within:bg-white focus-within:ring-2 focus-within:ring-amber-200/60 transition-all dark:border-slate-700/80 dark:bg-slate-800/90 dark:focus-within:border-amber-500/60 dark:focus-within:bg-slate-800 dark:focus-within:ring-amber-500/20',
            isFullscreen ? 'max-w-4xl' : 'max-w-full',
          )}
        >
          <textarea
            ref={textareaRef}
            rows={1}
            placeholder="输入想了解的情况，或直接吩咐安排悄悄话...（Enter 发送，Shift+Enter 换行）"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={handleComposerKeyDown}
            disabled={sending}
            className="max-h-[140px] min-w-0 flex-1 resize-none bg-transparent px-3 py-2 text-sm text-slate-800 placeholder:text-slate-400 focus:outline-none disabled:opacity-50 dark:text-slate-100 dark:placeholder:text-slate-500"
          />
          <Button
            type="submit"
            variant="warm"
            size="sm"
            disabled={sending || !draft.trim()}
            className="h-9 shrink-0 px-4"
          >
            <Send className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">发送</span>
          </Button>
        </form>
      </div>
    </div>
  );
}

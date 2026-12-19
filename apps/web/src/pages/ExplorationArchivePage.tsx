import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import type { CharacterArchiveDTO, ExplorationCardDTO } from '@buddy/shared';
import { ArrowLeft, BookOpen, Loader2, Printer, Sparkles, Trash2 } from 'lucide-react';
import { ThemeCycleButton } from '@/components/ThemeToggle';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useChildRoster } from '@/contexts/ChildRosterContext';
import { useTheme } from '@/contexts/ThemeContext';
import { applyCanvasTheme } from '@/lib/canvasTheme';
import { api } from '@/lib/api';

const STAGE_LABEL: Record<string, string> = {
  first_meet: '初次见面',
  familiar: '熟悉伙伴',
  best_friend: '铁杆好友',
};

function buildSafePrintHtml(rawHtml: string): string {
  const parser = new DOMParser();
  const doc = parser.parseFromString(rawHtml, 'text/html');

  // Remove executable / active elements and untrusted meta directives
  doc
    .querySelectorAll('script, iframe, object, embed, base, meta[http-equiv]')
    .forEach((el) => el.remove());

  // Strip inline event handlers and javascript: URLs from all elements
  doc.querySelectorAll('*').forEach((el) => {
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      const val = attr.value.trim().toLowerCase();
      if (
        name.startsWith('on') ||
        ((name === 'href' || name === 'src' || name === 'xlink:href' || name === 'action') &&
          val.startsWith('javascript:'))
      ) {
        el.removeAttribute(attr.name);
      }
    }
  });

  const styles = Array.from(doc.head.querySelectorAll('style'))
    .map((s) => s.outerHTML)
    .join('\n');
  const cspMeta =
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src data:; font-src data:; form-action \'none\'; base-uri \'none\';">';
  return `<!DOCTYPE html><html><head><meta charset="UTF-8">${cspMeta}${styles}</head><body>${doc.body.innerHTML}</body></html>`;
}

function printCardHtml(card: ExplorationCardDTO) {
  const win = window.open('', '_blank', 'width=860,height=720');
  if (!win) return;
  win.opener = null;
  win.document.open();
  win.document.write(buildSafePrintHtml(card.htmlContent));
  win.document.close();
  win.focus();
  setTimeout(() => {
    win.print();
  }, 350);
}

export function ExplorationArchivePage() {
  const { slug, cardId } = useParams<{ slug: string; cardId?: string }>();
  const navigate = useNavigate();
  const { child, characters, loading: rosterLoading } = useChildRoster();
  const { isDark, resolvedTheme } = useTheme();

  const [archive, setArchive] = useState<CharacterArchiveDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedCard, setSelectedCard] = useState<ExplorationCardDTO | null>(null);
  const [cardLoading, setCardLoading] = useState(false);
  const [cardError, setCardError] = useState<string | null>(null);
  const loadSeqRef = useRef(0);
  const cardCacheRef = useRef<Map<string, ExplorationCardDTO>>(new Map());

  const activeChar =
    characters.find((c) => c.slug === slug) ??
    characters.find((c) => c.id === slug) ??
    null;

  useEffect(() => {
    if (!rosterLoading && (!child || !activeChar)) {
      navigate('/', { replace: true });
    }
  }, [rosterLoading, child, activeChar, navigate]);

  const loadArchive = useCallback(async () => {
    if (!child || !activeChar) return;
    const seq = ++loadSeqRef.current;
    setLoading(true);
    setLoadError(null);
    try {
      const res = await api.getCharacterArchive(child.id, activeChar.id, { limit: 12 });
      if (seq !== loadSeqRef.current) return;
      setArchive(res.archive);
    } catch (err) {
      if (seq === loadSeqRef.current) {
        setLoadError(err instanceof Error ? err.message : '加载探索档案失败');
      }
    } finally {
      if (seq === loadSeqRef.current) {
        setLoading(false);
      }
    }
  }, [child, activeChar]);

  useEffect(() => {
    cardCacheRef.current.clear();
    void loadArchive();
  }, [loadArchive]);

  useEffect(() => {
    if (!child || !cardId) {
      setSelectedCard(null);
      setCardLoading(false);
      setCardError(null);
      return;
    }

    const cached = cardCacheRef.current.get(cardId);
    if (cached) {
      setSelectedCard(cached);
      setCardLoading(false);
      setCardError(null);
      return;
    }

    let cancelled = false;
    setCardLoading(true);
    setCardError(null);
    setSelectedCard(null);
    void api
      .getExplorationCard(child.id, cardId)
      .then((res) => {
        if (cancelled) return;
        cardCacheRef.current.set(cardId, res.card);
        setSelectedCard(res.card);
      })
      .catch((err) => {
        if (!cancelled) {
          setCardError(err instanceof Error ? err.message : '加载卡片详情失败');
        }
      })
      .finally(() => {
        if (!cancelled) setCardLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [child, cardId]);

  const handleLoadMore = async () => {
    if (!child || !activeChar || !archive?.hasMoreCards || !archive.nextCardsCursor || loadingMore) {
      return;
    }
    const seq = loadSeqRef.current;
    setLoadingMore(true);
    setLoadError(null);
    try {
      const res = await api.getCharacterArchive(child.id, activeChar.id, {
        limit: 12,
        cursor: archive.nextCardsCursor,
      });
      if (seq !== loadSeqRef.current) return;
      setArchive((prev) => {
        if (!prev) return res.archive;
        const existingIds = new Set(prev.cards.map((c) => c.id));
        const nextCards = res.archive.cards.filter((c) => !existingIds.has(c.id));
        return {
          ...res.archive,
          cards: [...prev.cards, ...nextCards],
        };
      });
    } catch (err) {
      if (seq === loadSeqRef.current) {
        setLoadError(err instanceof Error ? err.message : '加载更多卡片失败');
      }
    } finally {
      if (seq === loadSeqRef.current) {
        setLoadingMore(false);
      }
    }
  };

  const handleDelete = async (id: string) => {
    if (!child || !activeChar) return;
    await api.deleteExplorationCard(child.id, id);
    cardCacheRef.current.delete(id);
    if (cardId === id) {
      setSelectedCard(null);
      navigate(`/chat/${encodeURIComponent(activeChar.slug)}/archive`, { replace: true });
    }
    setArchive((prev) =>
      prev
        ? {
            ...prev,
            cards: prev.cards.filter((c) => c.id !== id),
            cardsTotal: Math.max(0, prev.cardsTotal - 1),
          }
        : prev,
    );
  };

  if (rosterLoading || !activeChar) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-[#FFFDF7] text-slate-500 dark:bg-[#0F1420] dark:text-slate-400">
        正在打开探索档案...
      </div>
    );
  }

  const chatPath = `/chat/${encodeURIComponent(activeChar.slug)}`;
  const archivePath = `${chatPath}/archive`;

  return (
    <div
      className="min-h-dvh w-full max-w-full overflow-x-hidden px-2 py-3 sm:px-6 sm:py-8"
      style={{
        background: isDark
          ? `radial-gradient(circle at 50% 10%, ${activeChar.lore.themeColor}22 0%, #0F1420 55%, ${activeChar.lore.themeColor}12 100%)`
          : `radial-gradient(circle at 50% 10%, ${activeChar.lore.themeColor}1A 0%, #FFFDF7 52%, ${activeChar.lore.themeColor}10 100%)`,
      }}
    >
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-5">
        {/* Top Bar */}
        <header className="flex items-start gap-3">
          <button
            type="button"
            onClick={() => navigate(cardId ? archivePath : chatPath)}
            aria-label={cardId ? '返回列表' : `返回 ${activeChar.name}`}
            title={cardId ? '返回列表' : `返回 ${activeChar.name}`}
            className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/90 bg-white/85 text-slate-700 shadow-xs backdrop-blur-md transition-all hover:bg-white active:scale-95 dark:border-slate-700/80 dark:bg-slate-800/85 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>

          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="flex items-center gap-1.5 truncate text-lg font-extrabold text-slate-900 dark:text-slate-100 sm:text-xl">
                <BookOpen className="h-5 w-5 shrink-0 text-amber-500" />
                <span className="truncate">和「{activeChar.name}」的探索档案</span>
              </h1>
              {archive && (
                <Badge
                  variant="secondary"
                  className="border border-white/80 bg-white/85 text-xs font-semibold text-slate-700 shadow-2xs dark:border-slate-700/80 dark:bg-slate-800/85 dark:text-slate-200"
                >
                  {STAGE_LABEL[archive.relationshipStage] ?? '成长伙伴'}
                </Badge>
              )}
            </div>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              这里收藏着你们一起画过的画布作品和共同小回忆（其他伙伴看不到哦）。
            </p>
          </div>

          <ThemeCycleButton className="mt-0.5 shrink-0" />
        </header>

        {loadError && (
          <div className="flex items-center justify-between gap-3 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 dark:border-rose-500/35 dark:bg-rose-950/50 dark:text-rose-300">
            <span>{loadError}</span>
            <Button type="button" variant="outline" size="sm" onClick={() => void loadArchive()}>
              重试
            </Button>
          </div>
        )}

        {loading && (
          <p className="py-12 text-center text-sm text-slate-400">正在打开探索档案...</p>
        )}

        {/* Card Detail View (/chat/:slug/archive/:cardId) */}
        {cardId && cardLoading && (
          <div className="flex items-center justify-center gap-2 py-12 text-sm text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin" />
            正在打开探索卡片...
          </div>
        )}

        {cardId && !cardLoading && cardError && (
          <div className="flex items-center justify-between gap-3 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 dark:border-rose-500/35 dark:bg-rose-950/50 dark:text-rose-300">
            <span>{cardError}</span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => navigate(archivePath, { replace: true })}
            >
              返回列表
            </Button>
          </div>
        )}

        {cardId && !cardLoading && selectedCard && (
          <div className="space-y-2 rounded-2xl border border-white/90 bg-white/85 p-2 shadow-[0_8px_30px_rgb(15,23,42,0.05)] backdrop-blur-md dark:border-slate-700/70 dark:bg-slate-900/80 dark:shadow-[0_10px_34px_rgb(0,0,0,0.4)] sm:space-y-3 sm:rounded-3xl sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <h2 className="truncate text-base font-bold text-slate-900 dark:text-slate-100 sm:text-lg">
                  {selectedCard.title}
                </h2>
                <p className="text-xs text-slate-400">{selectedCard.createdAt.slice(0, 10)}</p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <Button size="sm" onClick={() => printCardHtml(selectedCard)}>
                  <Printer className="h-4 w-4" />
                  <span className="hidden sm:inline">打印 / 导出 PDF</span>
                  <span className="sm:hidden">打印</span>
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-rose-500 dark:text-rose-400"
                  onClick={() => void handleDelete(selectedCard.id)}
                >
                  <Trash2 className="h-4 w-4" />
                  删除
                </Button>
              </div>
            </div>
            <div className="overflow-hidden rounded-2xl border border-slate-200/90 bg-white dark:border-slate-800 dark:bg-[#111318]">
              <iframe
                title={selectedCard.title}
                sandbox="allow-scripts"
                srcDoc={applyCanvasTheme(selectedCard.htmlContent, resolvedTheme)}
                className="h-[68dvh] min-h-[380px] w-full border-0 bg-white dark:bg-[#111318]"
              />
            </div>
          </div>
        )}

        {/* Archive Overview (/chat/:slug/archive) */}
        {!cardId && !loading && archive && (
          <div className="space-y-6">
            {/* Saved Exploration Cards */}
            <section className="rounded-3xl border border-white/90 bg-white/80 p-4 shadow-[0_8px_30px_rgb(15,23,42,0.05)] backdrop-blur-md dark:border-slate-700/70 dark:bg-slate-900/80 dark:shadow-[0_10px_34px_rgb(0,0,0,0.35)] sm:p-6">
              <h2 className="mb-3 flex items-center gap-1.5 text-sm font-bold text-slate-700 dark:text-slate-200">
                <Sparkles className="h-4 w-4 text-slate-400 dark:text-slate-500" />
                探索卡片收藏（{archive.cardsTotal}）
              </h2>
              {archive.cards.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50/60 p-6 text-center text-sm text-slate-500 dark:border-slate-700 dark:bg-slate-800/40 dark:text-slate-400">
                  还没有收藏画布作品哦～聊天时让伙伴画一张并点收藏，就会出现在这里！
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {archive.cards.map((card) => (
                      <button
                        key={card.id}
                        type="button"
                        onClick={() => navigate(`${archivePath}/${encodeURIComponent(card.id)}`)}
                        className="flex w-full flex-col items-start rounded-2xl border border-slate-200/90 bg-white p-4 text-left transition-all hover:border-slate-300 hover:shadow-sm active:scale-[0.99] dark:border-slate-700/80 dark:bg-slate-800/75 dark:hover:border-slate-500 cursor-pointer"
                      >
                        <div className="flex w-full items-center justify-between gap-2">
                          <span className="truncate font-bold text-slate-800 dark:text-slate-100">{card.title}</span>
                          <span className="shrink-0 text-xs text-slate-400">
                            {card.createdAt.slice(0, 10)}
                          </span>
                        </div>
                        {card.summary && (
                          <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                            {card.summary}
                          </p>
                        )}
                        {card.quizQuestion && (
                          <p className="mt-2 text-xs font-medium text-slate-500 dark:text-slate-400">
                            思考题：{card.quizQuestion}
                          </p>
                        )}
                      </button>
                    ))}
                  </div>
                  {archive.hasMoreCards && (
                    <div className="mt-4 flex justify-center">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="rounded-full"
                        disabled={loadingMore}
                        onClick={() => void handleLoadMore()}
                      >
                        {loadingMore && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                        {loadingMore
                          ? '正在加载...'
                          : `加载更多卡片（已展示 ${archive.cards.length} / ${archive.cardsTotal}）`}
                      </Button>
                    </div>
                  )}
                </>
              )}
            </section>

            {/* Shared Highlights & Promises */}
            <section className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="rounded-3xl border border-white/90 bg-white/80 p-4 shadow-[0_8px_30px_rgb(15,23,42,0.05)] backdrop-blur-md dark:border-slate-700/70 dark:bg-slate-900/80 dark:shadow-[0_10px_34px_rgb(0,0,0,0.35)] sm:p-5">
                <h2 className="mb-2.5 text-sm font-bold text-slate-700 dark:text-slate-200">共同小回忆</h2>
                {archive.highlights.length === 0 ? (
                  <p className="text-xs text-slate-400">多聊几次就会记下你们的精彩瞬间啦～</p>
                ) : (
                  <ul className="space-y-1.5 text-sm text-slate-700 dark:text-slate-200">
                    {archive.highlights.map((h, i) => (
                      <li key={i} className="rounded-xl bg-amber-50/60 px-3 py-2 dark:bg-amber-500/10">
                        ✨ {h}
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="rounded-3xl border border-white/90 bg-white/80 p-4 shadow-[0_8px_30px_rgb(15,23,42,0.05)] backdrop-blur-md dark:border-slate-700/70 dark:bg-slate-900/80 dark:shadow-[0_10px_34px_rgb(0,0,0,0.35)] sm:p-5">
                <h2 className="mb-2.5 text-sm font-bold text-slate-700 dark:text-slate-200">
                  一起探索过的主题 & 小约定
                </h2>
                {archive.exploredTopics.length === 0 && archive.promises.length === 0 ? (
                  <p className="text-xs text-slate-400">快来问问十万个为什么吧！</p>
                ) : (
                  <div className="space-y-2.5">
                    <div className="flex flex-wrap gap-1.5">
                      {archive.exploredTopics.map((t, i) => (
                        <Badge key={i} variant="secondary">
                          {t}
                        </Badge>
                      ))}
                    </div>
                    {archive.promises.map((p, i) => (
                      <p key={i} className="rounded-xl bg-slate-50 px-3 py-1.5 text-xs text-slate-600 dark:bg-slate-800/80 dark:text-slate-300">
                        🤝 {p}
                      </p>
                    ))}
                  </div>
                )}
              </div>
            </section>
          </div>
        )}
      </div>
    </div>
  );
}

import { useEffect, useMemo, useRef, useState } from 'react';
import type { CanvasPhase, CanvasStateDTO } from '@buddy/shared';
import {
  Bookmark,
  BookmarkCheck,
  Check,
  Loader2,
  Maximize2,
  Minimize2,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useTheme } from '@/contexts/ThemeContext';
import { applyCanvasTheme } from '@/lib/canvasTheme';
import { cn } from '@/lib/utils';

interface ScienceCanvasProps {
  canvas: CanvasStateDTO;
  onSaveCard: (diagramId: string) => void;
  onDismiss: () => void;
  onRetryDraw: () => void;
  fullscreen?: boolean;
  onToggleFullscreen?: () => void;
}

const PHASES: Array<{ key: CanvasPhase; label: string }> = [
  { key: 'thinking', label: '思考中' },
  { key: 'drawing', label: '绘制中' },
  { key: 'done', label: '已完成' },
];

const DONE_BADGE_HOLD_MS = 3000;

function formatTokens(tokens: number): string {
  return Math.max(0, Math.round(tokens)).toLocaleString('en-US');
}

function formatElapsed(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  return `${Math.floor(seconds / 60)}m${String(seconds % 60).padStart(2, '0')}s`;
}

export function ScienceCanvas({
  canvas,
  onSaveCard,
  onDismiss,
  onRetryDraw,
  fullscreen = false,
  onToggleFullscreen,
}: ScienceCanvasProps) {
  const { resolvedTheme } = useTheme();
  const isSaved = Boolean(canvas.savedCardId);
  const isGenerating = canvas.status === 'generating';
  const isFailed = canvas.status === 'failed';
  const hasHtml = Boolean(canvas.htmlContent);
  const phase: CanvasPhase = canvas.phase ?? (canvas.status === 'ready' ? 'done' : 'thinking');
  const activeIndex = PHASES.findIndex((p) => p.key === phase);
  const outputTokens = canvas.outputTokens ?? 0;

  const themedHtml = useMemo(
    () => (canvas.htmlContent ? applyCanvasTheme(canvas.htmlContent, resolvedTheme) : ''),
    [canvas.htmlContent, resolvedTheme],
  );

  // Elapsed time: tick while generating, freeze at the moment drawing completes.
  // Keep a stable start even if the hook omitted `startedAtMs`.
  const fallbackStartRef = useRef(Date.now());
  const startedAtMs = canvas.startedAtMs ?? fallbackStartRef.current;
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [finishedAtMs, setFinishedAtMs] = useState<number | null>(null);

  useEffect(() => {
    if (canvas.status !== 'generating') return;
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [canvas.status, canvas.diagramId]);

  useEffect(() => {
    setFinishedAtMs(canvas.status === 'ready' ? Date.now() : null);
  }, [canvas.status, canvas.diagramId]);

  const elapsedSec = Math.max(0, Math.floor(((finishedAtMs ?? nowMs) - startedAtMs) / 1000));

  // The "已完成 · N tokens" readout lingers briefly, then hands the header back to the title.
  const [statusVisible, setStatusVisible] = useState(true);
  useEffect(() => {
    if (canvas.status === 'failed') {
      setStatusVisible(false);
      return;
    }
    if (canvas.status !== 'ready') {
      setStatusVisible(true);
      return;
    }
    const timer = window.setTimeout(() => setStatusVisible(false), DONE_BADGE_HOLD_MS);
    return () => window.clearTimeout(timer);
  }, [canvas.status, canvas.diagramId]);

  const statusText = isGenerating
    ? `${phase === 'thinking' ? '思考中' : '绘制中'}，已输出约 ${formatTokens(outputTokens)} tokens`
    : isFailed
      ? '绘制失败'
    : `已完成，共 ${formatTokens(outputTokens)} tokens，用时 ${formatElapsed(elapsedSec)}`;

  return (
    <div
      className={cn(
        'flex h-full min-h-0 w-full flex-col overflow-hidden bg-white dark:bg-[#111318]',
        fullscreen
          ? 'fixed inset-0 z-50 rounded-none border-0 shadow-none'
          : 'rounded-xl border border-slate-200/90 shadow-sm dark:border-slate-800 sm:rounded-2xl',
      )}
    >
      {/* Compact header: title + actions */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-200/80 bg-slate-50/80 px-2 py-1 dark:border-slate-800 dark:bg-[#161922] sm:px-4 sm:py-1.5">
        <div className="min-w-0 flex-1 truncate text-sm font-semibold tracking-tight text-slate-900 dark:text-slate-100 sm:text-[15px]">
          {canvas.title}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {canvas.status === 'ready' && (
            <Button
              size="sm"
              variant={isSaved ? 'secondary' : 'outline'}
              disabled={isSaved}
              onClick={() => onSaveCard(canvas.diagramId)}
              className="h-7 rounded-lg px-2 text-xs sm:h-8 sm:px-2.5"
            >
              {isSaved ? (
                <>
                  <BookmarkCheck className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span className="hidden sm:inline">已收藏</span>
                </>
              ) : (
                <>
                  <Bookmark className="h-3.5 w-3.5" />
                  <span>收藏</span>
                </>
              )}
            </Button>
          )}
          {onToggleFullscreen && (
            <Button
              size="sm"
              variant="ghost"
              onClick={onToggleFullscreen}
              className="h-7 rounded-lg px-1.5 text-slate-600 dark:text-slate-300 sm:h-8 sm:px-2"
              title={fullscreen ? '退出全屏' : '全屏查看'}
              aria-label={fullscreen ? '退出全屏' : '全屏查看'}
            >
              {fullscreen ? (
                <Minimize2 className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
              ) : (
                <Maximize2 className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
              )}
              <span className="hidden text-xs sm:inline">{fullscreen ? '退出全屏' : '全屏'}</span>
            </Button>
          )}
          <Button
            size="sm"
            variant="ghost"
            onClick={onDismiss}
            className="h-7 rounded-lg px-1.5 text-slate-500 dark:text-slate-400 sm:h-8 sm:px-2"
            title="收起画布"
            aria-label="收起画布"
          >
            <X className="h-4 w-4" />
            <span className="hidden text-xs sm:inline">收起</span>
          </Button>
        </div>
      </div>

      {/* Drawing status strip: phase steps + live token count + elapsed */}
      <div
        className={cn(
          'grid shrink-0 overflow-hidden transition-all duration-300 ease-out',
          statusVisible && !isFailed ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0',
        )}
      >
        <div className="min-h-0">
          <div className="flex items-center justify-between gap-2 border-b border-slate-200/70 bg-white px-2 py-1 dark:border-slate-800/80 dark:bg-[#111318] sm:px-4">
            <ol className="flex min-w-0 items-center gap-1 sm:gap-1.5" aria-label="绘制进度">
              {PHASES.map((item, idx) => {
                const isActive = idx === activeIndex;
                const isDone = idx < activeIndex || phase === 'done';
                return (
                  <li key={item.key} className="flex min-w-0 items-center gap-1">
                    <span
                      className={cn(
                        'flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[10px] transition-colors',
                        isActive && phase !== 'done' &&
                          'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900',
                        isActive && phase === 'done' &&
                          'bg-emerald-600 text-white dark:bg-emerald-500',
                        !isActive && isDone && 'bg-slate-200 text-slate-600 dark:bg-slate-700 dark:text-slate-300',
                        !isActive && !isDone && 'border border-slate-300 text-slate-400 dark:border-slate-700 dark:text-slate-600',
                      )}
                    >
                      {isActive && phase === 'thinking' && (
                        <Loader2 className="h-2.5 w-2.5 animate-spin" />
                      )}
                      {isActive && phase === 'drawing' && (
                        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-current" />
                      )}
                      {(isDone && !isActive) || (isActive && phase === 'done') ? (
                        <Check className="h-2.5 w-2.5" />
                      ) : (
                        !isActive && <span>{idx + 1}</span>
                      )}
                    </span>
                    <span
                      className={cn(
                        'truncate text-[11px] font-medium sm:text-xs',
                        isActive
                          ? 'text-slate-900 dark:text-slate-100'
                          : 'text-slate-400 dark:text-slate-500',
                      )}
                    >
                      {item.label}
                    </span>
                    {idx < PHASES.length - 1 && (
                      <span
                        aria-hidden
                        className="h-px w-2 bg-slate-200 dark:bg-slate-700 sm:w-3"
                      />
                    )}
                  </li>
                );
              })}
            </ol>
            <div className="flex shrink-0 items-center gap-1.5 text-[11px] tabular-nums text-slate-500 dark:text-slate-400 sm:text-xs">
              <span className="font-medium text-slate-700 dark:text-slate-200">
                {canvas.tokensExact ? '' : '≈ '}
                {formatTokens(outputTokens)}
                <span className="ml-0.5 font-normal text-slate-400 dark:text-slate-500">tokens</span>
              </span>
              <span aria-hidden className="text-slate-300 dark:text-slate-700">
                ·
              </span>
              <span>{formatElapsed(elapsedSec)}</span>
            </div>
          </div>
        </div>
      </div>

      <span className="sr-only" role="status" aria-live="polite">
        {statusText}
      </span>

      {/* Indeterminate progress hairline while generating */}
      {isGenerating && (
        <div className="h-0.5 w-full shrink-0 overflow-hidden bg-slate-100 dark:bg-slate-800">
          <div className="canvas-progress-runner h-full w-1/4 rounded-full bg-slate-900/75 dark:bg-slate-200/75" />
        </div>
      )}

      {/* Canvas Body */}
      <div className="relative min-h-0 flex-1 bg-white dark:bg-[#111318]">
        {isGenerating && !hasHtml && (
          <div className="flex h-full flex-col gap-2.5 p-2.5 sm:gap-4 sm:p-6" aria-hidden>
            <div className="h-3.5 w-1/3 animate-pulse rounded-full bg-slate-200/80 dark:bg-slate-800" />
            <div className="h-36 w-full animate-pulse rounded-2xl bg-slate-100 dark:bg-slate-800/70 sm:h-48" />
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <div className="h-16 animate-pulse rounded-xl bg-slate-100 dark:bg-slate-800/70" />
              <div className="h-16 animate-pulse rounded-xl bg-slate-100 dark:bg-slate-800/70" />
              <div className="hidden h-16 animate-pulse rounded-xl bg-slate-100 dark:bg-slate-800/70 sm:block" />
            </div>
            <div className="h-3 w-2/3 animate-pulse rounded-full bg-slate-200/70 dark:bg-slate-800/80" />
          </div>
        )}

        {canvas.status === 'failed' && (
          <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
            <p className="text-sm font-medium text-slate-700 dark:text-slate-200 sm:text-base">
              {canvas.errorMessage || '画笔刚刚卡了一下哦'}
            </p>
            <Button variant="outline" size="sm" onClick={onRetryDraw}>
              再画一次
            </Button>
          </div>
        )}

        {(canvas.status === 'ready' || isGenerating) && hasHtml && (
          <iframe
            title={canvas.title}
            sandbox="allow-scripts"
            srcDoc={themedHtml}
            className="h-full w-full border-0 bg-white dark:bg-[#111318]"
          />
        )}
      </div>
    </div>
  );
}

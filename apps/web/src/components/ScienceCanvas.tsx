import { useMemo } from 'react';
import type { CanvasStateDTO } from '@buddy/shared';
import { Bookmark, BookmarkCheck, Loader2, Maximize2, Minimize2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useTheme } from '@/contexts/ThemeContext';
import { applyCanvasTheme } from '@/lib/canvasTheme';
import { cn } from '@/lib/utils';

// The sandboxed document receives its own long presses, even in fullscreen.
const canvasGestures = `<style>
  body { -webkit-touch-callout: none; -webkit-user-select: none; user-select: none; }
  img { -webkit-user-drag: none; }
</style>
<script>document.addEventListener('contextmenu', event => event.preventDefault(), true)</script>`;

interface ScienceCanvasProps {
  canvas: CanvasStateDTO;
  onSaveCard: (diagramId: string) => void;
  onDismiss: () => void;
  onRetryDraw: () => void;
  fullscreen?: boolean;
  onToggleFullscreen?: () => void;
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
  const themedHtml = useMemo(
    () => {
      if (!canvas.htmlContent) return '';
      const html = applyCanvasTheme(canvas.htmlContent, resolvedTheme);
      return html.replace(/<\/head>/i, `${canvasGestures}</head>`);
    },
    [canvas.htmlContent, resolvedTheme],
  );

  return (
    <div
      className={cn(
        'flex h-full min-h-0 w-full flex-col overflow-hidden bg-white dark:bg-[#111318]',
        fullscreen
          ? 'fixed inset-0 z-50 rounded-none border-0 shadow-none'
          : 'rounded-3xl border-4 border-white shadow-lg dark:border-slate-800',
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
              className="h-10 min-w-10 rounded-xl px-2 text-xs sm:h-11 sm:px-2.5"
            >
              {isSaved ? (
                <>
                  <BookmarkCheck className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span>已收藏</span>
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
              className="h-10 min-w-10 rounded-xl px-1.5 text-slate-600 dark:text-slate-300 sm:h-11 sm:px-2"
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
            className="h-10 min-w-10 rounded-xl px-1.5 text-slate-500 dark:text-slate-400 sm:h-11 sm:px-2"
            title="收起画布"
            aria-label="收起画布"
          >
            <X className="h-4 w-4" />
            <span className="hidden text-xs sm:inline">收起</span>
          </Button>
        </div>
      </div>

      {isGenerating && (
        <div
          role="status"
          className="flex shrink-0 items-center justify-center gap-2 py-1.5 text-sm font-medium text-slate-600 dark:text-slate-200"
        >
          <Loader2 className="size-4 animate-spin" />
          {canvas.phase === 'thinking' ? '让我想想怎么画…' : '正在画啦，你可以继续说哦！'}
        </div>
      )}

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

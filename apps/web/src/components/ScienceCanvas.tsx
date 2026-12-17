import type { CanvasStateDTO } from '@buddy/shared';
import {
  Bookmark,
  BookmarkCheck,
  Loader2,
  Maximize2,
  Minimize2,
  Sparkles,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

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
  const isSaved = Boolean(canvas.savedCardId);

  return (
    <div
      className={cn(
        'flex h-full min-h-0 w-full flex-col overflow-hidden bg-white/95 dark:bg-slate-900/95',
        fullscreen
          ? 'fixed inset-0 z-50 rounded-none border-0 shadow-none'
          : 'rounded-2xl border-2 border-amber-200/80 shadow-md dark:border-amber-500/30 sm:rounded-3xl',
      )}
    >
      {/* Canvas Header */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-amber-100 bg-amber-50/80 px-3 py-2 dark:border-slate-700/80 dark:bg-slate-800/90 sm:px-5 sm:py-3">
        <div className="flex min-w-0 items-center gap-1.5 sm:gap-2">
          <Sparkles className="h-4 w-4 shrink-0 text-amber-500 sm:h-5 sm:w-5" />
          <div className="truncate text-sm font-bold text-slate-800 dark:text-slate-100 sm:text-base">
            {canvas.title}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1 sm:gap-2">
          {canvas.status === 'ready' && (
            <Button
              size="sm"
              variant={isSaved ? 'secondary' : 'default'}
              disabled={isSaved}
              onClick={() => onSaveCard(canvas.diagramId)}
              className="h-8 rounded-full px-2.5 text-xs sm:h-9 sm:px-3"
            >
              {isSaved ? (
                <>
                  <BookmarkCheck className="h-3.5 w-3.5 text-emerald-600 sm:h-4 sm:w-4" />
                  <span className="hidden xs:inline sm:inline">已收藏</span>
                </>
              ) : (
                <>
                  <Bookmark className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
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
              className="h-8 rounded-full px-2 text-slate-600 dark:text-slate-300 sm:h-9 sm:px-2.5"
              title={fullscreen ? '退出全屏' : '全屏查看'}
              aria-label={fullscreen ? '退出全屏' : '全屏查看'}
            >
              {fullscreen ? (
                <Minimize2 className="h-4 w-4" />
              ) : (
                <Maximize2 className="h-4 w-4" />
              )}
              <span className="hidden sm:inline">{fullscreen ? '退出全屏' : '全屏'}</span>
            </Button>
          )}
          <Button
            size="sm"
            variant="ghost"
            onClick={onDismiss}
            className="h-8 rounded-full px-2 text-slate-500 dark:text-slate-400 sm:h-9 sm:px-2.5"
            title="收起画布"
            aria-label="收起画布"
          >
            <X className="h-4 w-4" />
            <span className="hidden sm:inline">收起</span>
          </Button>
        </div>
      </div>

      {/* Canvas Body */}
      <div className="relative min-h-0 flex-1 bg-[#FFFDF7] dark:bg-slate-950">
        {canvas.status === 'generating' && (
          <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
            <div className="flex h-14 w-14 items-center justify-center rounded-full bg-amber-100 text-amber-600 dark:bg-amber-500/20 dark:text-amber-400 animate-pulse">
              <Loader2 className="h-7 w-7 animate-spin" />
            </div>
            <div className="max-w-sm">
              <p className="text-base font-bold text-slate-800 dark:text-slate-100 sm:text-lg">
                正在为你画「{canvas.title}」...
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 sm:text-sm">{canvas.summary}</p>
            </div>
          </div>
        )}

        {canvas.status === 'failed' && (
          <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
            <p className="text-sm font-semibold text-slate-700 dark:text-slate-200 sm:text-base">
              {canvas.errorMessage || '画笔刚刚卡了一下哦'}
            </p>
            <Button variant="outline" size="sm" onClick={onRetryDraw}>
              再画一次
            </Button>
          </div>
        )}

        {canvas.status === 'ready' && canvas.htmlContent && (
          <iframe
            title={canvas.title}
            sandbox="allow-scripts"
            srcDoc={canvas.htmlContent}
            className="h-full w-full border-0 bg-[#FFFDF7] transition-[filter] dark:brightness-90 dark:contrast-[0.98]"
          />
        )}
      </div>
    </div>
  );
}

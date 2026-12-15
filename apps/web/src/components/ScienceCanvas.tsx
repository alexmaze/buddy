import type { CanvasStateDTO } from '@buddy/shared';
import { Bookmark, BookmarkCheck, Loader2, Sparkles, X } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface ScienceCanvasProps {
  canvas: CanvasStateDTO;
  onSaveCard: (diagramId: string) => void;
  onDismiss: () => void;
  onRetryDraw: () => void;
}

export function ScienceCanvas({
  canvas,
  onSaveCard,
  onDismiss,
  onRetryDraw,
}: ScienceCanvasProps) {
  const isSaved = Boolean(canvas.savedCardId);

  return (
    <div className="flex h-full w-full flex-col overflow-hidden rounded-3xl border-2 border-amber-200/80 bg-white/95 shadow-lg">
      {/* Canvas Header */}
      <div className="flex items-center justify-between border-b border-amber-100 bg-amber-50/70 px-5 py-3">
        <div className="flex items-center gap-2 min-w-0">
          <Sparkles className="h-5 w-5 shrink-0 text-amber-500" />
          <div className="truncate font-bold text-slate-800">{canvas.title}</div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {canvas.status === 'ready' && (
            <Button
              size="sm"
              variant={isSaved ? 'secondary' : 'default'}
              disabled={isSaved}
              onClick={() => onSaveCard(canvas.diagramId)}
              className="rounded-full"
            >
              {isSaved ? (
                <>
                  <BookmarkCheck className="h-4 w-4 text-emerald-600" />
                  已收藏卡片
                </>
              ) : (
                <>
                  <Bookmark className="h-4 w-4" />
                  收藏卡片
                </>
              )}
            </Button>
          )}
          <Button
            size="sm"
            variant="ghost"
            onClick={onDismiss}
            className="rounded-full text-slate-500"
          >
            <X className="h-4 w-4" />
            收起
          </Button>
        </div>
      </div>

      {/* Canvas Body */}
      <div className="relative flex-1 min-h-[320px] bg-[#FFFDF7]">
        {canvas.status === 'generating' && (
          <div className="flex h-full min-h-[320px] flex-col items-center justify-center gap-4 p-8 text-center">
            <div className="flex h-16 w-16 items-center justify-center rounded-full bg-amber-100 text-amber-600 animate-pulse">
              <Loader2 className="h-8 w-8 animate-spin" />
            </div>
            <div>
              <p className="text-lg font-bold text-slate-800">正在为你画「{canvas.title}」...</p>
              <p className="mt-1 text-sm text-slate-500">{canvas.summary}</p>
            </div>
          </div>
        )}

        {canvas.status === 'failed' && (
          <div className="flex h-full min-h-[320px] flex-col items-center justify-center gap-3 p-8 text-center">
            <p className="text-base font-semibold text-slate-700">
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
            className="h-full min-h-[360px] w-full border-0 bg-transparent"
          />
        )}
      </div>
    </div>
  );
}

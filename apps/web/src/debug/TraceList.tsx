import type { DebugTraceRecord } from '@buddy/shared';
import { Scissors, Volume2, Wrench } from 'lucide-react';
import { formatClock, formatMs, SLOT_META, STATUS_META } from './debugUtils';

interface TraceListProps {
  traces: DebugTraceRecord[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}

export function TraceList({ traces, selectedId, onSelect }: TraceListProps) {
  if (traces.length === 0) {
    return (
      <div className="flex h-full flex-col items-center justify-center p-6 text-center text-xs text-slate-500">
        <p className="font-medium text-slate-400">暂无调用记录</p>
        <p className="mt-1 text-[11px]">发起任意对话、工具调用或画布生成后将实时显示在这里</p>
      </div>
    );
  }

  return (
    <div className="divide-y divide-slate-800/80">
      {traces.map((trace) => {
        const slot = SLOT_META[trace.slotId] ?? {
          label: trace.slotId,
          short: trace.slotId,
          badgeClass: 'bg-slate-700/50 text-slate-300 border-slate-600',
        };
        const status = STATUS_META[trace.status];
        const isSelected = trace.id === selectedId;

        return (
          <button
            key={trace.id}
            type="button"
            onClick={() => onSelect(trace.id)}
            className={`w-full px-3 py-2.5 text-left transition-colors ${
              isSelected
                ? 'bg-sky-500/15 ring-1 ring-inset ring-sky-500/40'
                : 'hover:bg-slate-800/50'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-1.5">
                <span className={`h-2 w-2 shrink-0 rounded-full ${status.dotClass}`} />
                <span
                  className={`shrink-0 rounded border px-1.5 py-0.5 font-mono text-[10px] leading-none ${slot.badgeClass}`}
                >
                  {slot.short}
                </span>
                <span className="truncate text-xs font-medium text-slate-200">
                  {trace.characterName || trace.modelId || slot.label}
                </span>
              </div>
              <span className="shrink-0 font-mono text-[10px] text-slate-500">
                {formatClock(trace.startedAt)}
              </span>
            </div>

            {trace.userInputPreview && (
              <div className="mt-1 truncate text-[11px] text-slate-400">
                {trace.userInputPreview}
              </div>
            )}

            <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 font-mono text-[10px] text-slate-400">
              <span>TTFT {formatMs(trace.ttftMs)}</span>
              <span>{trace.tokensPerSec ? `${trace.tokensPerSec} tok/s` : '— tok/s'}</span>
              <span>总 {formatMs(trace.durationMs)}</span>
              {trace.usage && (
                <span className="text-slate-500">
                  {trace.usage.input}→{trace.usage.output}
                </span>
              )}
              <span className="ml-auto flex items-center gap-1">
                {trace.toolCalls.length > 0 && (
                  <span
                    title={`${trace.toolCalls.length} 次工具调用`}
                    className="inline-flex items-center gap-0.5 rounded bg-violet-500/20 px-1 py-0.5 text-violet-300"
                  >
                    <Wrench className="h-2.5 w-2.5" />
                    {trace.toolCalls.length}
                  </span>
                )}
                {Boolean(trace.context?.prunedCount) && (
                  <span
                    title={`裁剪了 ${trace.context?.prunedCount} 条早期消息`}
                    className="inline-flex items-center rounded bg-amber-500/20 px-1 py-0.5 text-amber-300"
                  >
                    <Scissors className="h-2.5 w-2.5" />
                  </span>
                )}
                {trace.voice && (trace.voice.asrMs || trace.voice.ttsChunkCount > 0) && (
                  <span
                    title="包含语音链路指标"
                    className="inline-flex items-center rounded bg-emerald-500/20 px-1 py-0.5 text-emerald-300"
                  >
                    <Volume2 className="h-2.5 w-2.5" />
                  </span>
                )}
              </span>
            </div>
          </button>
        );
      })}
    </div>
  );
}

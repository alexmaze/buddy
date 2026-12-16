import { useState } from 'react';
import type { DebugToolCallRecord } from '@buddy/shared';
import { Check, Copy, Wrench } from 'lucide-react';
import { copyToClipboard, formatMs } from './debugUtils';

interface ToolsViewerProps {
  toolCalls: DebugToolCallRecord[];
}

export function ToolsViewer({ toolCalls }: ToolsViewerProps) {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const handleCopy = async (key: string, text: string) => {
    if (await copyToClipboard(text)) {
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1500);
    }
  };

  if (toolCalls.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-slate-800 py-10 text-xs text-slate-500">
        <Wrench className="mb-2 h-5 w-5 opacity-40" />
        本次调用未触发任何工具
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {toolCalls.map((tc, idx) => (
        <div
          key={`${tc.toolCallId}-${idx}`}
          className="overflow-hidden rounded-lg border border-slate-800 bg-slate-900/70"
        >
          <div className="flex items-center justify-between border-b border-slate-800 bg-slate-900 px-3 py-2">
            <div className="flex items-center gap-2">
              <span
                className={`h-2 w-2 rounded-full ${
                  tc.endedAt === undefined
                    ? 'bg-sky-400 animate-pulse'
                    : tc.isError
                      ? 'bg-rose-400'
                      : 'bg-emerald-400'
                }`}
              />
              <span className="font-mono text-xs font-semibold text-violet-300">{tc.name}</span>
              <span className="font-mono text-[10px] text-slate-500">{tc.toolCallId}</span>
            </div>
            <span className="font-mono text-[11px] text-slate-400">
              {tc.endedAt === undefined ? '执行中...' : formatMs(tc.durationMs)}
            </span>
          </div>

          <div className="space-y-2.5 p-3">
            <div>
              <div className="mb-1 flex items-center justify-between text-[11px] text-slate-400">
                <span>入参 (Arguments)</span>
                <button
                  type="button"
                  onClick={() => void handleCopy(`args-${tc.toolCallId}`, tc.argumentsJson)}
                  className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-slate-400 hover:bg-slate-800 hover:text-slate-200"
                >
                  {copiedKey === `args-${tc.toolCallId}` ? (
                    <Check className="h-3 w-3 text-emerald-400" />
                  ) : (
                    <Copy className="h-3 w-3" />
                  )}
                  复制
                </button>
              </div>
              <pre className="max-h-48 overflow-auto rounded bg-slate-950/90 p-2 font-mono text-[11px] text-slate-200">
                {tc.argumentsJson}
              </pre>
            </div>

            {tc.resultPreview !== undefined && (
              <div>
                <div className="mb-1 flex items-center justify-between text-[11px] text-slate-400">
                  <span className={tc.isError ? 'text-rose-300' : ''}>
                    返回结果 ({tc.isError ? 'Error' : 'Result'})
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      void handleCopy(`res-${tc.toolCallId}`, tc.resultPreview ?? '')
                    }
                    className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-slate-400 hover:bg-slate-800 hover:text-slate-200"
                  >
                    {copiedKey === `res-${tc.toolCallId}` ? (
                      <Check className="h-3 w-3 text-emerald-400" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                    复制
                  </button>
                </div>
                <pre
                  className={`max-h-56 overflow-auto rounded bg-slate-950/90 p-2 font-mono text-[11px] whitespace-pre-wrap break-words ${
                    tc.isError ? 'text-rose-300' : 'text-emerald-200/90'
                  }`}
                >
                  {tc.resultPreview}
                </pre>
              </div>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}

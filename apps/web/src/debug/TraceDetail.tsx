import { useEffect, useRef, useState } from 'react';
import type { DebugTraceRecord } from '@buddy/shared';
import { Brain, Check, Copy, Download, Volume2 } from 'lucide-react';
import { ContextViewer } from './ContextViewer';
import { copyToClipboard, downloadJson, formatMs, SLOT_META, STATUS_META } from './debugUtils';
import { ToolsViewer } from './ToolsViewer';
import { WaterfallBar } from './WaterfallBar';

type DetailTab = 'overview' | 'output' | 'context' | 'tools' | 'raw';

interface TraceDetailProps {
  trace: DebugTraceRecord | null;
  autoScroll: boolean;
}

export function TraceDetail({ trace, autoScroll }: TraceDetailProps) {
  const [tab, setTab] = useState<DetailTab>('overview');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const outputEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (autoScroll && tab === 'output' && trace?.status === 'running') {
      outputEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [autoScroll, tab, trace?.rawOutputText, trace?.thinkingText, trace?.status]);

  if (!trace) {
    return (
      <div className="flex h-full items-center justify-center text-xs text-slate-500">
        选择左侧一条调用记录查看详情
      </div>
    );
  }

  const slot = SLOT_META[trace.slotId] ?? {
    label: trace.slotId,
    short: trace.slotId,
    badgeClass: 'bg-slate-700/50 text-slate-300 border-slate-600',
  };
  const status = STATUS_META[trace.status];

  const handleCopy = async (key: string, text: string) => {
    if (await copyToClipboard(text)) {
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1500);
    }
  };

  const tabs: Array<{ id: DetailTab; label: string; count?: number }> = [
    { id: 'overview', label: '概览 & 瀑布' },
    { id: 'output', label: '模型回复' },
    { id: 'context', label: '上下文', count: trace.context?.messages.length },
    { id: 'tools', label: '工具调用', count: trace.toolCalls.length },
    { id: 'raw', label: '原始 JSON' },
  ];

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Header Summary */}
      <div className="shrink-0 border-b border-slate-800 bg-slate-900/90 px-3 py-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${slot.badgeClass}`}>
              {slot.label}
            </span>
            <span className="truncate font-mono text-xs font-semibold text-slate-100">
              {trace.modelId || '—'}
            </span>
            {trace.mode && (
              <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                {trace.mode}
              </span>
            )}
            <span className={`font-mono text-[11px] ${status.textClass}`}>{status.label}</span>
          </div>

          <button
            type="button"
            onClick={() => downloadJson(`buddy-trace-${trace.id}.json`, trace)}
            className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2 py-1 text-[10px] text-slate-200 hover:bg-slate-700"
          >
            <Download className="h-3 w-3" />
            导出 JSON
          </button>
        </div>

        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] text-slate-400">
          <span>
            TTFT: <strong className="text-amber-300">{formatMs(trace.ttftMs)}</strong>
          </span>
          <span>
            速率:{' '}
            <strong className="text-sky-300">
              {trace.tokensPerSec ? `${trace.tokensPerSec} tok/s` : '—'}
            </strong>
          </span>
          <span>
            总耗时: <strong className="text-slate-200">{formatMs(trace.durationMs)}</strong>
          </span>
          {trace.detectedExpression && (
            <span>
              表情: <strong className="text-pink-300">{trace.detectedExpression}</strong>
            </span>
          )}
          {trace.stopReason && (
            <span>
              Stop: <strong className="text-slate-200">{trace.stopReason}</strong>
            </span>
          )}
        </div>
      </div>

      {/* Sub-tabs */}
      <div className="flex shrink-0 items-center gap-1 border-b border-slate-800 bg-slate-950/60 px-2 py-1">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`rounded px-2.5 py-1 text-xs font-medium transition-colors ${
              tab === t.id
                ? 'bg-sky-500/20 text-sky-200'
                : 'text-slate-400 hover:bg-slate-800/70 hover:text-slate-200'
            }`}
          >
            {t.label}
            {t.count !== undefined && t.count > 0 && (
              <span className="ml-1 rounded-full bg-slate-800 px-1.5 py-0.2 font-mono text-[10px] text-slate-300">
                {t.count}
              </span>
            )}
          </button>
        ))}
      </div>

      {/* Content */}
      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {tab === 'overview' && (
          <div className="space-y-3">
            {trace.errorMessage && (
              <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 font-mono text-xs text-rose-200">
                Error: {trace.errorMessage}
              </div>
            )}

            <WaterfallBar trace={trace} />

            {/* Meta Info Grid */}
            <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-3">
              <div className="mb-2 text-[11px] font-medium text-slate-400">调用元信息</div>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 font-mono text-[11px]">
                <div className="truncate">
                  <dt className="inline text-slate-500">Trace ID: </dt>
                  <dd className="inline text-slate-300">{trace.id}</dd>
                </div>
                <div className="truncate">
                  <dt className="inline text-slate-500">Provider: </dt>
                  <dd className="inline text-slate-300">{trace.providerName ?? '—'}</dd>
                </div>
                <div className="truncate">
                  <dt className="inline text-slate-500">Thinking: </dt>
                  <dd className="inline text-slate-300">{trace.thinkingLevel ?? 'off'}</dd>
                </div>
                <div className="truncate">
                  <dt className="inline text-slate-500">Session: </dt>
                  <dd className="inline text-slate-300">{trace.sessionId ?? '—'}</dd>
                </div>
              </dl>
            </div>

            {/* Voice Details */}
            {trace.voice && (
              <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-3">
                <div className="mb-2 flex items-center gap-1.5 text-[11px] font-medium text-emerald-300">
                  <Volume2 className="h-3.5 w-3.5" />
                  语音链路详情
                  {trace.voice.bargeInAt && (
                    <span className="ml-auto rounded bg-amber-500/20 px-1.5 py-0.5 font-mono text-[10px] text-amber-300">
                      已触发 Barge-in 打断
                    </span>
                  )}
                </div>
                {trace.voice.asrText && (
                  <div className="mb-2 text-xs text-slate-300">
                    <span className="text-slate-500">ASR 识别：</span>
                    {trace.voice.asrText}
                  </div>
                )}
                {trace.voice.sentences.length > 0 && (
                  <div className="space-y-1">
                    <div className="text-[11px] text-slate-500">
                      TTS 分句队列（{trace.voice.sentences.length} 句）：
                    </div>
                    <ol className="list-inside list-decimal space-y-0.5 text-[11px] text-slate-300">
                      {trace.voice.sentences.map((s, i) => (
                        <li key={i} className="truncate">
                          {s}
                        </li>
                      ))}
                    </ol>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {tab === 'output' && (
          <div className="space-y-3">
            {trace.thinkingText && (
              <div className="overflow-hidden rounded-lg border border-amber-500/30 bg-amber-500/5">
                <div className="flex items-center justify-between border-b border-amber-500/20 px-3 py-1.5">
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-300">
                    <Brain className="h-3.5 w-3.5" />
                    Thinking 推理过程
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCopy('thinking', trace.thinkingText)}
                    className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-amber-200/80 hover:bg-amber-500/20"
                  >
                    {copiedKey === 'thinking' ? (
                      <Check className="h-3 w-3 text-emerald-400" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                    复制
                  </button>
                </div>
                <pre className="max-h-60 overflow-auto p-3 font-mono text-[11px] leading-relaxed text-amber-100/90 whitespace-pre-wrap break-words">
                  {trace.thinkingText}
                </pre>
              </div>
            )}

            <div className="overflow-hidden rounded-lg border border-slate-800 bg-slate-900/70">
              <div className="flex items-center justify-between border-b border-slate-800 px-3 py-1.5">
                <span className="text-xs font-medium text-slate-200">
                  原始模型输出 {trace.detectedExpression ? `(含 [expr:${trace.detectedExpression}])` : ''}
                </span>
                <button
                  type="button"
                  onClick={() => void handleCopy('rawOut', trace.rawOutputText)}
                  className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-slate-400 hover:bg-slate-800 hover:text-slate-200"
                >
                  {copiedKey === 'rawOut' ? (
                    <Check className="h-3 w-3 text-emerald-400" />
                  ) : (
                    <Copy className="h-3 w-3" />
                  )}
                  复制
                </button>
              </div>
              <pre className="max-h-80 overflow-auto bg-slate-950/80 p-3 font-mono text-xs leading-relaxed text-slate-100 whitespace-pre-wrap break-words">
                {trace.rawOutputText || (trace.status === 'running' ? '等待首字输出...' : '(无文本输出)')}
              </pre>
            </div>

            {trace.cleanOutputText && trace.cleanOutputText !== trace.rawOutputText && (
              <div className="overflow-hidden rounded-lg border border-slate-800 bg-slate-900/70">
                <div className="border-b border-slate-800 px-3 py-1.5 text-xs font-medium text-emerald-300">
                  清洗后下发文本（去除表情标签）
                </div>
                <pre className="max-h-56 overflow-auto bg-slate-950/80 p-3 font-mono text-xs leading-relaxed text-emerald-100/90 whitespace-pre-wrap break-words">
                  {trace.cleanOutputText}
                </pre>
              </div>
            )}
            <div ref={outputEndRef} />
          </div>
        )}

        {tab === 'context' && <ContextViewer context={trace.context} />}

        {tab === 'tools' && <ToolsViewer toolCalls={trace.toolCalls} />}

        {tab === 'raw' && (
          <div className="space-y-2">
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => void handleCopy('rawJson', JSON.stringify(trace, null, 2))}
                className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] text-slate-200 hover:bg-slate-700"
              >
                {copiedKey === 'rawJson' ? (
                  <Check className="h-3 w-3 text-emerald-400" />
                ) : (
                  <Copy className="h-3 w-3" />
                )}
                复制 JSON
              </button>
            </div>
            <pre className="overflow-auto rounded-lg border border-slate-800 bg-slate-950 p-3 font-mono text-[11px] text-slate-300">
              {JSON.stringify(trace, null, 2)}
            </pre>
          </div>
        )}
      </div>
    </div>
  );
}

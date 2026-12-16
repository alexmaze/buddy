import type { DebugTraceRecord } from '@buddy/shared';
import { formatBytes, formatMs } from './debugUtils';

interface WaterfallBarProps {
  trace: DebugTraceRecord;
}

export function WaterfallBar({ trace }: WaterfallBarProps) {
  const asrMs = trace.voice?.asrMs ?? 0;
  const totalMs = Math.max(1, (trace.durationMs ?? 0) + asrMs);
  const ttftMs = trace.ttftMs ?? 0;
  const llmGenMs = Math.max(0, (trace.durationMs ?? 0) - ttftMs);
  const ttsFirstMs = trace.voice?.ttsFirstAudioMs;
  const ttsTotalMs = trace.voice?.ttsTotalMs;

  const pct = (val: number) => `${Math.min(100, Math.max(2, (val / totalMs) * 100))}%`;

  const rows: Array<{ label: string; value: string; offsetPct: number; widthPct: number; color: string }> = [];

  if (asrMs > 0) {
    rows.push({
      label: `ASR (${trace.voice?.asrMode ?? 'voice'})`,
      value: formatMs(asrMs),
      offsetPct: 0,
      widthPct: (asrMs / totalMs) * 100,
      color: 'bg-cyan-400',
    });
  }

  if (ttftMs > 0) {
    rows.push({
      label: 'LLM 首字延迟 (TTFT)',
      value: formatMs(ttftMs),
      offsetPct: (asrMs / totalMs) * 100,
      widthPct: (ttftMs / totalMs) * 100,
      color: 'bg-amber-400',
    });
  }

  if (llmGenMs > 0) {
    rows.push({
      label: 'LLM 流式生成',
      value: `${formatMs(llmGenMs)}${trace.tokensPerSec ? ` · ${trace.tokensPerSec} tok/s` : ''}`,
      offsetPct: ((asrMs + ttftMs) / totalMs) * 100,
      widthPct: (llmGenMs / totalMs) * 100,
      color: 'bg-sky-400',
    });
  }

  for (const tc of trace.toolCalls) {
    const startOffset = Math.max(0, tc.startedAt - trace.startedAt + asrMs);
    const dur = tc.durationMs ?? Math.max(1, Date.now() - tc.startedAt);
    rows.push({
      label: `Tool: ${tc.name}`,
      value: formatMs(tc.durationMs),
      offsetPct: Math.min(95, (startOffset / totalMs) * 100),
      widthPct: (dur / totalMs) * 100,
      color: tc.isError ? 'bg-rose-400' : 'bg-violet-400',
    });
  }

  if (ttsFirstMs !== undefined) {
    rows.push({
      label: `TTS 首包 (${trace.voice?.ttsMode ?? 'tts'})`,
      value: formatMs(ttsFirstMs),
      offsetPct: (asrMs / totalMs) * 100,
      widthPct: (ttsFirstMs / totalMs) * 100,
      color: 'bg-emerald-400',
    });
  }

  if (ttsTotalMs !== undefined && ttsTotalMs > 0) {
    rows.push({
      label: `TTS 合成总计 (${trace.voice?.ttsChunkCount ?? 0} chunks · ${formatBytes(trace.voice?.ttsTotalBytes)})`,
      value: formatMs(ttsTotalMs),
      offsetPct: ((asrMs + ttftMs) / totalMs) * 100,
      widthPct: Math.min(100, (ttsTotalMs / totalMs) * 100),
      color: 'bg-teal-400',
    });
  }

  const contextWindow = trace.context?.contextWindow ?? 0;
  const usedTokens =
    trace.usage?.totalTokens ??
    (trace.context
      ? trace.context.systemPromptTokens +
        trace.context.messages.reduce((sum, m) => sum + (m.estimatedTokens ?? 0), 0)
      : 0);
  const contextPct = contextWindow > 0 ? Math.min(100, (usedTokens / contextWindow) * 100) : 0;

  return (
    <div className="space-y-3">
      {/* Latency Waterfall */}
      <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-3">
        <div className="mb-2 flex items-center justify-between text-[11px] font-medium text-slate-400">
          <span>耗时瀑布流</span>
          <span className="font-mono text-slate-200">
            总耗时 {formatMs(totalMs)}
            {trace.voice?.e2eFirstAudioMs !== undefined
              ? ` · 端到端首音 ${formatMs(trace.voice.e2eFirstAudioMs)}`
              : ''}
          </span>
        </div>

        {rows.length === 0 ? (
          <div className="text-xs text-slate-500">等待流式指标...</div>
        ) : (
          <div className="space-y-2">
            {rows.map((r, i) => (
              <div key={`${r.label}-${i}`} className="space-y-1">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="truncate text-slate-300">{r.label}</span>
                  <span className="font-mono text-slate-400">{r.value}</span>
                </div>
                <div className="relative h-2 w-full overflow-hidden rounded-full bg-slate-800">
                  <div
                    className={`absolute top-0 h-full rounded-full ${r.color}`}
                    style={{
                      left: `${Math.min(98, Math.max(0, r.offsetPct))}%`,
                      width: pct(Math.max(1, (r.widthPct / 100) * totalMs)),
                    }}
                  />
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Token & Context Budget */}
      {(contextWindow > 0 || trace.usage) && (
        <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-3">
          <div className="mb-1.5 flex items-center justify-between text-[11px] font-medium text-slate-400">
            <span>Token 与上下文窗口</span>
            <span className="font-mono text-slate-200">
              {usedTokens.toLocaleString()}
              {contextWindow > 0
                ? ` / ${contextWindow.toLocaleString()} (${contextPct.toFixed(1)}%)`
                : ' tokens'}
            </span>
          </div>
          {contextWindow > 0 && (
            <div className="mb-2 h-2 w-full overflow-hidden rounded-full bg-slate-800">
              <div
                className={`h-full rounded-full ${
                  contextPct > 80
                    ? 'bg-rose-400'
                    : contextPct > 55
                      ? 'bg-amber-400'
                      : 'bg-emerald-400'
                }`}
                style={{ width: `${Math.max(1.5, contextPct)}%` }}
              />
            </div>
          )}
          <div className="grid grid-cols-2 gap-2 text-[11px] font-mono text-slate-400 sm:grid-cols-4">
            <div>
              <span className="text-slate-500">Input: </span>
              <span className="text-slate-200">{trace.usage?.input ?? '—'}</span>
            </div>
            <div>
              <span className="text-slate-500">Output: </span>
              <span className="text-slate-200">{trace.usage?.output ?? '—'}</span>
            </div>
            <div>
              <span className="text-slate-500">Cache R: </span>
              <span className="text-emerald-300">{trace.usage?.cacheRead ?? 0}</span>
            </div>
            <div>
              <span className="text-slate-500">Budget: </span>
              <span className="text-slate-200">
                {trace.context?.historyBudgetTokens?.toLocaleString() ?? '—'}
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

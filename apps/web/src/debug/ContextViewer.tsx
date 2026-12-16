import { useState } from 'react';
import type { DebugContextSnapshot } from '@buddy/shared';
import { Check, ChevronDown, ChevronRight, Copy, Scissors } from 'lucide-react';
import { copyToClipboard } from './debugUtils';

interface ContextViewerProps {
  context?: DebugContextSnapshot;
}

const ROLE_BADGE: Record<string, string> = {
  user: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
  assistant: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  toolResult: 'bg-violet-500/15 text-violet-300 border-violet-500/30',
  other: 'bg-slate-700/50 text-slate-300 border-slate-600',
};

export function ContextViewer({ context }: ContextViewerProps) {
  const [sysExpanded, setSysExpanded] = useState(true);
  const [expandedMsgs, setExpandedMsgs] = useState<Record<number, boolean>>({});
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  if (!context) {
    return (
      <div className="rounded-lg border border-dashed border-slate-800 py-10 text-center text-xs text-slate-500">
        暂无上下文快照（可能是纯本地 Mock 或尚未发起模型调用）
      </div>
    );
  }

  const handleCopy = async (key: string, text: string) => {
    if (await copyToClipboard(text)) {
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1500);
    }
  };

  const toggleMsg = (idx: number) => {
    setExpandedMsgs((prev) => ({ ...prev, [idx]: !(prev[idx] ?? idx >= context.messages.length - 2) }));
  };

  const copyAllContext = () => {
    const full = [
      `=== SYSTEM PROMPT (~${context.systemPromptTokens} tokens) ===`,
      context.systemPrompt,
      '',
      `=== MESSAGES (${context.messages.length}) ===`,
      ...context.messages.map((m, i) => `[#${i + 1} ${m.role}] ${m.text}`),
    ].join('\n');
    void handleCopy('all', full);
  };

  return (
    <div className="space-y-3">
      {/* Prune / Compaction Banner */}
      {(Boolean(context.prunedCount) || context.compacted) && (
        <div className="flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
          <Scissors className="h-3.5 w-3.5 shrink-0" />
          <span>
            {context.prunedCount
              ? `已触发滑动窗口裁剪：从 ${context.messageCountBeforePrune} 条裁剪为 ${context.messageCountAfterPrune} 条（丢弃 ${context.prunedCount} 条早期消息，预算 ${context.historyBudgetTokens?.toLocaleString() ?? '—'} tokens）`
              : ''}
            {context.compacted ? '已触发 Manager 历史自动摘要压缩' : ''}
          </span>
        </div>
      )}

      {/* Top Actions */}
      <div className="flex items-center justify-between text-[11px] text-slate-400">
        <span>
          消息数：<strong className="text-slate-200">{context.messages.length}</strong> · System Prompt
          约 <strong className="text-slate-200">{context.systemPromptTokens}</strong> tokens
        </span>
        <button
          type="button"
          onClick={copyAllContext}
          className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800/80 px-2 py-1 text-[11px] text-slate-200 hover:bg-slate-700"
        >
          {copiedKey === 'all' ? (
            <Check className="h-3 w-3 text-emerald-400" />
          ) : (
            <Copy className="h-3 w-3" />
          )}
          复制完整上下文
        </button>
      </div>

      {/* System Prompt */}
      <div className="overflow-hidden rounded-lg border border-slate-800 bg-slate-900/70">
        <div className="flex items-center justify-between bg-slate-900 px-3 py-2">
          <button
            type="button"
            onClick={() => setSysExpanded((v) => !v)}
            className="flex items-center gap-1.5 text-xs font-medium text-amber-300"
          >
            {sysExpanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
            System Prompt
            <span className="font-mono text-[10px] text-slate-500">
              ({context.systemPrompt.length} chars · ~{context.systemPromptTokens} tok)
            </span>
          </button>
          <button
            type="button"
            onClick={() => void handleCopy('sys', context.systemPrompt)}
            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-slate-400 hover:bg-slate-800 hover:text-slate-200"
          >
            {copiedKey === 'sys' ? (
              <Check className="h-3 w-3 text-emerald-400" />
            ) : (
              <Copy className="h-3 w-3" />
            )}
            复制
          </button>
        </div>
        {sysExpanded && (
          <pre className="max-h-64 overflow-auto border-t border-slate-800 bg-slate-950/90 p-3 font-mono text-[11px] leading-relaxed text-slate-200 whitespace-pre-wrap break-words">
            {context.systemPrompt || '(空)'}
          </pre>
        )}
      </div>

      {/* Messages List */}
      <div className="space-y-1.5">
        {context.messages.map((m, idx) => {
          const isOpen = expandedMsgs[idx] ?? idx >= context.messages.length - 2;
          return (
            <div
              key={idx}
              className="overflow-hidden rounded-lg border border-slate-800 bg-slate-900/60"
            >
              <button
                type="button"
                onClick={() => toggleMsg(idx)}
                className="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left hover:bg-slate-800/60"
              >
                <div className="flex min-w-0 items-center gap-2">
                  {isOpen ? (
                    <ChevronDown className="h-3 w-3 shrink-0 text-slate-500" />
                  ) : (
                    <ChevronRight className="h-3 w-3 shrink-0 text-slate-500" />
                  )}
                  <span className="font-mono text-[10px] text-slate-500">#{idx + 1}</span>
                  <span
                    className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${
                      ROLE_BADGE[m.role] ?? ROLE_BADGE.other
                    }`}
                  >
                    {m.role}
                    {m.toolName ? `:${m.toolName}` : ''}
                  </span>
                  {!isOpen && (
                    <span className="truncate text-[11px] text-slate-400">
                      {m.text.slice(0, 90) || (m.toolCalls?.length ? `[${m.toolCalls.length} toolCalls]` : '')}
                    </span>
                  )}
                </div>
                <span className="shrink-0 font-mono text-[10px] text-slate-500">
                  ~{m.estimatedTokens ?? 0} tok
                </span>
              </button>

              {isOpen && (
                <div className="space-y-2 border-t border-slate-800 bg-slate-950/80 p-2.5 text-[11px]">
                  {m.thinkingText && (
                    <div className="rounded border border-amber-500/20 bg-amber-500/5 p-2">
                      <div className="mb-1 font-mono text-[10px] text-amber-300/80">Thinking</div>
                      <pre className="max-h-40 overflow-auto font-mono text-[11px] text-amber-100/80 whitespace-pre-wrap break-words">
                        {m.thinkingText}
                      </pre>
                    </div>
                  )}
                  {m.text && (
                    <pre className="max-h-60 overflow-auto font-mono text-[11px] leading-relaxed text-slate-200 whitespace-pre-wrap break-words">
                      {m.text}
                    </pre>
                  )}
                  {m.toolCalls && m.toolCalls.length > 0 && (
                    <div className="space-y-1">
                      {m.toolCalls.map((tc) => (
                        <div
                          key={tc.id}
                          className="rounded border border-violet-500/20 bg-violet-500/5 p-2 font-mono text-[11px]"
                        >
                          <div className="text-violet-300">toolCall: {tc.name}</div>
                          <pre className="mt-1 max-h-32 overflow-auto text-slate-300">
                            {tc.argumentsJson}
                          </pre>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

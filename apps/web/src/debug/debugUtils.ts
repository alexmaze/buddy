import type { DebugTraceRecord, DebugTraceStatus, ModelSlotId } from '@buddy/shared';

export const SLOT_META: Record<
  ModelSlotId,
  { label: string; short: string; badgeClass: string }
> = {
  companion: {
    label: '儿童对话',
    short: 'companion',
    badgeClass: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
  },
  manager: {
    label: '家长管家',
    short: 'manager',
    badgeClass: 'bg-violet-500/15 text-violet-300 border-violet-500/30',
  },
  post_session: {
    label: '会后复盘',
    short: 'post_session',
    badgeClass: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  },
  visual_canvas: {
    label: '科学画布',
    short: 'visual_canvas',
    badgeClass: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  },
  character_generator: {
    label: '角色工坊',
    short: 'char_gen',
    badgeClass: 'bg-pink-500/15 text-pink-300 border-pink-500/30',
  },
  avatar_generator: {
    label: '头像生成',
    short: 'avatar_gen',
    badgeClass: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30',
  },
};

export const STATUS_META: Record<
  DebugTraceStatus,
  { label: string; dotClass: string; textClass: string }
> = {
  running: {
    label: '运行中',
    dotClass: 'bg-sky-400 animate-pulse',
    textClass: 'text-sky-300',
  },
  done: {
    label: '完成',
    dotClass: 'bg-emerald-400',
    textClass: 'text-emerald-300',
  },
  aborted: {
    label: '中断',
    dotClass: 'bg-amber-400',
    textClass: 'text-amber-300',
  },
  error: {
    label: '错误',
    dotClass: 'bg-rose-500',
    textClass: 'text-rose-300',
  },
};

export function formatMs(ms?: number | null): string {
  if (ms === undefined || ms === null || Number.isNaN(ms)) return '—';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(2)}s`;
}

export function formatBytes(bytes?: number): string {
  if (!bytes) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatClock(ts: number): string {
  const d = new Date(ts);
  return d.toTimeString().slice(0, 8);
}

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function downloadJson(filename: string, data: unknown): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function matchesSearch(trace: DebugTraceRecord, keyword: string): boolean {
  const q = keyword.trim().toLowerCase();
  if (!q) return true;
  return (
    trace.slotId.toLowerCase().includes(q) ||
    (trace.characterName?.toLowerCase().includes(q) ?? false) ||
    (trace.modelId?.toLowerCase().includes(q) ?? false) ||
    (trace.providerName?.toLowerCase().includes(q) ?? false) ||
    (trace.userInputPreview?.toLowerCase().includes(q) ?? false) ||
    trace.rawOutputText.toLowerCase().includes(q) ||
    trace.toolCalls.some((t) => t.name.toLowerCase().includes(q))
  );
}

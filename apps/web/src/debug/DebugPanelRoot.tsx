import { useEffect, useMemo, useRef, useState } from 'react';
import type { DebugTraceStatus, ModelSlotId } from '@buddy/shared';
import {
  Bug,
  Download,
  PanelBottom,
  PanelRight,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { downloadJson, formatMs, matchesSearch, SLOT_META } from './debugUtils';
import { TraceDetail } from './TraceDetail';
import { TraceList } from './TraceList';
import { useDebugStream } from './useDebugStream';

type DockMode = 'right' | 'bottom';

export interface DebugPanelRootProps {
  onDockStateChange?: (state: { open: boolean; dock: DockMode }) => void;
}

export default function DebugPanelRoot({ onDockStateChange }: DebugPanelRootProps) {
  const [open, setOpen] = useState(false);
  const [dock, setDock] = useState<DockMode>('right');
  const [sizePx, setSizePx] = useState(() => ({
    right: typeof window !== 'undefined' ? Math.min(580, Math.max(380, Math.floor(window.innerWidth * 0.42))) : 560,
    bottom: typeof window !== 'undefined' ? Math.min(360, Math.max(240, Math.floor(window.innerHeight * 0.4))) : 340,
  }));
  const [slotFilter, setSlotFilter] = useState<'all' | ModelSlotId>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | DebugTraceStatus>('all');
  const [search, setSearch] = useState('');
  const [autoScroll, setAutoScroll] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const draggingRef = useRef(false);

  const { traces, maxCapacity, connected, clearTraces } = useDebugStream(open);

  useEffect(() => {
    onDockStateChange?.({ open, dock });
  }, [open, dock, onDockStateChange]);

  useEffect(() => {
    return () => {
      onDockStateChange?.({ open: false, dock: 'right' });
    };
  }, [onDockStateChange]);

  // Global shortcut Ctrl+Shift+D / Cmd+Shift+D
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        setOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Drag-to-resize handler
  useEffect(() => {
    const onMouseMove = (e: MouseEvent) => {
      if (!draggingRef.current) return;
      if (dock === 'right') {
        const nextW = Math.min(
          Math.max(360, window.innerWidth - e.clientX),
          Math.floor(window.innerWidth * 0.78),
        );
        setSizePx((prev) => ({ ...prev, right: nextW }));
      } else {
        const nextH = Math.min(
          Math.max(220, window.innerHeight - e.clientY),
          Math.floor(window.innerHeight * 0.75),
        );
        setSizePx((prev) => ({ ...prev, bottom: nextH }));
      }
    };
    const onMouseUp = () => {
      if (!draggingRef.current) return;
      draggingRef.current = false;
      document.body.style.userSelect = '';
      document.body.style.cursor = '';
    };
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    return () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };
  }, [dock]);

  const filteredTraces = useMemo(() => {
    return traces.filter((t) => {
      if (slotFilter !== 'all' && t.slotId !== slotFilter) return false;
      if (statusFilter !== 'all' && t.status !== statusFilter) return false;
      if (!matchesSearch(t, search)) return false;
      return true;
    });
  }, [traces, slotFilter, statusFilter, search]);

  // Auto-select newest trace when autoScroll is enabled or nothing selected
  useEffect(() => {
    if (filteredTraces.length === 0) {
      setSelectedId(null);
      return;
    }
    if (!selectedId || !filteredTraces.some((t) => t.id === selectedId)) {
      setSelectedId(filteredTraces[0]!.id);
    } else if (autoScroll && filteredTraces[0] && filteredTraces[0].status === 'running') {
      setSelectedId(filteredTraces[0].id);
    }
  }, [filteredTraces, selectedId, autoScroll]);

  const selectedTrace = useMemo(
    () => filteredTraces.find((t) => t.id === selectedId) ?? null,
    [filteredTraces, selectedId],
  );

  const runningCount = useMemo(
    () => traces.filter((t) => t.status === 'running').length,
    [traces],
  );
  const latestTtft = traces[0]?.ttftMs;

  if (!open) {
    return (
      <button
        type="button"
        data-debug-panel="true"
        onClick={() => setOpen(true)}
        title="打开 Debug 面板 (Ctrl+Shift+D)"
        className="fixed right-3 bottom-3 z-[60] flex items-center gap-2 rounded-full border border-slate-700/80 bg-slate-900/90 px-3 py-1.5 font-mono text-xs text-slate-200 shadow-lg backdrop-blur transition hover:border-sky-500/60 hover:bg-slate-900"
      >
        <span
          className={`h-2 w-2 rounded-full ${
            runningCount > 0
              ? 'bg-sky-400 animate-pulse'
              : connected
                ? 'bg-emerald-400'
                : 'bg-rose-400'
          }`}
        />
        <Bug className="h-3.5 w-3.5 text-sky-400" />
        <span>Debug</span>
        <span className="text-slate-400">({traces.length})</span>
        {latestTtft !== undefined && (
          <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-amber-300">
            {formatMs(latestTtft)}
          </span>
        )}
      </button>
    );
  }

  const drawerStyle =
    dock === 'right'
      ? { width: `${sizePx.right}px` }
      : { height: `${sizePx.bottom}px` };

  return (
    <aside
      data-debug-panel="true"
      style={drawerStyle}
      className={`relative z-30 flex shrink-0 flex-col border-slate-800 bg-slate-950 text-slate-100 shadow-2xl ${
        dock === 'right'
          ? 'h-full border-l'
          : 'w-full border-t'
      }`}
    >
      {/* Drag Resize Handle */}
      <div
        onMouseDown={() => {
          draggingRef.current = true;
          document.body.style.userSelect = 'none';
          document.body.style.cursor = dock === 'right' ? 'col-resize' : 'row-resize';
        }}
        className={
          dock === 'right'
            ? 'absolute top-0 bottom-0 left-0 z-10 w-1.5 cursor-col-resize hover:bg-sky-500/40'
            : 'absolute top-0 right-0 left-0 z-10 h-1.5 cursor-row-resize hover:bg-sky-500/40'
        }
      />

      {/* Top Toolbar */}
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-slate-800 bg-slate-900 px-3 py-2">
        <div className="flex items-center gap-1.5 font-mono text-xs font-semibold text-slate-100">
          <span
            className={`h-2 w-2 rounded-full ${connected ? 'bg-emerald-400' : 'bg-rose-400'}`}
            title={connected ? 'SSE 已连接' : 'SSE 重连中'}
          />
          <Bug className="h-4 w-4 text-sky-400" />
          <span>Buddy Debug</span>
          <span className="text-[10px] font-normal text-slate-400">
            {traces.length}/{maxCapacity}
          </span>
        </div>

        <select
          value={slotFilter}
          onChange={(e) => setSlotFilter(e.target.value as 'all' | ModelSlotId)}
          className="rounded border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] text-slate-200 focus:border-sky-500 focus:outline-none"
        >
          <option value="all">全部槽位</option>
          {(Object.keys(SLOT_META) as ModelSlotId[]).map((slotId) => (
            <option key={slotId} value={slotId}>
              {SLOT_META[slotId].label} ({slotId})
            </option>
          ))}
        </select>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as 'all' | DebugTraceStatus)}
          className="rounded border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] text-slate-200 focus:border-sky-500 focus:outline-none"
        >
          <option value="all">全部状态</option>
          <option value="running">运行中</option>
          <option value="done">完成</option>
          <option value="aborted">中断</option>
          <option value="error">错误</option>
        </select>

        <div className="relative min-w-[140px] flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-2 h-3 w-3 -translate-y-1/2 text-slate-500" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="搜索模型 / 角色 / 文本 / 工具..."
            className="w-full rounded border border-slate-700 bg-slate-950/80 py-1 pr-2 pl-6 text-[11px] text-slate-200 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
          />
        </div>

        <label className="inline-flex cursor-pointer items-center gap-1 text-[11px] text-slate-300 select-none">
          <input
            type="checkbox"
            checked={autoScroll}
            onChange={(e) => setAutoScroll(e.target.checked)}
            className="accent-sky-500"
          />
          自动跟随
        </label>

        <button
          type="button"
          onClick={() => downloadJson(`buddy-debug-traces-${Date.now()}.json`, filteredTraces)}
          title="导出当前列表 JSON"
          className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
        >
          <Download className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          onClick={() => void clearTraces()}
          title="清空全部记录"
          className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-rose-300"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          onClick={() => setDock((d) => (d === 'right' ? 'bottom' : 'right'))}
          title={dock === 'right' ? '切换到底部停靠' : '切换到右侧停靠'}
          className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
        >
          {dock === 'right' ? (
            <PanelBottom className="h-3.5 w-3.5" />
          ) : (
            <PanelRight className="h-3.5 w-3.5" />
          )}
        </button>

        <button
          type="button"
          onClick={() => setOpen(false)}
          title="收起 (Ctrl+Shift+D)"
          className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Main Split Pane */}
      <div className="flex min-h-0 flex-1">
        <div
          className={`shrink-0 overflow-y-auto border-r border-slate-800 bg-slate-950/60 ${
            dock === 'right' ? 'w-56' : 'w-72'
          }`}
        >
          <TraceList
            traces={filteredTraces}
            selectedId={selectedId}
            onSelect={(id) => {
              setSelectedId(id);
            }}
          />
        </div>
        <div className="min-w-0 flex-1">
          <TraceDetail trace={selectedTrace} autoScroll={autoScroll} />
        </div>
      </div>
    </aside>
  );
}

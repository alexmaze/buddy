import { useCallback, useEffect, useRef, useState } from 'react';
import type { DebugSseEvent, DebugTraceRecord } from '@buddy/shared';

export interface UseDebugStreamResult {
  traces: DebugTraceRecord[];
  maxCapacity: number;
  connected: boolean;
  clearTraces: () => Promise<void>;
}

export function useDebugStream(enabled: boolean): UseDebugStreamResult {
  const [traces, setTraces] = useState<DebugTraceRecord[]>([]);
  const [maxCapacity, setMaxCapacity] = useState(200);
  const maxCapacityRef = useRef(200);
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    if (!enabled) {
      setConnected(false);
      setTraces([]);
      return;
    }

    let es: EventSource | null = null;
    let disposed = false;

    const connect = () => {
      if (disposed) return;
      es = new EventSource('/api/debug/stream', { withCredentials: true });

      es.onopen = () => {
        if (!disposed) setConnected(true);
      };

      es.onerror = () => {
        if (!disposed) setConnected(false);
      };

      es.onmessage = (msg) => {
        if (disposed) return;
        try {
          const ev = JSON.parse(msg.data) as DebugSseEvent;
          if (ev.type === 'init') {
            maxCapacityRef.current = ev.maxCapacity;
            setMaxCapacity(ev.maxCapacity);
            setTraces(ev.traces);
          } else if (ev.type === 'traces.cleared') {
            setTraces([]);
          } else if (ev.type === 'trace.upsert') {
            setTraces((prev) => {
              const idx = prev.findIndex((t) => t.id === ev.trace.id);
              if (idx >= 0) {
                const next = prev.slice();
                next[idx] = ev.trace;
                return next;
              }
              return [ev.trace, ...prev].slice(0, maxCapacityRef.current);
            });
          } else if (ev.type === 'trace.delta') {
            const d = ev.delta;
            setTraces((prev) => {
              const idx = prev.findIndex((t) => t.id === d.id);
              if (idx < 0) return prev;
              const curr = prev[idx]!;
              const updated: DebugTraceRecord = {
                ...curr,
                thinkingText: d.thinkingDelta
                  ? curr.thinkingText + d.thinkingDelta
                  : curr.thinkingText,
                rawOutputText: d.textDelta
                  ? curr.rawOutputText + d.textDelta
                  : curr.rawOutputText,
                firstTokenAt: d.firstTokenAt ?? curr.firstTokenAt,
                ttftMs: d.ttftMs ?? curr.ttftMs,
                tokensPerSec: d.tokensPerSec ?? curr.tokensPerSec,
                durationMs: d.durationMs ?? curr.durationMs,
              };
              const next = prev.slice();
              next[idx] = updated;
              return next;
            });
          }
        } catch {
          // Ignore malformed SSE payload
        }
      };
    };

    connect();

    return () => {
      disposed = true;
      setConnected(false);
      es?.close();
    };
  }, [enabled]);

  const clearTraces = useCallback(async () => {
    try {
      await fetch('/api/debug/traces', {
        method: 'DELETE',
        credentials: 'include',
      });
      setTraces([]);
    } catch {
      // ignore
    }
  }, []);

  return { traces, maxCapacity, connected, clearTraces };
}

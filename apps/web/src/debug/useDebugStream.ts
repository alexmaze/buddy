import { debugHeaders } from '@/lib/api';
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

    const controller = new AbortController();
    let disposed = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const consume = (data: string) => {
      if (disposed) return;
      try {
        const ev = JSON.parse(data) as DebugSseEvent;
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
              rawOutputText: d.textDelta ? curr.rawOutputText + d.textDelta : curr.rawOutputText,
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

    const connect = async () => {
      try {
        const response = await fetch('/api/debug/stream', {
          headers: debugHeaders(),
          signal: controller.signal,
        });
        if (!response.ok || !response.body) {
          if (!disposed) setTraces([]);
          return;
        }
        const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
        if (!disposed) setConnected(true);
        let buffer = '';
        while (!disposed) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += value;
          const frames = buffer.split('\n\n');
          buffer = frames.pop() ?? '';
          for (const frame of frames) if (frame.startsWith('data: ')) consume(frame.slice(6));
        }
      } catch {
        // Interrupted stream. Reconnect with the latest PIN grant.
      } finally {
        if (!disposed) setConnected(false);
      }
      if (!disposed) {
        setTraces([]);
        retry = setTimeout(connect, 2000);
      }
    };
    void connect();

    return () => {
      disposed = true;
      setConnected(false);
      clearTimeout(retry);
      controller.abort();
    };
  }, [enabled]);

  const clearTraces = useCallback(async () => {
    try {
      await fetch('/api/debug/traces', {
        method: 'DELETE',
        credentials: 'include',
        headers: debugHeaders(),
      });
      setTraces([]);
    } catch {
      // ignore
    }
  }, []);

  return { traces, maxCapacity, connected, clearTraces };
}

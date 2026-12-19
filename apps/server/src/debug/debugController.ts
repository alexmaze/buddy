import { DebugTraceStore } from './debugStore.js';
import { setDebugSink } from './telemetryBus.js';

export interface DebugRuntimeController {
  isEnabled(): boolean;
  getStore(): DebugTraceStore | null;
  setEnabled(enabled: boolean): boolean;
  dispose(): void;
}

// Debug capture is intentionally temporary and never survives process restarts.
export function createDebugController(capacity = 200): DebugRuntimeController {
  let store: DebugTraceStore | null = null;
  let timer: NodeJS.Timeout | undefined;
  function dispose() {
    clearTimeout(timer);
    setDebugSink(null);
    store?.dispose();
    store = null;
  }
  return {
    isEnabled: () => store !== null,
    getStore: () => store,
    setEnabled(enabled) {
      dispose();
      if (enabled) {
        store = new DebugTraceStore(capacity);
        setDebugSink(store.handleEvent);
        timer = setTimeout(dispose, 15 * 60_000);
        timer.unref();
      }
      return enabled;
    },
    dispose,
  };
}

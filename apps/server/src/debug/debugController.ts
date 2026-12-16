import { eq } from 'drizzle-orm';
import type { BuddyDB } from '../db/client.js';
import { appConfigTable } from '../db/schema.js';
import { DebugTraceStore } from './debugStore.js';
import { setDebugSink } from './telemetryBus.js';

const DEBUG_PANEL_CONFIG_KEY = 'debug_panel_enabled';

export interface DebugRuntimeController {
  isEnabled(): boolean;
  getStore(): DebugTraceStore | null;
  setEnabled(enabled: boolean): boolean;
  dispose(): void;
}

function readStoredDebugEnabled(db: BuddyDB): boolean {
  const row = db
    .select()
    .from(appConfigTable)
    .where(eq(appConfigTable.key, DEBUG_PANEL_CONFIG_KEY))
    .get();
  return row?.value === 'true';
}

function persistDebugEnabled(db: BuddyDB, enabled: boolean): void {
  const now = new Date().toISOString();
  const value = enabled ? 'true' : 'false';
  const existing = db
    .select()
    .from(appConfigTable)
    .where(eq(appConfigTable.key, DEBUG_PANEL_CONFIG_KEY))
    .get();

  if (existing) {
    db.update(appConfigTable)
      .set({ value, updatedAt: now })
      .where(eq(appConfigTable.key, DEBUG_PANEL_CONFIG_KEY))
      .run();
  } else {
    db.insert(appConfigTable)
      .values({ key: DEBUG_PANEL_CONFIG_KEY, value, updatedAt: now })
      .run();
  }
}

export function createDebugController(db: BuddyDB, capacity = 200): DebugRuntimeController {
  let enabled = readStoredDebugEnabled(db);
  let store: DebugTraceStore | null = null;

  const activate = () => {
    if (!store) {
      store = new DebugTraceStore(capacity);
    }
    setDebugSink(store.handleEvent);
  };

  const deactivate = () => {
    setDebugSink(null);
    if (store) {
      store.dispose();
      store = null;
    }
  };

  if (enabled) {
    activate();
  }

  return {
    isEnabled() {
      return enabled;
    },
    getStore() {
      return enabled ? store : null;
    },
    setEnabled(next: boolean) {
      enabled = Boolean(next);
      persistDebugEnabled(db, enabled);
      if (enabled) {
        activate();
      } else {
        deactivate();
      }
      return enabled;
    },
    dispose() {
      deactivate();
    },
  };
}

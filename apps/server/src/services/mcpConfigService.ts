import type {
  McpHeaderPublicDTO,
  McpServerPublicDTO,
  McpServerStoredConfig,
  McpSettingsPublicDTO,
  McpSettingsUpdateInput,
  McpToolDefinition,
  McpTransport,
} from '@buddy/shared';
import { eq } from 'drizzle-orm';
import type { BuddyDB } from '../db/client.js';
import { appConfigTable } from '../db/schema.js';
import { maskApiKey } from './modelConfigService.js';

export const MCP_CONFIG_DB_KEY = 'mcp_config_v1';

export interface StoredMcpSettings {
  servers: McpServerStoredConfig[];
}

const SECRET_HEADER_RE =
  /(authorization|api[-_]?key|token|secret|password|cookie|x-auth|credential)/i;

export function isSecretHeaderKey(key: string): boolean {
  return SECRET_HEADER_RE.test(key.trim());
}

export function maskHeaderValue(key: string, value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return '';
  if (!isSecretHeaderKey(key)) return trimmed;
  const bearerMatch = trimmed.match(/^(Bearer|Basic|Token)\s+(.+)$/i);
  if (bearerMatch) {
    return `${bearerMatch[1]} ${maskApiKey(bearerMatch[2] ?? '')}`;
  }
  return maskApiKey(trimmed);
}

function normalizeTransport(raw: unknown): McpTransport {
  if (raw === 'streamable-http' || raw === 'sse' || raw === 'auto') {
    return raw;
  }
  return 'auto';
}

function normalizeToolList(raw: unknown): McpToolDefinition[] {
  if (!Array.isArray(raw)) return [];
  const out: McpToolDefinition[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const name = typeof obj.name === 'string' ? obj.name.trim() : '';
    if (!name) continue;
    const description = typeof obj.description === 'string' ? obj.description : '';
    const inputSchema =
      obj.inputSchema && typeof obj.inputSchema === 'object' && !Array.isArray(obj.inputSchema)
        ? (obj.inputSchema as Record<string, unknown>)
        : { type: 'object', properties: {} };
    out.push({ name, description, inputSchema });
  }
  return out;
}

export function getStoredMcpSettings(db: BuddyDB): StoredMcpSettings {
  const row = db
    .select()
    .from(appConfigTable)
    .where(eq(appConfigTable.key, MCP_CONFIG_DB_KEY))
    .get();

  if (!row) {
    return { servers: [] };
  }

  try {
    const parsed = JSON.parse(row.value) as Partial<StoredMcpSettings>;
    if (!Array.isArray(parsed.servers)) {
      return { servers: [] };
    }

    const servers: McpServerStoredConfig[] = (parsed.servers as unknown[])
      .filter((s): s is Partial<McpServerStoredConfig> => Boolean(s && typeof s === 'object'))
      .map((s) => {
        const headers: Record<string, string> = {};
        if (s.headers && typeof s.headers === 'object' && !Array.isArray(s.headers)) {
          for (const [k, v] of Object.entries(s.headers)) {
            const key = k.trim();
            if (key && typeof v === 'string') {
              headers[key] = v;
            }
          }
        }
        return {
          id: String(s.id || '').trim(),
          name: String(s.name || '未命名 MCP 服务').trim(),
          enabled: s.enabled !== false,
          transport: normalizeTransport(s.transport),
          url: String(s.url || '').trim(),
          headers,
          timeoutMs:
            typeof s.timeoutMs === 'number' && s.timeoutMs >= 1000 && s.timeoutMs <= 120_000
              ? Math.round(s.timeoutMs)
              : 15_000,
          disabledTools: Array.isArray(s.disabledTools)
            ? s.disabledTools.filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
            : [],
          cachedTools: normalizeToolList(s.cachedTools),
          lastSyncedAt: typeof s.lastSyncedAt === 'string' ? s.lastSyncedAt : null,
          lastError: typeof s.lastError === 'string' ? s.lastError : null,
        };
      })
      .filter((s) => s.id.length > 0 && s.url.length > 0);

    return { servers };
  } catch {
    return { servers: [] };
  }
}

function persistMcpSettings(db: BuddyDB, settings: StoredMcpSettings): StoredMcpSettings {
  const nowIso = new Date().toISOString();
  db.insert(appConfigTable)
    .values({
      key: MCP_CONFIG_DB_KEY,
      value: JSON.stringify(settings),
      updatedAt: nowIso,
    })
    .onConflictDoUpdate({
      target: appConfigTable.key,
      set: {
        value: JSON.stringify(settings),
        updatedAt: nowIso,
      },
    })
    .run();
  return settings;
}

export function saveMcpSettings(
  db: BuddyDB,
  input: McpSettingsUpdateInput,
): StoredMcpSettings {
  const existing = getStoredMcpSettings(db);
  const existingMap = new Map(existing.servers.map((s) => [s.id, s]));

  const nextServers: McpServerStoredConfig[] = input.servers.map((s) => {
    const id = s.id.trim();
    const prev = existingMap.get(id);
    const prevHeaders = prev?.headers ?? {};

    // Case-insensitive lookup for preserved secret headers
    const prevHeaderByLower = new Map<string, string>();
    for (const [k, v] of Object.entries(prevHeaders)) {
      prevHeaderByLower.set(k.toLowerCase(), v);
    }

    const nextHeaders: Record<string, string> = {};
    for (const entry of s.headers) {
      const key = entry.key.trim();
      if (!key) continue;
      if (entry.keepExisting) {
        const preserved = prevHeaders[key] ?? prevHeaderByLower.get(key.toLowerCase());
        if (preserved !== undefined) {
          nextHeaders[key] = preserved;
          continue;
        }
      }
      if (typeof entry.value === 'string' && entry.value.length > 0) {
        nextHeaders[key] = entry.value;
      }
    }

    const nextUrl = s.url.trim();
    const endpointChanged = Boolean(prev && (prev.url !== nextUrl || prev.transport !== s.transport));

    return {
      id,
      name: s.name.trim(),
      enabled: s.enabled,
      transport: s.transport,
      url: nextUrl,
      headers: nextHeaders,
      timeoutMs: s.timeoutMs,
      disabledTools: Array.from(new Set(s.disabledTools.map((t) => t.trim()).filter(Boolean))),
      cachedTools: endpointChanged ? [] : (prev?.cachedTools ?? []),
      lastSyncedAt: endpointChanged ? null : (prev?.lastSyncedAt ?? null),
      lastError: endpointChanged ? null : (prev?.lastError ?? null),
    };
  });

  return persistMcpSettings(db, { servers: nextServers });
}

export function replaceStoredMcpSettings(
  db: BuddyDB,
  servers: McpServerStoredConfig[],
): StoredMcpSettings {
  return persistMcpSettings(db, { servers });
}

export function updateMcpServerSyncResult(
  db: BuddyDB,
  serverId: string,
  result: {
    tools?: McpToolDefinition[];
    lastSyncedAt?: string;
    lastError: string | null;
  },
): McpServerStoredConfig | null {
  const existing = getStoredMcpSettings(db);
  let updated: McpServerStoredConfig | null = null;
  const nextServers = existing.servers.map((s) => {
    if (s.id !== serverId) return s;
    updated = {
      ...s,
      ...(result.tools !== undefined ? { cachedTools: result.tools } : {}),
      ...(result.lastSyncedAt !== undefined ? { lastSyncedAt: result.lastSyncedAt } : {}),
      lastError: result.lastError,
    };
    return updated;
  });
  if (!updated) return null;
  persistMcpSettings(db, { servers: nextServers });
  return updated;
}

export function toPublicMcpSettingsDTO(stored: StoredMcpSettings): McpSettingsPublicDTO {
  const servers: McpServerPublicDTO[] = stored.servers.map((s) => {
    const headers: McpHeaderPublicDTO[] = Object.entries(s.headers).map(([key, value]) => {
      const isSecret = isSecretHeaderKey(key);
      return {
        key,
        value: isSecret ? '' : value,
        valueMasked: maskHeaderValue(key, value),
        isSecret,
        hasValue: value.trim().length > 0,
      };
    });

    return {
      id: s.id,
      name: s.name,
      enabled: s.enabled,
      transport: s.transport,
      url: s.url,
      headers,
      timeoutMs: s.timeoutMs,
      disabledTools: s.disabledTools,
      cachedTools: s.cachedTools,
      lastSyncedAt: s.lastSyncedAt,
      lastError: s.lastError,
    };
  });

  return { servers };
}

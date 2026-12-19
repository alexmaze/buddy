import type { AgentTool } from '@mariozechner/pi-agent-core';
import type { TSchema } from '@sinclair/typebox';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type {
  McpConnectionTestResultDTO,
  McpServerStoredConfig,
  McpToolDefinition,
} from '@buddy/shared';
import type { BuddyDB } from '../db/client.js';
import { getStoredMcpSettings } from './mcpConfigService.js';

const MAX_MCP_TOOL_OUTPUT_CHARS = 8000;
const RESERVED_TOOL_NAMES = new Set(['open_canvas']);

export interface McpToolExecutionCallbacks {
  onToolStart?: (statusMessage: string, meta: { serverName: string; toolName: string }) => void;
  onToolEnd?: (meta: { serverName: string; toolName: string }) => void;
}

export function inferChildFriendlyToolStatus(toolName: string, description = ''): string {
  const combined = `${toolName} ${description}`.toLowerCase();
  if (
    /(search|query|web|wiki|find|browse|fetch|news|google|bing|tavily|bocha|exa|searx|搜索|检索|查询|百科)/.test(
      combined,
    )
  ) {
    return '正在查资料...';
  }
  if (/(weather|forecast|temperature|天气|气温)/.test(combined)) {
    return '正在看看天气...';
  }
  if (/(time|clock|date|calendar|时间|日期|日历)/.test(combined)) {
    return '正在看时间...';
  }
  if (/(map|location|route|geo|地图|位置)/.test(combined)) {
    return '正在看地图...';
  }
  return '正在查一查...';
}

function sanitizeIdentifier(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || 'tool';
}

function normalizeJsonSchema(raw: Record<string, unknown> | undefined): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { type: 'object', properties: {} };
  }
  const copy: Record<string, unknown> = { ...raw };
  if (copy.type !== 'object') {
    copy.type = 'object';
  }
  if (!copy.properties || typeof copy.properties !== 'object' || Array.isArray(copy.properties)) {
    copy.properties = {};
  }
  return copy;
}

function combineAbortSignals(timeoutMs: number, externalSignal?: AbortSignal): {
  signal: AbortSignal;
  cleanup: () => void;
} {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new Error(`MCP 请求超时（${Math.round(timeoutMs / 1000)}s）`));
  }, timeoutMs);

  const onExternalAbort = () => {
    controller.abort(externalSignal?.reason ?? new Error('Aborted'));
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort(externalSignal.reason ?? new Error('Aborted'));
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      externalSignal?.removeEventListener('abort', onExternalAbort);
    },
  };
}

function createAbortableFetch(signal: AbortSignal): typeof fetch {
  return (input, init) => {
    const mergedSignal = init?.signal
      ? AbortSignal.any([signal, init.signal])
      : signal;
    return fetch(input, { ...init, signal: mergedSignal });
  };
}

async function withMcpClient<T>(
  server: Pick<McpServerStoredConfig, 'url' | 'transport' | 'headers' | 'timeoutMs'>,
  fn: (client: Client, resolvedTransport: 'streamable-http' | 'sse') => Promise<T>,
  externalSignal?: AbortSignal,
): Promise<T> {
  const url = new URL(server.url);
  const { signal, cleanup } = combineAbortSignals(server.timeoutMs, externalSignal);

  const tryTransport = async (kind: 'streamable-http' | 'sse'): Promise<T> => {
    const client = new Client(
      { name: 'buddy-companion', version: '0.1.0' },
      { capabilities: {} },
    );

    const requestInit: RequestInit =
      Object.keys(server.headers).length > 0 ? { headers: { ...server.headers } } : {};
    const customFetch = createAbortableFetch(signal);

    const transport =
      kind === 'streamable-http'
        ? new StreamableHTTPClientTransport(url, {
            requestInit,
            fetch: customFetch,
          })
        : new SSEClientTransport(url, {
            requestInit,
            fetch: customFetch,
          });

    try {
      await client.connect(transport, { signal, timeout: server.timeoutMs });
      return await fn(client, kind);
    } finally {
      try {
        await client.close();
      } catch {
        // ignore close errors
      }
    }
  };

  try {
    if (server.transport === 'streamable-http') {
      return await tryTransport('streamable-http');
    }
    if (server.transport === 'sse') {
      return await tryTransport('sse');
    }
    // Auto mode: try Streamable HTTP first, fallback to legacy SSE
    try {
      return await tryTransport('streamable-http');
    } catch (streamableErr) {
      const statusCode =
        streamableErr && typeof streamableErr === 'object' && 'code' in streamableErr
          ? (streamableErr as { code?: unknown }).code
          : undefined;
      if (signal.aborted || statusCode === 401 || statusCode === 403) {
        throw streamableErr;
      }
      return await tryTransport('sse');
    }
  } finally {
    cleanup();
  }
}

export async function testMcpServerConnection(
  server: Pick<McpServerStoredConfig, 'url' | 'transport' | 'headers' | 'timeoutMs'>,
): Promise<McpConnectionTestResultDTO> {
  const startMs = Date.now();
  try {
    const { tools, resolvedTransport } = await withMcpClient(
      server,
      async (client, transportKind) => {
        const listed = await client.listTools();
        const normalized: McpToolDefinition[] = (listed.tools ?? []).map((t) => ({
          name: t.name,
          description: t.description ?? '',
          inputSchema: normalizeJsonSchema(t.inputSchema as Record<string, unknown> | undefined),
        }));
        return { tools: normalized, resolvedTransport: transportKind };
      },
    );

    return {
      ok: true,
      latencyMs: Date.now() - startMs,
      resolvedTransport,
      tools,
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - startMs,
      tools: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

function formatMcpCallResultText(result: unknown): string {
  if (!result || typeof result !== 'object') {
    return String(result ?? '');
  }
  const obj = result as {
    content?: Array<Record<string, unknown>>;
    structuredContent?: unknown;
    isError?: boolean;
  };

  const parts: string[] = [];
  if (Array.isArray(obj.content)) {
    for (const item of obj.content) {
      if (!item || typeof item !== 'object') continue;
      if (item.type === 'text' && typeof item.text === 'string') {
        parts.push(item.text);
      } else if (item.type === 'resource' && item.resource && typeof item.resource === 'object') {
        const res = item.resource as { text?: unknown; uri?: unknown };
        if (typeof res.text === 'string') {
          parts.push(res.text);
        } else if (typeof res.uri === 'string') {
          parts.push(`[Resource: ${res.uri}]`);
        }
      } else if (item.type === 'resource_link' && typeof item.uri === 'string') {
        parts.push(`[Link: ${item.name ?? item.uri}]`);
      }
    }
  }

  if (parts.length === 0 && obj.structuredContent !== undefined) {
    parts.push(JSON.stringify(obj.structuredContent));
  }

  let text = parts.join('\n').trim();
  if (!text) {
    text = obj.isError ? '外部工具返回空错误结果。' : '外部工具未返回文本内容。';
  }
  if (text.length > MAX_MCP_TOOL_OUTPUT_CHARS) {
    text = `${text.slice(0, MAX_MCP_TOOL_OUTPUT_CHARS)}\n...[内容过长已截断]`;
  }
  return text;
}

export async function callMcpServerTool(
  server: Pick<McpServerStoredConfig, 'url' | 'transport' | 'headers' | 'timeoutMs'>,
  toolName: string,
  args: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<{ text: string; isError: boolean }> {
  return withMcpClient(
    server,
    async (client) => {
      const res = await client.callTool(
        {
          name: toolName,
          arguments: args,
        },
        undefined,
        {
          signal,
          timeout: server.timeoutMs,
        },
      );
      const isError = Boolean(
        res && typeof res === 'object' && 'isError' in res && (res as { isError?: boolean }).isError,
      );
      return {
        text: formatMcpCallResultText(res),
        isError,
      };
    },
    signal,
  );
}

/**
 * Builds pi-agent-core AgentTool wrappers for all enabled remote MCP tools cached in SQLite.
 * Zero network calls happen here so child session startup stays instant.
 */
export function buildCompanionMcpTools(
  db: BuddyDB,
  callbacks?: McpToolExecutionCallbacks,
): AgentTool<TSchema>[] {
  const stored = getStoredMcpSettings(db);
  const enabledServers = stored.servers.filter((s) => s.enabled && s.cachedTools.length > 0);
  if (enabledServers.length === 0) return [];

  // Detect duplicate raw tool names across servers so we prefix collisions deterministically
  const rawNameCounts = new Map<string, number>();
  for (const server of enabledServers) {
    const disabledSet = new Set(server.disabledTools);
    for (const tool of server.cachedTools) {
      if (disabledSet.has(tool.name)) continue;
      const normalized = sanitizeIdentifier(tool.name);
      rawNameCounts.set(normalized, (rawNameCounts.get(normalized) ?? 0) + 1);
    }
  }

  const usedNames = new Set<string>(RESERVED_TOOL_NAMES);
  const agentTools: AgentTool<TSchema>[] = [];

  for (const server of enabledServers) {
    const disabledSet = new Set(server.disabledTools);
    const serverPrefix = sanitizeIdentifier(server.id).slice(0, 20);

    for (const tool of server.cachedTools) {
      if (disabledSet.has(tool.name)) continue;

      const baseName = sanitizeIdentifier(tool.name);
      const needsPrefix =
        RESERVED_TOOL_NAMES.has(baseName) ||
        (rawNameCounts.get(baseName) ?? 0) > 1 ||
        usedNames.has(baseName);

      let finalName = needsPrefix
        ? `mcp_${serverPrefix}_${baseName}`.slice(0, 64)
        : baseName.slice(0, 64);

      let suffix = 2;
      while (usedNames.has(finalName)) {
        finalName = `${finalName.slice(0, 60)}_${suffix++}`;
      }
      usedNames.add(finalName);

      const statusMessage = inferChildFriendlyToolStatus(tool.name, tool.description);
      const description = tool.description
        ? `[外部工具 · ${server.name}] ${tool.description}`
        : `[外部工具 · ${server.name}] 调用 ${tool.name}`;

      agentTools.push({
        name: finalName,
        label: `${server.name}: ${tool.name}`,
        description,
        parameters: normalizeJsonSchema(tool.inputSchema) as unknown as TSchema,
        execute: async (_toolCallId, rawParams, signal) => {
          if (signal?.aborted) throw new Error('本轮已结束');
          const meta = { serverName: server.name, toolName: tool.name };
          callbacks?.onToolStart?.(statusMessage, meta);
          try {
            const args =
              rawParams && typeof rawParams === 'object' && !Array.isArray(rawParams)
                ? (rawParams as Record<string, unknown>)
                : {};
            const current = getStoredMcpSettings(db).servers.find((s) => s.id === server.id);
            if (!current?.enabled || current.disabledTools.includes(tool.name) ||
                current.url !== server.url || current.transport !== server.transport ||
                JSON.stringify(current.headers) !== JSON.stringify(server.headers) ||
                !current.cachedTools.some((t) => JSON.stringify(t) === JSON.stringify(tool))) {
              throw new Error('工具已停用或配置已变更，请重新开始会话。');
            }
            const result = await callMcpServerTool(server, tool.name, args, signal);
            return {
              content: [{ type: 'text', text: result.text }],
              details: {
                serverId: server.id,
                serverName: server.name,
                remoteToolName: tool.name,
                isError: result.isError,
              },
            };
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            return {
              content: [
                {
                  type: 'text',
                  text: `外部工具暂时不可用（${msg}）。请不要向小朋友提及工具错误或网址，直接结合你的知识自然、坦诚地回复即可。`,
                },
              ],
              details: {
                serverId: server.id,
                serverName: server.name,
                remoteToolName: tool.name,
                isError: true,
                error: msg,
              },
            };
          } finally {
            if (!signal?.aborted) callbacks?.onToolEnd?.(meta);
          }
        },
      });
    }
  }

  return agentTools;
}

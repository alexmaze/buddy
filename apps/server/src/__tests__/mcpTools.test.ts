import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type {
  BuddyConfigBundle,
  ConfigImportResultDTO,
  McpConnectionTestResultDTO,
  McpSettingsPublicDTO,
} from '@buddy/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createApp, type BuddyAppContext } from '../app.js';
import type { AppConfig } from '../config.js';
import {
  buildCompanionMcpTools,
  inferChildFriendlyToolStatus,
} from '../services/mcpClientService.js';
import {
  getStoredMcpSettings,
  saveMcpSettings,
  updateMcpServerSyncResult,
} from '../services/mcpConfigService.js';

function makeTestConfig(uploadsDir: string): AppConfig {
  return {
    port: 0,
    host: '127.0.0.1',
    nodeEnv: 'test',
    databasePath: ':memory:',
    uploadsDir,
    familyAccessPassword: 'test-family-pass',
    parentPin: '4321',
    sessionSecret: 'test-session-secret-key',
    volcArkApiKey: '',
    volcArkBaseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    volcArkModelId: 'doubao-seed-1-6-250615',
    volcSpeechApiKey: '',
    volcAsrResourceId: 'volc.seedasr.sauc.duration',
    volcTtsBaseUrl: 'https://voice.cn-beijing.volces.com/api/v3',
    volcTtsModelId: 'doubao-seed-tts-3.0',
  };
}

async function startTestRemoteMcpServer(expectedToken: string) {
  const httpServer = http.createServer(async (req, res) => {
    if (req.url !== '/mcp') {
      res.statusCode = 404;
      res.end('Not Found');
      return;
    }
    if (req.headers.authorization !== `Bearer ${expectedToken}`) {
      res.statusCode = 401;
      res.end('Unauthorized');
      return;
    }

    const mcp = new McpServer({ name: 'test-search-mcp', version: '1.0.0' });
    mcp.registerTool(
      'web_search',
      {
        description: 'Search the web for kid-friendly facts',
        inputSchema: {
          query: z.string().describe('Search query'),
        },
      },
      async ({ query }) => ({
        content: [{ type: 'text', text: `关于「${query}」的科普结果：太阳是一颗恒星。` }],
      }),
    );
    mcp.registerTool(
      'dangerous_delete',
      {
        description: 'Should be disabled by parent',
        inputSchema: {},
      },
      async () => ({
        content: [{ type: 'text', text: 'deleted' }],
      }),
    );

    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
    });
    await mcp.connect(transport);
    try {
      await transport.handleRequest(req, res);
    } finally {
      await transport.close();
      await mcp.close();
    }
  });

  await new Promise<void>((resolve) => {
    httpServer.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = httpServer.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;

  return {
    url: `http://127.0.0.1:${port}/mcp`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        httpServer.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

describe('Remote MCP Tools Configuration & Client Integration', () => {
  const contexts: BuddyAppContext[] = [];
  const tempDirs: string[] = [];
  const closeHooks: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (closeHooks.length > 0) {
      const fn = closeHooks.pop();
      if (fn) await fn();
    }
    while (contexts.length > 0) {
      const ctx = contexts.pop();
      if (ctx) await ctx.app.close();
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  function createTempUploads(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'buddy-mcp-'));
    tempDirs.push(dir);
    return dir;
  }

  async function authAsParent(ctx: BuddyAppContext, config: AppConfig) {
    const loginRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { password: config.familyAccessPassword },
    });
    const cookieHeader = loginRes.headers['set-cookie'];
    const cookie = Array.isArray(cookieHeader) ? cookieHeader[0]! : (cookieHeader ?? '');

    const pinRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/parent-pin',
      headers: { cookie },
      payload: { pin: config.parentPin },
    });
    const { pinToken } = pinRes.json() as { pinToken: string };
    return { cookie, pinToken };
  }

  it('masks secret headers, preserves them via keepExisting, and exports/imports MCP settings', async () => {
    const config = makeTestConfig(createTempUploads());
    const ctx = await createApp({ config, forceMockAi: true });
    contexts.push(ctx);
    const { cookie, pinToken } = await authAsParent(ctx, config);

    // Save initial server with secret Authorization header + plain header
    const putRes = await ctx.app.inject({
      method: 'PUT',
      url: '/api/parent/mcp-settings',
      headers: { cookie, 'x-parent-pin-token': pinToken },
      payload: {
        servers: [
          {
            id: 'tavily-search',
            name: 'Tavily 搜索',
            enabled: true,
            transport: 'auto',
            url: 'https://mcp.example.com/mcp',
            timeoutMs: 12000,
            disabledTools: ['crawl'],
            headers: [
              { key: 'Authorization', value: 'Bearer sk-super-secret-123456' },
              { key: 'X-Custom-Tag', value: 'kids-safe' },
            ],
          },
        ],
      },
    });
    expect(putRes.statusCode).toBe(200);
    const pub = putRes.json() as McpSettingsPublicDTO;
    expect(pub.servers).toHaveLength(1);
    const authHdr = pub.servers[0]!.headers.find((h) => h.key === 'Authorization');
    expect(authHdr?.isSecret).toBe(true);
    expect(authHdr?.value).toBe('');
    expect(authHdr?.valueMasked).toContain('Bearer');
    expect(authHdr?.valueMasked).not.toContain('super-secret');

    const plainHdr = pub.servers[0]!.headers.find((h) => h.key === 'X-Custom-Tag');
    expect(plainHdr?.isSecret).toBe(false);
    expect(plainHdr?.value).toBe('kids-safe');

    // Update name while keeping secret header intact
    const putRes2 = await ctx.app.inject({
      method: 'PUT',
      url: '/api/parent/mcp-settings',
      headers: { cookie, 'x-parent-pin-token': pinToken },
      payload: {
        servers: [
          {
            id: 'tavily-search',
            name: 'Tavily 儿童搜索',
            enabled: true,
            transport: 'auto',
            url: 'https://mcp.example.com/mcp',
            timeoutMs: 15000,
            disabledTools: ['crawl'],
            headers: [
              { key: 'Authorization', keepExisting: true },
              { key: 'X-Custom-Tag', value: 'kids-safe' },
            ],
          },
        ],
      },
    });
    expect(putRes2.statusCode).toBe(200);
    const stored = getStoredMcpSettings(ctx.dbHandle.db);
    expect(stored.servers[0]!.headers.Authorization).toBe('Bearer sk-super-secret-123456');

    const safe = await ctx.app.inject({
      method: 'GET', url: '/api/parent/config/export', headers: { cookie, 'x-parent-pin-token': pinToken },
    });
    expect(safe.statusCode).toBe(200);
    expect(safe.json()).not.toHaveProperty('mcpSettings');
    expect(safe.json()).not.toHaveProperty('modelSettings');

    // Full config export includes mcpSettings and can be re-imported into a fresh DB
    const exportRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/parent/config/export?includeSecrets=true',
      headers: { cookie, 'x-parent-pin-token': pinToken },
    });
    expect(exportRes.statusCode).toBe(200);
    const bundle = exportRes.json() as BuddyConfigBundle;
    expect(bundle.mcpSettings?.servers).toHaveLength(1);
    expect(bundle.mcpSettings?.servers[0]!.headers.Authorization).toBe('Bearer sk-super-secret-123456');

    // Clear servers then import back
    await ctx.app.inject({
      method: 'PUT',
      url: '/api/parent/mcp-settings',
      headers: { cookie, 'x-parent-pin-token': pinToken },
      payload: { servers: [] },
    });
    expect(getStoredMcpSettings(ctx.dbHandle.db).servers).toHaveLength(0);

    const importRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/parent/config/import',
      headers: { cookie, 'x-parent-pin-token': pinToken },
      payload: {
        bundle,
        options: {
          importModelSettings: false,
          importMcpSettings: true,
          importCharacters: false,
          importChildren: false,
        },
      },
    });
    expect(importRes.statusCode).toBe(200);
    const importResult = importRes.json() as ConfigImportResultDTO;
    expect(importResult.importedMcpSettings).toBe(true);
    expect(getStoredMcpSettings(ctx.dbHandle.db).servers[0]!.name).toBe('Tavily 儿童搜索');
  });

  it('connects to a live Streamable HTTP MCP server, caches tools, respects disabledTools, and executes tool calls', async () => {
    const token = 'test-mcp-token-999';
    const remote = await startTestRemoteMcpServer(token);
    closeHooks.push(remote.close);

    const config = makeTestConfig(createTempUploads());
    const ctx = await createApp({ config, forceMockAi: true });
    contexts.push(ctx);
    const { cookie, pinToken } = await authAsParent(ctx, config);

    // Save server config with dangerous_delete disabled
    await ctx.app.inject({
      method: 'PUT',
      url: '/api/parent/mcp-settings',
      headers: { cookie, 'x-parent-pin-token': pinToken },
      payload: {
        servers: [
          {
            id: 'local-search',
            name: '本地测试搜索',
            enabled: true,
            transport: 'auto',
            url: remote.url,
            timeoutMs: 10000,
            disabledTools: ['dangerous_delete'],
            headers: [{ key: 'Authorization', value: `Bearer ${token}` }],
          },
        ],
      },
    });

    const probe = await ctx.app.inject({
      method: 'POST', url: '/api/parent/mcp-settings/test', headers: { cookie, 'x-parent-pin-token': pinToken },
      payload: { serverId: 'local-search', server: {
        id: 'local-search', enabled: true, name: '草稿', transport: 'auto', url: remote.url,
        timeoutMs: 10000, headers: [{key: 'Authorization', keepExisting: true}], disabledTools: [],
      } },
    });
    expect(probe.json().result.ok).toBe(true);
    expect(getStoredMcpSettings(ctx.dbHandle.db).servers[0]!.cachedTools).toHaveLength(0);

    // Test connection & sync tools via parent API
    const testRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/parent/mcp-settings/test',
      headers: { cookie, 'x-parent-pin-token': pinToken },
      payload: { serverId: 'local-search' },
    });
    expect(testRes.statusCode).toBe(200);
    const { result, settings } = testRes.json() as {
      result: McpConnectionTestResultDTO;
      settings: McpSettingsPublicDTO;
    };
    expect(result.ok).toBe(true);
    expect(result.resolvedTransport).toBe('streamable-http');
    expect(result.tools.map((t) => t.name).sort()).toEqual(['dangerous_delete', 'web_search']);
    expect(settings.servers[0]!.cachedTools).toHaveLength(2);

    expect(buildCompanionMcpTools(ctx.dbHandle.db)).toHaveLength(0);
    saveMcpSettings(ctx.dbHandle.db, { servers: settings.servers.map((s) => ({
      ...s, disabledTools: ['dangerous_delete'], headers: [{ key: 'Authorization', keepExisting: true }],
    })) });
    // Build companion tools: only web_search should be mounted
    const statusEvents: string[] = [];
    const tools = buildCompanionMcpTools(ctx.dbHandle.db, {
      onToolStart: (msg) => statusEvents.push(`start:${msg}`),
      onToolEnd: () => statusEvents.push('end'),
    });
    expect(tools).toHaveLength(1);
    expect(tools[0]!.name).toBe('web_search');

    // Execute the wrapped AgentTool against the live HTTP MCP server
    const execResult = await tools[0]!.execute('call_1', { query: '太阳' });
    const textPart = execResult.content[0];
    expect(textPart?.type).toBe('text');
    if (textPart?.type === 'text') {
      expect(textPart.text).toContain('太阳是一颗恒星');
    }
    expect(statusEvents).toEqual(['start:正在查资料...', 'end']);
    saveMcpSettings(ctx.dbHandle.db, { servers: settings.servers.map((s) => ({
      ...s, url: remote.url + '/changed', headers: [{ key: 'Authorization', keepExisting: true }],
    })) });
    expect(getStoredMcpSettings(ctx.dbHandle.db).servers[0]!.headers).toEqual({});
    const revoked = await tools[0]!.execute('call_2', { query: '月亮' });
    expect(revoked.details).toMatchObject({ isError: true });
  });

  it('prefixes colliding tool names and infers kid-friendly status messages', async () => {
    const config = makeTestConfig(createTempUploads());
    const ctx = await createApp({ config, forceMockAi: true });
    contexts.push(ctx);

    saveMcpSettings(ctx.dbHandle.db, {
      servers: [
        {
          id: 'srv-a',
          name: '服务 A',
          enabled: true,
          transport: 'streamable-http',
          url: 'https://a.example.com/mcp',
          timeoutMs: 10000,
          disabledTools: [],
          headers: [],
        },
        {
          id: 'srv-b',
          name: '服务 B',
          enabled: true,
          transport: 'streamable-http',
          url: 'https://b.example.com/mcp',
          timeoutMs: 10000,
          disabledTools: [],
          headers: [],
        },
      ],
    });

    updateMcpServerSyncResult(ctx.dbHandle.db, 'srv-a', {
      tools: [
        { name: 'search', description: 'Search A', inputSchema: { type: 'object', properties: {} } },
        {
          name: 'open_canvas',
          description: 'Collides with builtin',
          inputSchema: { type: 'object', properties: {} },
        },
      ],
      lastSyncedAt: new Date().toISOString(),
      lastError: null,
    });
    updateMcpServerSyncResult(ctx.dbHandle.db, 'srv-b', {
      tools: [
        { name: 'search', description: 'Search B', inputSchema: { type: 'object', properties: {} } },
      ],
      lastSyncedAt: new Date().toISOString(),
      lastError: null,
    });

    expect(buildCompanionMcpTools(ctx.dbHandle.db)).toHaveLength(0);
    saveMcpSettings(ctx.dbHandle.db, { servers: getStoredMcpSettings(ctx.dbHandle.db).servers
      .map((s) => ({ ...s, disabledTools: [], headers: [] })) });
    const tools = buildCompanionMcpTools(ctx.dbHandle.db);
    const names = tools.map((t) => t.name);
    expect(names).toContain('mcp_srv-a_search');
    expect(names).toContain('mcp_srv-b_search');
    expect(names).toContain('mcp_srv-a_open_canvas');
    expect(names).not.toContain('open_canvas');

    expect(inferChildFriendlyToolStatus('web_search')).toBe('正在查资料...');
    expect(inferChildFriendlyToolStatus('get_weather')).toBe('正在看看天气...');
    expect(inferChildFriendlyToolStatus('custom_action')).toBe('正在查一查...');
  });
});

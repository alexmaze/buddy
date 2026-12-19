import { useEffect, useRef, useState } from 'react';
import type {
  McpConnectionTestResultDTO,
  McpServerInput,
  McpServerPublicDTO,
  McpSettingsPublicDTO,
  McpToolDefinition,
  McpTransport,
} from '@buddy/shared';
import {
  AlertTriangle,
  CheckCircle2,
  FileJson,
  KeyRound,
  Plug,
  Plus,
  RefreshCw,
  Save,
  Trash2,
  Wrench,
  XCircle,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { api } from '@/lib/api';

interface McpConfigTabProps {
  pinToken: string;
  settings: McpSettingsPublicDTO;
  onUpdated: (next: McpSettingsPublicDTO) => void;
}

interface EditableHeaderRow {
  rowId: string;
  key: string;
  value: string;
  valueMasked: string;
  isSecret: boolean;
  hasExistingSecret: boolean;
  editingSecret: boolean;
}

interface EditableMcpServer {
  localKey: string;
  id: string;
  name: string;
  enabled: boolean;
  transport: McpTransport;
  url: string;
  headers: EditableHeaderRow[];
  timeoutMs: number;
  disabledTools: string[];
  cachedTools: McpToolDefinition[];
  lastSyncedAt: string | null;
  lastError: string | null;
  isNew?: boolean;
}

const SECRET_HEADER_RE =
  /(authorization|api[-_]?key|token|secret|password|cookie|x-auth|credential)/i;

function makeRowId(): string {
  return `hdr_${Math.random().toString(36).slice(2, 10)}`;
}

function makeServerId(baseName: string, existingIds: Set<string>): string {
  const cleaned = baseName
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  let candidate = cleaned || `mcp-${Date.now().toString(36)}`;
  let idx = 2;
  while (existingIds.has(candidate)) {
    candidate = `${cleaned || 'mcp'}-${idx++}`;
  }
  return candidate;
}

function mapPublicToEditable(server: McpServerPublicDTO): EditableMcpServer {
  return {
    localKey: makeRowId(),
    id: server.id,
    name: server.name,
    enabled: server.enabled,
    transport: server.transport,
    url: server.url,
    headers: server.headers.map((h) => ({
      rowId: makeRowId(),
      key: h.key,
      value: h.isSecret ? '' : h.value,
      valueMasked: h.valueMasked,
      isSecret: h.isSecret,
      hasExistingSecret: h.isSecret && h.hasValue,
      editingSecret: false,
    })),
    timeoutMs: server.timeoutMs,
    disabledTools: [...server.disabledTools],
    cachedTools: [...server.cachedTools],
    lastSyncedAt: server.lastSyncedAt,
    lastError: server.lastError,
  };
}

function toServerInput(server: EditableMcpServer): McpServerInput {
  return {
    id: server.id.trim(),
    name: server.name.trim() || server.id.trim(),
    enabled: server.enabled,
    transport: server.transport,
    url: server.url.trim(),
    timeoutMs: Math.max(1000, Math.min(120_000, Math.round(server.timeoutMs || 15_000))),
    disabledTools: server.disabledTools,
    lastSyncedAt: server.lastSyncedAt,
    headers: server.headers
      .map((h) => {
        const key = h.key.trim();
        if (!key) return null;
        if (h.hasExistingSecret && !h.editingSecret && !h.value.trim()) {
          return { key, keepExisting: true };
        }
        if (!h.value.trim()) return null;
        return { key, value: h.value.trim(), keepExisting: false };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null),
  };
}

function parseTransportFromJson(raw: unknown): McpTransport {
  if (typeof raw !== 'string') return 'auto';
  const v = raw.trim().toLowerCase();
  if (v === 'sse') return 'sse';
  if (v === 'streamable-http' || v === 'streamablehttp' || v === 'http') {
    return 'streamable-http';
  }
  return 'auto';
}

function parseMcpServersJson(
  rawText: string,
  existingIds: Set<string>,
): { servers: EditableMcpServer[]; warnings: string[]; error?: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { servers: [], warnings: [], error: 'JSON 格式有误，请检查括号与引号是否完整。' };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      servers: [],
      warnings: [],
      error: '请粘贴标准 MCP JSON 对象（例如 {"mcpServers": { "tavily": { "url": "https://..." } }}）。',
    };
  }

  const root = parsed as Record<string, unknown>;
  const mapSource: Record<string, unknown> =
    root.mcpServers && typeof root.mcpServers === 'object' && !Array.isArray(root.mcpServers)
      ? (root.mcpServers as Record<string, unknown>)
      : root.servers && typeof root.servers === 'object' && !Array.isArray(root.servers)
        ? (root.servers as Record<string, unknown>)
        : typeof root.url === 'string'
          ? { [typeof root.name === 'string' ? root.name : 'remote-mcp']: root }
          : root;

  const imported: EditableMcpServer[] = [];
  const warnings: string[] = [];
  const usedIds = new Set(existingIds);

  for (const [key, val] of Object.entries(mapSource)) {
    if (!val || typeof val !== 'object' || Array.isArray(val)) continue;
    const cfg = val as Record<string, unknown>;

    const url =
      typeof cfg.url === 'string'
        ? cfg.url.trim()
        : typeof cfg.serverUrl === 'string'
          ? cfg.serverUrl.trim()
          : typeof cfg.baseUrl === 'string'
            ? cfg.baseUrl.trim()
            : '';

    if (!url) {
      if (typeof cfg.command === 'string') {
        warnings.push(`已跳过「${key}」：该项为本地 stdio 命令（${cfg.command}），当前仅支持远程 HTTP/SSE MCP 服务。`);
      } else {
        warnings.push(`已跳过「${key}」：缺少远程 url 字段。`);
      }
      continue;
    }

    if (!/^https?:\/\//i.test(url)) {
      warnings.push(`已跳过「${key}」：url 必须以 http:// 或 https:// 开头。`);
      continue;
    }

    const headers: EditableHeaderRow[] = [];
    if (cfg.headers && typeof cfg.headers === 'object' && !Array.isArray(cfg.headers)) {
      for (const [hk, hv] of Object.entries(cfg.headers as Record<string, unknown>)) {
        if (typeof hv === 'string' && hk.trim()) {
          headers.push({
            rowId: makeRowId(),
            key: hk.trim(),
            value: hv,
            valueMasked: '',
            isSecret: SECRET_HEADER_RE.test(hk),
            hasExistingSecret: false,
            editingSecret: true,
          });
        }
      }
    }

    const id = makeServerId(key, usedIds);
    usedIds.add(id);

    imported.push({
      localKey: makeRowId(),
      id,
      name: typeof cfg.name === 'string' && cfg.name.trim() ? cfg.name.trim() : key,
      enabled: cfg.disabled === true ? false : true,
      transport: parseTransportFromJson(cfg.transport ?? cfg.type),
      url,
      headers,
      timeoutMs:
        typeof cfg.timeout === 'number' && cfg.timeout >= 1000
          ? Math.min(120_000, Math.round(cfg.timeout))
          : typeof cfg.timeoutMs === 'number' && cfg.timeoutMs >= 1000
            ? Math.min(120_000, Math.round(cfg.timeoutMs))
            : 15_000,
      disabledTools: [],
      cachedTools: [],
      lastSyncedAt: null,
      lastError: null,
      isNew: true,
    });
  }

  if (imported.length === 0) {
    return {
      servers: [],
      warnings,
      error:
        warnings.length > 0
          ? warnings.join(' ')
          : '未识别到有效的远程 MCP 服务（需包含 http:// 或 https:// 的 url 字段）。',
    };
  }

  return { servers: imported, warnings };
}

export function McpConfigTab({ pinToken, settings, onUpdated }: McpConfigTabProps) {
  const [servers, setServers] = useState<EditableMcpServer[]>(() =>
    settings.servers.map(mapPublicToEditable),
  );
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, McpConnectionTestResultDTO>>({});

  // JSON import dialog state
  const [jsonDialogOpen, setJsonDialogOpen] = useState(false);
  const [jsonText, setJsonText] = useState('');
  const [jsonError, setJsonError] = useState<string | null>(null);
  const [jsonWarnings, setJsonWarnings] = useState<string[]>([]);

  const skipNextSyncRef = useRef(false);

  useEffect(() => {
    if (skipNextSyncRef.current) {
      skipNextSyncRef.current = false;
      return;
    }
    setServers(settings.servers.map(mapPublicToEditable));
  }, [settings]);

  const updateServer = (
    localKey: string,
    updater: (prev: EditableMcpServer) => EditableMcpServer,
  ) => {
    setServers((prev) => prev.map((s) => (s.localKey === localKey ? updater(s) : s)));
  };

  const handleAddServer = () => {
    const existingIds = new Set(servers.map((s) => s.id));
    const newId = makeServerId('web-search', existingIds);
    setServers((prev) => [
      ...prev,
      {
        localKey: makeRowId(),
        id: newId,
        name: '新远程 MCP 服务',
        enabled: true,
        transport: 'auto',
        url: '',
        headers: [],
        timeoutMs: 15_000,
        disabledTools: [],
        cachedTools: [],
        lastSyncedAt: null,
        lastError: null,
        isNew: true,
      },
    ]);
    setSaveMessage(null);
    setSaveError(null);
  };

  const handleDeleteServer = (localKey: string) => {
    setServers((prev) => prev.filter((s) => s.localKey !== localKey));
    setSaveMessage(null);
    setSaveError(null);
  };

  const handleToggleTool = (localKey: string, toolName: string) => {
    updateServer(localKey, (s) => {
      const set = new Set(s.disabledTools);
      if (set.has(toolName)) {
        set.delete(toolName);
      } else {
        set.add(toolName);
      }
      return { ...s, disabledTools: Array.from(set) };
    });
  };

  const handleSetAllTools = (localKey: string, enableAll: boolean) => {
    updateServer(localKey, (s) => ({
      ...s,
      disabledTools: enableAll ? [] : s.cachedTools.map((t) => t.name),
    }));
  };

  const handleSaveAll = async () => {
    setSaving(true);
    setSaveMessage(null);
    setSaveError(null);
    try {
      const payload = { servers: servers.map(toServerInput) };
      const updated = await api.saveMcpSettings(pinToken, payload);
      skipNextSyncRef.current = true;
      onUpdated(updated);
      setServers(updated.servers.map(mapPublicToEditable));
      setSaveMessage('已保存 MCP 工具配置（儿童端新会话自动热生效）。');
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleTestAndSync = async (server: EditableMcpServer) => {
    setTestingId(server.localKey);
    setSaveError(null);
    try {
      const saved = settings.servers.find((s) => s.id === server.id);
      if (!saved || JSON.stringify(toServerInput(server)) !== JSON.stringify(toServerInput(mapPublicToEditable(saved)))) {
        setSaveError('请先保存本服务的修改，再同步工具。更换地址或协议后需重新填写密钥。');
        return;
      }
      const { result, settings: nextSettings } = await api.testMcpServer(pinToken, { serverId: server.id });
      setTestResults((prev) => ({ ...prev, [server.localKey]: result }));
      const updated = nextSettings.servers.find((s) => s.id === server.id);
      if (updated) {
        updateServer(server.localKey, (s) => ({
          ...s, cachedTools: updated.cachedTools, disabledTools: updated.disabledTools,
          lastSyncedAt: updated.lastSyncedAt, lastError: updated.lastError,
        }));
        skipNextSyncRef.current = true;
        onUpdated(nextSettings);
      }
    } catch (err) {
      setTestResults((prev) => ({
        ...prev,
        [server.localKey]: {
          ok: false,
          latencyMs: 0,
          tools: [],
          error: err instanceof Error ? err.message : String(err),
        },
      }));
    } finally {
      setTestingId(null);
    }
  };

  const handleApplyJsonImport = () => {
    setJsonError(null);
    setJsonWarnings([]);
    const existingIds = new Set(servers.map((s) => s.id));
    const parsed = parseMcpServersJson(jsonText, existingIds);
    if (parsed.error) {
      setJsonError(parsed.error);
      setJsonWarnings(parsed.warnings);
      return;
    }
    setServers((prev) => [...prev, ...parsed.servers]);
    setJsonWarnings(parsed.warnings);
    setJsonText('');
    setJsonDialogOpen(false);
    setSaveMessage(
      `已解析导入 ${parsed.servers.length} 个远程 MCP 服务，请点击「保存全部配置」后测试并勾选工具。`,
    );
  };

  const totalEnabledTools = servers.reduce((acc, s) => {
    if (!s.enabled) return acc;
    const disabled = new Set(s.disabledTools);
    return acc + s.cachedTools.filter((t) => !disabled.has(t.name)).length;
  }, 0);

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <span className="flex h-7 w-7 items-center justify-center rounded-xl bg-amber-100/90 text-amber-600 dark:bg-amber-500/15 dark:text-amber-300">
                <Plug className="h-4 w-4" />
              </span>
              远程 MCP 工具扩展（儿童陪伴聊天）
            </CardTitle>
            <CardDescription className="mt-1">
              接入远程 Streamable HTTP / SSE MCP 服务（如 Tavily、博查、Exa、SearXNG MCP
              等），为所有儿童伙伴提供联网检索、天气、百科等实时扩展能力。敏感 Header 将在服务端脱敏存储。
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="secondary" className="px-2.5 py-1 text-xs">
              <Wrench className="mr-1 h-3 w-3" />
              已启用 {totalEnabledTools} 个工具
            </Badge>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setJsonError(null);
                setJsonWarnings([]);
                setJsonDialogOpen(true);
              }}
            >
              <FileJson className="h-3.5 w-3.5" />
              粘贴 JSON 导入
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={handleAddServer}>
              <Plus className="h-3.5 w-3.5" />
              新增 MCP 服务
            </Button>
            <Button
              type="button"
              variant="warm"
              size="sm"
              disabled={saving}
              onClick={() => void handleSaveAll()}
            >
              {saving ? (
                <RefreshCw className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Save className="h-3.5 w-3.5" />
              )}
              保存全部配置
            </Button>
          </div>
        </CardHeader>

        {(saveMessage || saveError) && (
          <CardContent className="pt-0">
            {saveMessage && (
              <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>{saveMessage}</span>
              </div>
            )}
            {saveError && (
              <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-500/35 dark:bg-rose-500/15 dark:text-rose-300">
                <XCircle className="h-4 w-4 shrink-0" />
                <span>{saveError}</span>
              </div>
            )}
          </CardContent>
        )}
      </Card>

      {servers.length === 0 ? (
        <Card className="border-dashed">
          <CardContent className="flex flex-col items-center justify-center gap-3 py-10 text-center">
            <Plug className="h-10 w-10 text-slate-300 dark:text-slate-600" />
            <div className="space-y-1">
              <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">尚未配置任何远程 MCP 服务</p>
              <p className="max-w-md text-xs text-slate-500 dark:text-slate-400">
                你可以点击右上角「新增 MCP 服务」手动填写，或点击「粘贴 JSON 导入」直接粘贴
                Tavily / 博查 / 自建 SearXNG MCP 等平台提供的标准{' '}
                <code className="rounded bg-slate-100 px-1 py-0.5 dark:bg-slate-950/80 dark:text-slate-200">mcpServers</code> JSON 配置。
              </p>
            </div>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setJsonDialogOpen(true)}
              >
                <FileJson className="h-3.5 w-3.5" />
                粘贴 JSON 导入
              </Button>
              <Button type="button" variant="warm" size="sm" onClick={handleAddServer}>
                <Plus className="h-3.5 w-3.5" />
                新增远程 MCP
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          {servers.map((server) => {
            const testRes = testResults[server.localKey];
            const disabledSet = new Set(server.disabledTools);
            const activeCount = server.cachedTools.filter((t) => !disabledSet.has(t.name)).length;

            return (
              <Card key={server.localKey} className={server.enabled ? '' : 'opacity-75'}>
                <CardHeader className="pb-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="flex cursor-pointer items-center gap-2 text-sm font-bold text-slate-900 dark:text-slate-100">
                        <input
                          type="checkbox"
                          checked={server.enabled}
                          onChange={(e) =>
                            updateServer(server.localKey, (s) => ({ ...s, enabled: e.target.checked }))
                          }
                          className="h-4 w-4 rounded border-slate-300 accent-amber-500 dark:border-slate-600"
                        />
                        {server.name || '未命名服务'}
                      </label>
                      <Badge variant={server.enabled ? 'default' : 'secondary'} className="text-[11px]">
                        {server.enabled ? '已启用' : '已停用'}
                      </Badge>
                      <Badge variant="outline" className="text-[11px]">
                        已选工具 {activeCount} / {server.cachedTools.length}
                      </Badge>
                      {server.isNew && (
                        <Badge variant="outline" className="border-amber-300 bg-amber-50 text-[11px] text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300">
                          未保存
                        </Badge>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={testingId === server.localKey || !server.url.trim()}
                        onClick={() => void handleTestAndSync(server)}
                      >
                        <RefreshCw
                          className={`h-3.5 w-3.5 ${testingId === server.localKey ? 'animate-spin' : ''}`}
                        />
                        {testingId === server.localKey ? '连接中...' : '测试连接 & 拉取工具'}
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="text-rose-600 hover:bg-rose-50 hover:text-rose-700 dark:text-rose-400 dark:hover:bg-rose-500/15 dark:hover:text-rose-300"
                        onClick={() => handleDeleteServer(server.localKey)}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                </CardHeader>

                <CardContent className="space-y-4">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <div className="space-y-1">
                      <label className="text-xs font-medium text-slate-600 dark:text-slate-300">服务名称</label>
                      <Input
                        value={server.name}
                        onChange={(e) =>
                          updateServer(server.localKey, (s) => ({ ...s, name: e.target.value }))
                        }
                        placeholder="如：Tavily 联网搜索"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-xs font-medium text-slate-600 dark:text-slate-300">服务 ID</label>
                      <Input
                        value={server.id}
                        disabled={!server.isNew}
                        onChange={(e) =>
                          updateServer(server.localKey, (s) => ({ ...s, id: e.target.value }))
                        }
                        placeholder="tavily-search"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-xs font-medium text-slate-600 dark:text-slate-300">传输协议</label>
                      <select
                        value={server.transport}
                        onChange={(e) =>
                          updateServer(server.localKey, (s) => ({
                            ...s,
                            transport: e.target.value as McpTransport,
                          }))
                        }
                        className="flex h-11 w-full rounded-2xl border border-slate-200/80 bg-white/90 px-3.5 text-sm text-slate-800 shadow-2xs focus:border-amber-300 focus:outline-none focus:ring-2 focus:ring-amber-300/60 dark:border-slate-700/80 dark:bg-slate-800/90 dark:text-slate-100 dark:focus:border-amber-400/70"
                      >
                        <option value="auto">自动探测（优先 Streamable HTTP）</option>
                        <option value="streamable-http">Streamable HTTP</option>
                        <option value="sse">SSE（旧版）</option>
                      </select>
                    </div>
                    <div className="space-y-1">
                      <label className="text-xs font-medium text-slate-600 dark:text-slate-300">单次超时（毫秒）</label>
                      <Input
                        type="number"
                        min={1000}
                        max={120000}
                        step={1000}
                        value={server.timeoutMs}
                        onChange={(e) =>
                          updateServer(server.localKey, (s) => ({
                            ...s,
                            timeoutMs: Number(e.target.value) || 15_000,
                          }))
                        }
                      />
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs font-medium text-slate-600 dark:text-slate-300">远程 MCP URL</label>
                    <Input
                      value={server.url}
                      onChange={(e) =>
                        updateServer(server.localKey, (s) => ({ ...s, url: e.target.value }))
                      }
                      placeholder="https://mcp.example.com/mcp"
                      className="font-mono text-xs"
                    />
                  </div>

                  {/* Custom Headers */}
                  <div className="space-y-2 rounded-2xl border border-white/85 bg-amber-50/35 p-3.5 dark:border-slate-700/70 dark:bg-amber-500/10">
                    <div className="flex items-center justify-between">
                      <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200">
                        <KeyRound className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400" />
                        请求头 Headers（如 Authorization / X-API-Key）
                      </span>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-7 px-2 text-xs"
                        onClick={() =>
                          updateServer(server.localKey, (s) => ({
                            ...s,
                            headers: [
                              ...s.headers,
                              {
                                rowId: makeRowId(),
                                key: '',
                                value: '',
                                valueMasked: '',
                                isSecret: false,
                                hasExistingSecret: false,
                                editingSecret: true,
                              },
                            ],
                          }))
                        }
                      >
                        <Plus className="h-3 w-3" />
                        添加 Header
                      </Button>
                    </div>

                    {server.headers.length === 0 ? (
                      <p className="text-xs text-slate-400 dark:text-slate-500">
                        无额外请求头（若认证参数已在 URL 中则无需填写）。
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {server.headers.map((h) => (
                          <div key={h.rowId} className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
                            <Input
                              autoComplete="off"
                              value={h.key}
                              onChange={(e) =>
                                updateServer(server.localKey, (s) => ({
                                  ...s,
                                  headers: s.headers.map((row) =>
                                    row.rowId === h.rowId
                                      ? {
                                          ...row,
                                          key: e.target.value,
                                          isSecret: SECRET_HEADER_RE.test(e.target.value),
                                        }
                                      : row,
                                  ),
                                }))
                              }
                              placeholder="Header 名称，如 Authorization"
                              className="h-9 font-mono text-xs sm:w-52"
                            />
                            {h.hasExistingSecret && !h.editingSecret ? (
                              <div className="flex h-9 flex-1 items-center justify-between rounded-xl border border-slate-200 bg-white px-3 text-xs text-slate-500 dark:border-slate-700/80 dark:bg-slate-800/80 dark:text-slate-400">
                                <span className="truncate font-mono">
                                  已保存（{h.valueMasked || '****'}）
                                </span>
                                <button
                                  type="button"
                                  className="ml-2 shrink-0 text-amber-600 hover:underline dark:text-amber-400"
                                  onClick={() =>
                                    updateServer(server.localKey, (s) => ({
                                      ...s,
                                      headers: s.headers.map((row) =>
                                        row.rowId === h.rowId
                                          ? { ...row, editingSecret: true, value: '' }
                                          : row,
                                      ),
                                    }))
                                  }
                                >
                                  修改
                                </button>
                              </div>
                            ) : (
                              <Input
                                type={h.isSecret ? 'password' : 'text'}
                                autoComplete={h.isSecret ? 'new-password' : 'off'}
                                value={h.value}
                                onChange={(e) =>
                                  updateServer(server.localKey, (s) => ({
                                    ...s,
                                    headers: s.headers.map((row) =>
                                      row.rowId === h.rowId
                                        ? { ...row, value: e.target.value }
                                        : row,
                                    ),
                                  }))
                                }
                                placeholder={h.isSecret ? '输入密钥值（保存后自动脱敏）' : 'Header 值'}
                                className="h-9 flex-1 font-mono text-xs"
                              />
                            )}
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              className="h-9 px-2 text-slate-400 hover:text-rose-600 dark:text-slate-500 dark:hover:text-rose-400"
                              onClick={() =>
                                updateServer(server.localKey, (s) => ({
                                  ...s,
                                  headers: s.headers.filter((row) => row.rowId !== h.rowId),
                                }))
                              }
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Connection Test Status */}
                  {testRes && (
                    <div
                      className={`flex items-start gap-2 rounded-xl border px-3 py-2 text-xs ${
                        testRes.ok
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300'
                          : 'border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-500/35 dark:bg-rose-500/15 dark:text-rose-300'
                      }`}
                    >
                      {testRes.ok ? (
                        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                      ) : (
                        <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
                      )}
                      <span>
                        {testRes.ok
                          ? `连接成功（协议：${testRes.resolvedTransport}，耗时 ${testRes.latencyMs}ms），共发现 ${testRes.tools.length} 个工具。新增或变更的工具默认关闭，勾选后请保存。`
                          : `连接失败（耗时 ${testRes.latencyMs}ms）：${testRes.error || '未知错误'}`}
                      </span>
                    </div>
                  )}

                  {!testRes && server.lastError && (
                    <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-200">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                      <span>上次同步异常：{server.lastError}</span>
                    </div>
                  )}

                  {/* Discovered Tools Selection */}
                  <div className="space-y-2 rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-700/80 dark:bg-slate-800/80">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                          开放给儿童伙伴的工具列表
                        </span>
                        {server.lastSyncedAt && (
                          <span className="text-[11px] text-slate-400 dark:text-slate-500">
                            同步于 {new Date(server.lastSyncedAt).toLocaleString('zh-CN')}
                          </span>
                        )}
                      </div>
                      {server.cachedTools.length > 0 && (
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            className="text-xs text-amber-600 hover:underline dark:text-amber-400"
                            onClick={() => handleSetAllTools(server.localKey, true)}
                          >
                            全选
                          </button>
                          <span className="text-slate-300 dark:text-slate-600">|</span>
                          <button
                            type="button"
                            className="text-xs text-slate-500 hover:underline dark:text-slate-400"
                            onClick={() => handleSetAllTools(server.localKey, false)}
                          >
                            全不选
                          </button>
                        </div>
                      )}
                    </div>

                    {server.cachedTools.length === 0 ? (
                      <p className="text-xs text-slate-400 dark:text-slate-500">
                        尚未拉取工具清单。请先保存配置并点击「测试连接 & 拉取工具」，拉取后即可按需勾选开放给孩子的工具。
                      </p>
                    ) : (
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {server.cachedTools.map((tool) => {
                          const checked = !disabledSet.has(tool.name);
                          return (
                            <label
                              key={tool.name}
                              className={`flex cursor-pointer items-start gap-2.5 rounded-xl border p-2.5 transition-colors ${
                                checked
                                  ? 'border-amber-200 bg-amber-50/40 dark:border-amber-500/30 dark:bg-amber-500/15'
                                  : 'border-slate-200 bg-slate-50/50 opacity-70 dark:border-slate-700/80 dark:bg-slate-800/70'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => handleToggleTool(server.localKey, tool.name)}
                                className="mt-0.5 h-4 w-4 shrink-0 rounded border-slate-300 accent-amber-500 dark:border-slate-600"
                              />
                              <div className="min-w-0 flex-1">
                                <div className="truncate font-mono text-xs font-semibold text-slate-800 dark:text-slate-100">
                                  {tool.name}
                                </div>
                                {tool.description && (
                                  <p className="mt-0.5 line-clamp-2 text-[11px] text-slate-500 dark:text-slate-400">
                                    {tool.description}
                                  </p>
                                )}
                              </div>
                            </label>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {/* Paste mcpServers JSON Import Dialog */}
      <Dialog open={jsonDialogOpen} onOpenChange={setJsonDialogOpen}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <FileJson className="h-5 w-5 text-amber-500" />
              粘贴标准 mcpServers JSON 快速导入
            </DialogTitle>
            <DialogDescription>
              直接粘贴 MCP 平台（如 Tavily、博查、Smithery、ModelScope 等）提供的远程 HTTP / SSE
              配置 JSON，系统将自动提取 URL 与 Headers 并填入列表。
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3">
            <textarea
              rows={8}
              value={jsonText}
              onChange={(e) => {
                setJsonText(e.target.value);
                setJsonError(null);
              }}
              placeholder={`{\n  "mcpServers": {\n    "tavily": {\n      "url": "https://mcp.tavily.com/mcp/?tavilyApiKey=YOUR_KEY"\n    }\n  }\n}`}
              className="w-full rounded-xl border border-slate-200 bg-slate-50/60 p-3 font-mono text-xs text-slate-700 focus:border-amber-400 focus:bg-white focus:outline-none dark:border-slate-700/80 dark:bg-slate-800/90 dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:border-amber-400/70 dark:focus:bg-slate-900"
            />

            {jsonError && (
              <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-500/35 dark:bg-rose-500/15 dark:text-rose-300">
                <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{jsonError}</span>
              </div>
            )}

            {jsonWarnings.length > 0 && (
              <div className="space-y-1 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-200">
                {jsonWarnings.map((w, idx) => (
                  <p key={idx}>{w}</p>
                ))}
              </div>
            )}

            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setJsonDialogOpen(false)}>
                取消
              </Button>
              <Button
                type="button"
                variant="warm"
                disabled={!jsonText.trim()}
                onClick={handleApplyJsonImport}
              >
                解析并加入列表
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

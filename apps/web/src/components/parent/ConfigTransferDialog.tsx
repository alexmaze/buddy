import { useMemo, useState } from 'react';
import {
  BuddyConfigBundleSchema,
  type BuddyConfigBundle,
  type ConfigImportResultDTO,
} from '@buddy/shared';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Download,
  FileJson,
  RefreshCw,
  Upload,
  XCircle,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { api } from '@/lib/api';

interface ConfigTransferDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  pinToken: string;
  onImported: () => Promise<void>;
}

export function ConfigTransferDialog({
  open,
  onOpenChange,
  pinToken,
  onImported,
}: ConfigTransferDialogProps) {
  const [includeSecrets, setIncludeSecrets] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportNotice, setExportNotice] = useState<string | null>(null);

  const [rawJson, setRawJson] = useState('');
  const [importModelSettings, setImportModelSettings] = useState(true);
  const [importMcpSettings, setImportMcpSettings] = useState(true);
  const [importCharacters, setImportCharacters] = useState(true);
  const [importChildren, setImportChildren] = useState(true);
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState<ConfigImportResultDTO | null>(null);
  const [importError, setImportError] = useState<string | null>(null);

  const parsedPreview = useMemo<{
    bundle: BuddyConfigBundle | null;
    error: string | null;
  }>(() => {
    const trimmed = rawJson.trim();
    if (!trimmed) return { bundle: null, error: null };
    try {
      const json = JSON.parse(trimmed);
      const res = BuddyConfigBundleSchema.safeParse(json);
      if (!res.success) {
        return {
          bundle: null,
          error: 'JSON 格式不符合 Buddy 配置规范（请确认 schemaVersion 为 1 且字段完整）。',
        };
      }
      return { bundle: res.data, error: null };
    } catch {
      return { bundle: null, error: '无法解析 JSON，请检查文件内容是否完整。' };
    }
  }, [rawJson]);

  const handleExportDownload = async () => {
    setExporting(true);
    setExportNotice(null);
    try {
      const bundle = await api.exportFullConfig(pinToken, includeSecrets);
      const jsonStr = JSON.stringify(bundle, null, 2);
      const blob = new Blob([jsonStr], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const dateStr = new Date().toISOString().slice(0, 10);
      a.href = url;
      a.download = `buddy-config-${dateStr}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setExportNotice('已导出配置 JSON 文件。');
    } catch (err) {
      setExportNotice(`导出失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setExporting(false);
    }
  };

  const handleExportCopy = async () => {
    setExporting(true);
    setExportNotice(null);
    try {
      const bundle = await api.exportFullConfig(pinToken, includeSecrets);
      await navigator.clipboard.writeText(JSON.stringify(bundle, null, 2));
      setExportNotice('已复制配置 JSON 到剪贴板。');
    } catch (err) {
      setExportNotice(`复制失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setExporting(false);
    }
  };

  const handleFileChange = (file: File | undefined) => {
    if (!file) return;
    setImportResult(null);
    setImportError(null);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setRawJson(reader.result);
      }
    };
    reader.readAsText(file, 'utf-8');
  };

  const handleConfirmImport = async () => {
    if (!parsedPreview.bundle) return;
    setImporting(true);
    setImportError(null);
    setImportResult(null);
    try {
      const result = await api.importFullConfig(pinToken, parsedPreview.bundle, {
        importModelSettings: importModelSettings && Boolean(parsedPreview.bundle.modelSettings),
        importMcpSettings: importMcpSettings && Boolean(parsedPreview.bundle.mcpSettings),
        importCharacters: importCharacters && Boolean(parsedPreview.bundle.characters?.length),
        importChildren: importChildren && Boolean(parsedPreview.bundle.children?.length),
      });
      setImportResult(result);
      await onImported();
    } catch (err) {
      setImportError(`导入失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setImporting(false);
    }
  };

  const bundle = parsedPreview.bundle;
  const canImport =
    Boolean(bundle) &&
    ((importModelSettings && Boolean(bundle?.modelSettings)) ||
      (importMcpSettings && Boolean(bundle?.mcpSettings)) ||
      (importCharacters && Boolean(bundle?.characters?.length)) ||
      (importChildren && Boolean(bundle?.children?.length)));

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      setExportNotice(null);
      setImportResult(null);
      setImportError(null);
    }
    onOpenChange(nextOpen);
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-w-2xl max-h-[85%] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FileJson className="h-5 w-5 text-amber-500" />
            配置导出与导入
          </DialogTitle>
          <DialogDescription>
            支持备份与迁移「模型与语音配置、角色工坊人设（含单角色模型覆写）、孩子档案与防沉迷作息」。导入采用安全合并策略，绝不删除历史记忆与聊天记录。
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-5">
          {/* Export Section */}
          <div className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-700/80 dark:bg-slate-800/70">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100">一、导出当前配置</h4>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  打包为带版本号（schemaVersion: 1）的标准 JSON 文件，方便跨设备迁移与备份。
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={exporting}
                  onClick={() => void handleExportCopy()}
                >
                  <Copy className="h-3.5 w-3.5" />
                  复制 JSON
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="warm"
                  disabled={exporting}
                  onClick={() => void handleExportDownload()}
                >
                  {exporting ? (
                    <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Download className="h-3.5 w-3.5" />
                  )}
                  下载配置文件
                </Button>
              </div>
            </div>

            <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-200">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>
                <label className="flex items-start gap-2">
                  <input type="checkbox" checked={includeSecrets} disabled={exporting}
                    onChange={(e) => setIncludeSecrets(e.target.checked)} />
                  包含模型、语音和 MCP 配置（含明文密钥和请求头）。仅在私密迁移时勾选。默认只导出档案、角色和时区，仍需妥善保管。
                </label>
              </span>
            </div>

            {exportNotice && (
              <p className="text-xs font-medium text-emerald-700 dark:text-emerald-300">{exportNotice}</p>
            )}
          </div>

          {/* Import Section */}
          <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-700/80 dark:bg-slate-800/80">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100">二、导入配置文件</h4>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  选择导出的 .json 文件，或直接将配置 JSON 粘贴到下方文本框。
                </p>
              </div>
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700/80 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700">
                <Upload className="h-3.5 w-3.5" />
                选择 .json 文件
                <input
                  type="file"
                  accept="application/json,.json"
                  className="hidden"
                  onChange={(e) => {
                    handleFileChange(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
              </label>
            </div>

            <textarea
              rows={6}
              value={rawJson}
              onChange={(e) => {
                setRawJson(e.target.value);
                setImportResult(null);
                setImportError(null);
              }}
              placeholder='粘贴 Buddy 配置 JSON（{"schemaVersion": 1, ...}）'
              className="w-full rounded-xl border border-slate-200 bg-slate-50/50 p-3 font-mono text-xs text-slate-700 focus:border-amber-400 focus:bg-white focus:outline-none dark:border-slate-700/80 dark:bg-slate-900/60 dark:text-slate-200 dark:placeholder:text-slate-500 dark:focus:bg-slate-800/90"
            />

            {parsedPreview.error && (
              <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-500/35 dark:bg-rose-500/15 dark:text-rose-300">
                <XCircle className="h-4 w-4 shrink-0" />
                <span>{parsedPreview.error}</span>
              </div>
            )}

            {bundle && (
              <div className="space-y-3 rounded-xl border border-emerald-200 bg-emerald-50/60 p-3 text-xs dark:border-emerald-500/30 dark:bg-emerald-500/15">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold text-emerald-900 dark:text-emerald-200">配置校验通过，请勾选要导入的模块：</span>
                  <Badge variant="outline" className="bg-white text-[11px] text-slate-600 dark:bg-slate-800/90 dark:text-slate-300">
                    导出时间：{new Date(bundle.exportedAt).toLocaleString('zh-CN')}
                  </Badge>
                </div>

                <div className="space-y-2 text-slate-700 dark:text-slate-200">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      disabled={!bundle.modelSettings}
                      checked={importModelSettings && Boolean(bundle.modelSettings)}
                      onChange={(e) => setImportModelSettings(e.target.checked)}
                      className="rounded border-slate-300 dark:border-slate-600"
                    />
                    <span>
                      <strong>模型与语音配置</strong>
                      {bundle.modelSettings
                        ? `（${bundle.modelSettings.providers.length} 个供应商、5 个场景槽位、语音 ASR/TTS，整体替换并热生效）`
                        : '（文件中未包含）'}
                    </span>
                  </label>

                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      disabled={!bundle.mcpSettings}
                      checked={importMcpSettings && Boolean(bundle.mcpSettings)}
                      onChange={(e) => setImportMcpSettings(e.target.checked)}
                      className="rounded border-slate-300 dark:border-slate-600"
                    />
                    <span>
                      <strong>远程 MCP 工具配置</strong>
                      {bundle.mcpSettings
                        ? `（${bundle.mcpSettings.servers.length} 个远程 MCP 服务，含工具勾选状态）`
                        : '（文件中未包含）'}
                    </span>
                  </label>

                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      disabled={!bundle.characters?.length}
                      checked={importCharacters && Boolean(bundle.characters?.length)}
                      onChange={(e) => setImportCharacters(e.target.checked)}
                      className="rounded border-slate-300 dark:border-slate-600"
                    />
                    <span>
                      <strong>角色工坊人设与单角色模型覆写</strong>
                      {bundle.characters?.length
                        ? `（${bundle.characters.length} 位角色，按 slug 安全更新或新增，保留现有记忆）`
                        : '（文件中未包含）'}
                    </span>
                  </label>

                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      disabled={!bundle.children?.length}
                      checked={importChildren && Boolean(bundle.children?.length)}
                      onChange={(e) => setImportChildren(e.target.checked)}
                      className="rounded border-slate-300 dark:border-slate-600"
                    />
                    <span>
                      <strong>孩子档案与防沉迷作息</strong>
                      {bundle.children?.length
                        ? `（${bundle.children.length} 个档案，按 ID 安全更新或新增）`
                        : '（文件中未包含）'}
                    </span>
                  </label>
                </div>
              </div>
            )}

            {importError && (
              <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-500/35 dark:bg-rose-500/15 dark:text-rose-300">
                <XCircle className="h-4 w-4 shrink-0" />
                <span>{importError}</span>
              </div>
            )}

            {importResult && (
              <div className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  导入完成并已热生效：
                  {importResult.importedModelSettings ? '模型与语音配置已更新；' : ''}
                  {importResult.importedMcpSettings ? '远程 MCP 工具配置已更新；' : ''}
                  角色更新 {importResult.charactersUpdated} / 新增 {importResult.charactersCreated}；
                  孩子档案更新 {importResult.childrenUpdated} / 新增 {importResult.childrenCreated}。
                </span>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                关闭
              </Button>
              <Button
                type="button"
                variant="warm"
                disabled={!canImport || importing}
                onClick={() => void handleConfirmImport()}
              >
                {importing ? (
                  <RefreshCw className="h-4 w-4 animate-spin" />
                ) : (
                  <Upload className="h-4 w-4" />
                )}
                {importing ? '导入中...' : '确认导入并生效'}
              </Button>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

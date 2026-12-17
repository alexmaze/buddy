import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import * as SwitchPrimitive from '@radix-ui/react-switch';
import {
  FAMILY_TIMEZONE_PRESETS,
  type AuditMessageDTO,
  type EmotionLabel,
  type McpSettingsPublicDTO,
  type ModelSettingsPublicDTO,
  type ParentCharacterDTO,
  type ParentDashboardDTO,
  type SafetyAlertDTO,
  type SubtitleMode,
} from '@buddy/shared';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowUpDown,
  Bot,
  Bug,
  CheckCircle2,
  Clock,
  Cpu,
  Eye,
  HeartPulse,
  KeyRound,
  MessageCircleHeart,
  Palette,
  Plug,
  Settings,
  ShieldAlert,
} from 'lucide-react';
import { CharacterWorkshopTab } from '@/components/parent/CharacterWorkshopTab';
import { ConfigTransferDialog } from '@/components/parent/ConfigTransferDialog';
import { ManagerChatTab } from '@/components/parent/ManagerChatTab';
import { McpConfigTab } from '@/components/parent/McpConfigTab';
import { ModelConfigTab } from '@/components/parent/ModelConfigTab';
import { WhispersTab } from '@/components/parent/WhispersTab';
import {
  PwaInstallHeaderButton,
  PwaInstallSettingsCard,
} from '@/components/PwaInstallPrompt';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { api } from '@/lib/api';

interface ParentConsolePageProps {
  pinToken: string;
  onExit: () => void;
  onPinExpired?: () => void;
  debugPanelEnabled?: boolean;
  onDebugPanelEnabledChange?: (enabled: boolean) => void;
}

const VALID_PARENT_TABS = [
  'overview',
  'manager',
  'whispers',
  'workshop',
  'alerts',
  'models',
  'mcp',
  'settings',
] as const;

type ParentTab = (typeof VALID_PARENT_TABS)[number];

function isValidParentTab(value: string | undefined): value is ParentTab {
  return Boolean(value && (VALID_PARENT_TABS as readonly string[]).includes(value));
}

const EMOTION_LABELS: Record<EmotionLabel, string> = {
  happy: '开心',
  calm: '平静',
  excited: '兴奋好奇',
  sad: '低落委屈',
  anxious: '焦虑紧张',
  angry: '生气受挫',
};

export function ParentConsolePage({
  pinToken,
  onExit,
  onPinExpired,
  debugPanelEnabled: externalDebugEnabled = false,
  onDebugPanelEnabledChange,
}: ParentConsolePageProps) {
  const { tab } = useParams<{ tab?: string }>();
  const navigate = useNavigate();
  const activeTab: ParentTab = isValidParentTab(tab) ? tab : 'overview';

  useEffect(() => {
    if (!isValidParentTab(tab)) {
      navigate('/parent/overview', { replace: true });
    }
  }, [tab, navigate]);
  const [dashboard, setDashboard] = useState<ParentDashboardDTO | null>(null);
  const [alerts, setAlerts] = useState<SafetyAlertDTO[]>([]);
  const [characters, setCharacters] = useState<ParentCharacterDTO[]>([]);
  const [modelSettings, setModelSettings] = useState<ModelSettingsPublicDTO | null>(null);
  const [mcpSettings, setMcpSettings] = useState<McpSettingsPublicDTO | null>(null);
  const [whispersRefreshTick, setWhispersRefreshTick] = useState(0);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);

  // Settings form state
  const [childName, setChildName] = useState('');
  const [subtitleMode, setSubtitleMode] = useState<SubtitleMode>('pinyin');
  const [dailyLimitMin, setDailyLimitMin] = useState(45);
  const [singleReminderMin, setSingleReminderMin] = useState(20);
  const [bedtimeStart, setBedtimeStart] = useState('21:00');
  const [bedtimeEnd, setBedtimeEnd] = useState('07:00');
  const [familyTimezone, setFamilyTimezone] = useState('Asia/Shanghai');

  // Security credentials form state
  const [currentPin, setCurrentPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmNewPin, setConfirmNewPin] = useState('');
  const [newFamilyPassword, setNewFamilyPassword] = useState('');
  const [confirmFamilyPassword, setConfirmFamilyPassword] = useState('');
  const [savingCredentials, setSavingCredentials] = useState(false);
  const [credentialsMessage, setCredentialsMessage] = useState<string | null>(null);
  const [credentialsError, setCredentialsError] = useState<string | null>(null);

  // 2-step Audit Mode state
  const [auditConfirmSessionId, setAuditConfirmSessionId] = useState<string | null>(null);
  const [auditMessages, setAuditMessages] = useState<AuditMessageDTO[] | null>(null);
  const [configTransferOpen, setConfigTransferOpen] = useState(false);
  const [debugEnabled, setDebugEnabled] = useState(externalDebugEnabled);
  const [savingDebugToggle, setSavingDebugToggle] = useState(false);

  useEffect(() => {
    setDebugEnabled(externalDebugEnabled);
  }, [externalDebugEnabled]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [dash, alertRes, charRes, modelRes, mcpRes] = await Promise.all([
        api.getParentDashboard(pinToken),
        api.getParentAlerts(pinToken),
        api.getParentCharacters(pinToken),
        api.getModelSettings(pinToken),
        api.getMcpSettings(pinToken),
      ]);
      setDashboard(dash);
      setAlerts(alertRes.alerts);
      setCharacters(charRes.characters);
      setModelSettings(modelRes);
      setMcpSettings(mcpRes);
      setChildName(dash.child.name);
      setSubtitleMode(dash.child.subtitleMode);
      setDailyLimitMin(dash.child.dailyLimitMin);
      setSingleReminderMin(dash.child.singleSessionReminderMin);
      setBedtimeStart(dash.child.bedtimeStart);
      setBedtimeEnd(dash.child.bedtimeEnd);
      setFamilyTimezone(dash.familyTimezone || 'Asia/Shanghai');
      setDebugEnabled(Boolean(dash.debugPanelEnabled));
      onDebugPanelEnabledChange?.(Boolean(dash.debugPanelEnabled));
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('401') || msg.includes('403') || msg.includes('PIN') || msg.includes('Unauthorized')) {
        onPinExpired?.();
      }
    } finally {
      setLoading(false);
    }
  }, [pinToken, onPinExpired]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!dashboard) return;
    setSaving(true);
    setSaveMessage(null);
    try {
      await api.updateChildSettings(pinToken, dashboard.child.id, {
        name: childName,
        subtitleMode,
        dailyLimitMin,
        singleSessionReminderMin: singleReminderMin,
        bedtimeStart,
        bedtimeEnd,
        familyTimezone,
      });
      setSaveMessage('已保存孩子档案与防沉迷设置');
      await loadAll();
    } finally {
      setSaving(false);
    }
  };

  const handleSaveCredentials = async (e: React.FormEvent) => {
    e.preventDefault();
    setCredentialsMessage(null);
    setCredentialsError(null);

    if (!currentPin.trim()) {
      setCredentialsError('请先输入当前家长 PIN 码以确认身份');
      return;
    }
    const trimmedPin = newPin.trim();
    const trimmedPwd = newFamilyPassword.trim();
    if (!trimmedPin && !trimmedPwd) {
      setCredentialsError('请填写新的家长 PIN 码或新的家庭访问密码');
      return;
    }
    if (trimmedPin && !/^\d{4}$/.test(trimmedPin)) {
      setCredentialsError('新 PIN 码需为固定 4 位数字');
      return;
    }
    if (trimmedPin && trimmedPin !== confirmNewPin.trim()) {
      setCredentialsError('两次输入的新 PIN 码不一致');
      return;
    }
    if (trimmedPwd && trimmedPwd.length < 6) {
      setCredentialsError('新家庭访问密码长度至少为 6 位');
      return;
    }
    if (trimmedPwd && trimmedPwd !== confirmFamilyPassword.trim()) {
      setCredentialsError('两次输入的新家庭访问密码不一致');
      return;
    }

    setSavingCredentials(true);
    try {
      const res = await api.updateSecurityCredentials(pinToken, {
        currentPin: currentPin.trim(),
        newPin: trimmedPin || undefined,
        newFamilyPassword: trimmedPwd || undefined,
      });
      const updatedParts: string[] = [];
      if (res.updatedPin) updatedParts.push('家长 PIN 码');
      if (res.updatedFamilyPassword) updatedParts.push('家庭访问密码');
      setCredentialsMessage(`已更新：${updatedParts.join('、')}`);
      setCurrentPin('');
      setNewPin('');
      setConfirmNewPin('');
      setNewFamilyPassword('');
      setConfirmFamilyPassword('');
    } catch (err) {
      setCredentialsError(err instanceof Error ? err.message : '修改失败，请检查当前 PIN 码');
    } finally {
      setSavingCredentials(false);
    }
  };

  const handleExtend = async () => {
    if (!dashboard) return;
    await api.extendChildTime(pinToken, dashboard.child.id, 15);
    setSaveMessage('已为孩子临时续时 15 分钟');
    await loadAll();
  };

  const handleResolveAlert = async (alertId: string) => {
    await api.resolveAlert(pinToken, alertId);
    await loadAll();
  };

  const handleToggleDebugPanel = async (next: boolean) => {
    setSavingDebugToggle(true);
    try {
      const res = await api.updateDebugPanelEnabled(pinToken, next);
      setDebugEnabled(res.enabled);
      onDebugPanelEnabledChange?.(res.enabled);
    } finally {
      setSavingDebugToggle(false);
    }
  };

  const handleConfirmAudit = async () => {
    if (!auditConfirmSessionId) return;
    const { messages } = await api.getAuditSessionMessages(pinToken, auditConfirmSessionId);
    setAuditMessages(messages);
    setAuditConfirmSessionId(null);
  };

  if (loading || !dashboard) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 text-slate-500">
        正在加载家长控制台...
      </div>
    );
  }

  const usedMin = Math.round(dashboard.child.todayUsedSeconds / 60);
  const isFullHeightTab = activeTab === 'manager';

  return (
    <div
      className={
        isFullHeightTab
          ? 'flex h-dvh w-full max-w-full flex-col overflow-hidden bg-slate-50 px-3 py-4 sm:px-8 sm:py-5'
          : 'min-h-dvh w-full max-w-full overflow-x-hidden bg-slate-50 px-3 py-5 sm:px-8 sm:py-6'
      }
    >
      <div
        className={
          isFullHeightTab
            ? 'mx-auto flex min-h-0 w-full max-w-5xl flex-1 flex-col gap-3 sm:gap-4'
            : 'mx-auto max-w-5xl space-y-5 sm:space-y-6'
        }
      >
        {/* Header */}
        <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 sm:gap-4">
          <div className="flex min-w-0 items-center gap-3">
            <Button variant="outline" size="sm" className="shrink-0" onClick={onExit}>
              <ArrowLeft className="h-4 w-4" />
              <span className="hidden sm:inline">返回孩子界面</span>
              <span className="sm:hidden">返回</span>
            </Button>
            <div className="min-w-0">
              <h1 className="truncate text-lg font-bold text-slate-900 sm:text-xl">家长控制台</h1>
              <p className="truncate text-xs text-slate-500">
                当前档案：{dashboard.child.name} · LLM: {dashboard.aiMode.llmMode} / 语音:{' '}
                {dashboard.aiMode.ttsMode}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <PwaInstallHeaderButton />
            <Button
              variant="outline"
              size="sm"
              onClick={() => setConfigTransferOpen(true)}
            >
              <ArrowUpDown className="h-3.5 w-3.5" />
              导出 / 导入配置
            </Button>
            <Badge variant="secondary" className="px-3 py-1">
              <Clock className="mr-1 h-3.5 w-3.5" />
              今日已用 {usedMin} / {dashboard.child.dailyLimitMin} 分钟
            </Badge>
            {dashboard.unresolvedAlertCount > 0 && (
              <Badge variant="danger" className="px-3 py-1">
                <AlertTriangle className="mr-1 h-3.5 w-3.5" />
                {dashboard.unresolvedAlertCount} 条待关注告警
              </Badge>
            )}
          </div>
        </header>

        <Tabs
          value={activeTab}
          onValueChange={(next) => {
            if (isValidParentTab(next) && next !== activeTab) {
              navigate(`/parent/${next}`);
            }
          }}
          className={isFullHeightTab ? 'flex min-h-0 flex-1 flex-col gap-3' : 'space-y-4'}
        >
          <TabsList className="flex h-auto w-full shrink-0 flex-wrap justify-start gap-1">
            <TabsTrigger value="overview">
              <HeartPulse className="mr-1.5 h-4 w-4" />
              概览与情绪
            </TabsTrigger>
            <TabsTrigger value="manager">
              <Bot className="mr-1.5 h-4 w-4" />
              管理者 AI
            </TabsTrigger>
            <TabsTrigger value="whispers">
              <MessageCircleHeart className="mr-1.5 h-4 w-4" />
              悄悄话
            </TabsTrigger>
            <TabsTrigger value="workshop">
              <Palette className="mr-1.5 h-4 w-4" />
              角色工坊
            </TabsTrigger>
            <TabsTrigger value="alerts">
              <ShieldAlert className="mr-1.5 h-4 w-4" />
              安全告警 ({dashboard.unresolvedAlertCount})
            </TabsTrigger>
            <TabsTrigger value="models">
              <Cpu className="mr-1.5 h-4 w-4" />
              模型配置
            </TabsTrigger>
            <TabsTrigger value="mcp">
              <Plug className="mr-1.5 h-4 w-4" />
              MCP 工具
            </TabsTrigger>
            <TabsTrigger value="settings">
              <Settings className="mr-1.5 h-4 w-4" />
              防沉迷与质检
            </TabsTrigger>
          </TabsList>

          {/* Tab: Character Manager AI */}
          <TabsContent value="manager" className="mt-0 flex min-h-0 flex-1 flex-col">
            <ManagerChatTab
              pinToken={pinToken}
              childId={dashboard.child.id}
              childName={dashboard.child.name}
              onWhispersChanged={() => setWhispersRefreshTick((t) => t + 1)}
            />
          </TabsContent>

          {/* Tab: Whispers Board */}
          <TabsContent value="whispers">
            <WhispersTab
              pinToken={pinToken}
              childId={dashboard.child.id}
              characters={characters}
              refreshTrigger={whispersRefreshTick}
            />
          </TabsContent>

          {/* Tab: Model & Voice Configuration */}
          <TabsContent value="models">
            {modelSettings && (
              <ModelConfigTab
                pinToken={pinToken}
                settings={modelSettings}
                onUpdated={(next) => {
                  setModelSettings(next);
                  setDashboard((prev) =>
                    prev
                      ? {
                          ...prev,
                          aiMode: {
                            llmMode: next.effectiveModes.slots.companion,
                            asrMode: next.effectiveModes.asrMode,
                            ttsMode: next.effectiveModes.ttsMode,
                          },
                        }
                      : prev,
                  );
                }}
              />
            )}
          </TabsContent>

          {/* Tab: Remote MCP Tools */}
          <TabsContent value="mcp">
            {mcpSettings && (
              <McpConfigTab
                pinToken={pinToken}
                settings={mcpSettings}
                onUpdated={(next) => setMcpSettings(next)}
              />
            )}
          </TabsContent>

          {/* Tab: Character Workshop */}
          <TabsContent value="workshop">
            <CharacterWorkshopTab
              pinToken={pinToken}
              characters={characters}
              modelSettings={modelSettings}
              onRefresh={async () => {
                const res = await api.getParentCharacters(pinToken);
                setCharacters(res.characters);
              }}
              onDeleted={async () => {
                const [dash, alertRes, charRes] = await Promise.all([
                  api.getParentDashboard(pinToken),
                  api.getParentAlerts(pinToken),
                  api.getParentCharacters(pinToken),
                ]);
                setDashboard(dash);
                setAlerts(alertRes.alerts);
                setCharacters(charRes.characters);
                setWhispersRefreshTick((t) => t + 1);
              }}
              onMemoryReset={async () => {
                const [dash, alertRes, charRes] = await Promise.all([
                  api.getParentDashboard(pinToken),
                  api.getParentAlerts(pinToken),
                  api.getParentCharacters(pinToken),
                ]);
                setDashboard(dash);
                setAlerts(alertRes.alerts);
                setCharacters(charRes.characters);
                setWhispersRefreshTick((t) => t + 1);
              }}
            />
          </TabsContent>

          {/* Tab 1: Overview (strictly NO raw transcripts) */}
          <TabsContent value="overview" className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle>近 7 日互动与情绪晴雨表</CardTitle>
                <CardDescription>
                  默认以宏观摘要与情绪趋势呈现，保护孩子对“树洞”的信任感。
                </CardDescription>
              </CardHeader>
              <CardContent className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={dashboard.emotionBarometer}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                    <XAxis dataKey="date" tick={{ fontSize: 12 }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 12 }} />
                    <Tooltip
                      formatter={(value) => [`${value} 次互动`, '会话次数']}
                      labelFormatter={(label) => `日期：${label}`}
                    />
                    <Bar dataKey="sessionCount" fill="#F59E0B" radius={[8, 8, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>近期成长摘要</CardTitle>
                <CardDescription>由会话后异步复盘管线自动生成，不展示孩子逐字原话。</CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                {dashboard.recentSummaries.length === 0 ? (
                  <p className="py-6 text-center text-sm text-slate-400">
                    暂无已完成复盘的对话记录。
                  </p>
                ) : (
                  dashboard.recentSummaries.map((s) => (
                    <div
                      key={s.id}
                      className="flex flex-col justify-between gap-2 rounded-2xl border border-slate-100 bg-slate-50/70 p-4 sm:flex-row sm:items-center"
                    >
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <Badge variant="warm">{s.characterName}</Badge>
                          <Badge variant="outline">
                            {EMOTION_LABELS[s.emotionLabel] ?? s.emotionLabel}
                          </Badge>
                          <span className="text-xs text-slate-400">
                            {new Date(s.startedAt).toLocaleString('zh-CN')}
                          </span>
                        </div>
                        <p className="text-sm text-slate-700">{s.summaryText}</p>
                      </div>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          </TabsContent>

          {/* Tab 2: Safety Alerts (includes context excerpt) */}
          <TabsContent value="alerts" className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle>高敏心理与安全告警中心</CardTitle>
                <CardDescription>
                  仅当识别到校园霸凌、持续严重焦虑、自我否定或极端情绪信号时触发，并附带上下文原话片段。
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {alerts.length === 0 ? (
                  <div className="flex flex-col items-center gap-2 py-8 text-slate-400">
                    <CheckCircle2 className="h-8 w-8 text-emerald-500" />
                    <p className="text-sm">近期未触发高敏风险告警，一切安好。</p>
                  </div>
                ) : (
                  alerts.map((al) => (
                    <div
                      key={al.id}
                      className="space-y-3 rounded-2xl border border-rose-200 bg-rose-50/60 p-4"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <Badge variant={al.isResolved ? 'secondary' : 'danger'}>
                            {al.isResolved ? '已处理' : '高敏关注'}
                          </Badge>
                          <span className="text-sm font-bold text-slate-900">
                            与 {al.characterName} 的对话
                          </span>
                          <span className="text-xs text-slate-500">
                            {new Date(al.createdAt).toLocaleString('zh-CN')}
                          </span>
                        </div>
                        {!al.isResolved && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => handleResolveAlert(al.id)}
                          >
                            标记已关注
                          </Button>
                        )}
                      </div>
                      <p className="text-sm font-medium text-rose-900">{al.summary}</p>
                      {al.excerpts.length > 0 && (
                        <div className="space-y-1.5 rounded-xl bg-white/90 p-3 text-xs text-slate-600">
                          <p className="font-semibold text-slate-400">触发上下文原话片段：</p>
                          {al.excerpts.map((ex, i) => (
                            <p key={i}>
                              <span className="font-bold">
                                {ex.role === 'user' ? '孩子' : al.characterName}：
                              </span>
                              {ex.content}
                            </p>
                          ))}
                        </div>
                      )}
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          </TabsContent>

          {/* Tab 3: Profile, Guardrails & 2-step Audit Mode */}
          <TabsContent value="settings" className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle>孩子档案与防沉迷作息</CardTitle>
                <CardDescription>配置护眼提醒、每日上限与夜间休眠引导时间。</CardDescription>
              </CardHeader>
              <CardContent>
                <form onSubmit={handleSaveSettings} className="grid gap-4 sm:grid-cols-2">
                  <label className="space-y-1.5 text-sm font-medium">
                    <span>孩子昵称</span>
                    <Input value={childName} onChange={(e) => setChildName(e.target.value)} />
                  </label>

                  <label className="space-y-1.5 text-sm font-medium">
                    <span>默认字幕模式</span>
                    <select
                      value={subtitleMode}
                      onChange={(e) => setSubtitleMode(e.target.value as SubtitleMode)}
                      className="flex h-11 w-full rounded-2xl border border-slate-200 bg-white px-4 text-sm"
                    >
                      <option value="pinyin">带拼音（识字辅助）</option>
                      <option value="hanzi">纯汉字</option>
                      <option value="hidden">隐藏字幕</option>
                    </select>
                  </label>

                  <label className="space-y-1.5 text-sm font-medium">
                    <span>单次护眼提醒（分钟）</span>
                    <Input
                      type="number"
                      min={5}
                      max={120}
                      value={singleReminderMin}
                      onChange={(e) => setSingleReminderMin(Number(e.target.value))}
                    />
                  </label>

                  <label className="space-y-1.5 text-sm font-medium">
                    <span>每日总时长上限（分钟）</span>
                    <Input
                      type="number"
                      min={5}
                      max={240}
                      value={dailyLimitMin}
                      onChange={(e) => setDailyLimitMin(Number(e.target.value))}
                    />
                  </label>

                  <label className="space-y-1.5 text-sm font-medium">
                    <span>夜间休眠开始</span>
                    <Input
                      type="time"
                      value={bedtimeStart}
                      onChange={(e) => setBedtimeStart(e.target.value)}
                    />
                  </label>

                  <label className="space-y-1.5 text-sm font-medium">
                    <span>夜间休眠结束</span>
                    <Input
                      type="time"
                      value={bedtimeEnd}
                      onChange={(e) => setBedtimeEnd(e.target.value)}
                    />
                  </label>

                  <div className="space-y-1.5 text-sm font-medium sm:col-span-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span>家庭时区（影响伙伴时间感知、夜间休眠与每日时长统计）</span>
                      <button
                        type="button"
                        className="text-xs font-medium text-amber-600 hover:text-amber-700 hover:underline"
                        onClick={() => {
                          const detected = Intl.DateTimeFormat().resolvedOptions().timeZone;
                          if (detected) setFamilyTimezone(detected);
                        }}
                      >
                        使用当前设备时区
                      </button>
                    </div>
                    <select
                      value={familyTimezone}
                      onChange={(e) => setFamilyTimezone(e.target.value)}
                      className="flex h-11 w-full rounded-2xl border border-slate-200 bg-white px-4 text-sm"
                    >
                      {!FAMILY_TIMEZONE_PRESETS.some((tz) => tz.id === familyTimezone) && (
                        <option value={familyTimezone}>{familyTimezone}（当前设备/自定义）</option>
                      )}
                      {FAMILY_TIMEZONE_PRESETS.map((tz) => (
                        <option key={tz.id} value={tz.id}>
                          {tz.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="flex flex-wrap items-center gap-3 pt-2 sm:col-span-2">
                    <Button type="submit" variant="warm" disabled={saving}>
                      {saving ? '保存中...' : '保存设置'}
                    </Button>
                    <Button type="button" variant="outline" onClick={handleExtend}>
                      临时续时 +15 分钟
                    </Button>
                    {saveMessage && (
                      <span className="text-sm font-medium text-emerald-600">{saveMessage}</span>
                    )}
                  </div>
                </form>
              </CardContent>
            </Card>

            {/* Security Credentials Management */}
            <Card className="border-slate-200">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <KeyRound className="h-4 w-4 text-amber-600" />
                  家庭密码与家长 PIN 管理
                </CardTitle>
                <CardDescription>
                  建议首次部署后立即修改默认密码与 PIN 码，防止孩子自行进入家长后台或续时。可单独修改其中一项，留空项保持不变。
                </CardDescription>
              </CardHeader>
              <CardContent>
                <form onSubmit={handleSaveCredentials} className="grid gap-4 sm:grid-cols-2">
                  <label className="space-y-1.5 text-sm font-medium sm:col-span-2">
                    <span>当前家长 PIN 码（必填验证）</span>
                    <Input
                      type="password"
                      inputMode="numeric"
                      maxLength={8}
                      placeholder="输入当前 4 位 PIN 码"
                      value={currentPin}
                      onChange={(e) => setCurrentPin(e.target.value)}
                    />
                  </label>

                  <label className="space-y-1.5 text-sm font-medium">
                    <span>新家长 PIN 码（固定 4 位数字，可选）</span>
                    <Input
                      type="password"
                      inputMode="numeric"
                      maxLength={4}
                      placeholder="留空则不修改"
                      value={newPin}
                      onChange={(e) => setNewPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                    />
                  </label>

                  <label className="space-y-1.5 text-sm font-medium">
                    <span>确认新家长 PIN 码</span>
                    <Input
                      type="password"
                      inputMode="numeric"
                      maxLength={4}
                      placeholder="再次输入 4 位新 PIN 码"
                      value={confirmNewPin}
                      onChange={(e) => setConfirmNewPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                    />
                  </label>

                  <label className="space-y-1.5 text-sm font-medium">
                    <span>新家庭访问密码（至少 6 位，可选）</span>
                    <Input
                      type="password"
                      maxLength={64}
                      placeholder="留空则不修改"
                      value={newFamilyPassword}
                      onChange={(e) => setNewFamilyPassword(e.target.value)}
                    />
                  </label>

                  <label className="space-y-1.5 text-sm font-medium">
                    <span>确认新家庭访问密码</span>
                    <Input
                      type="password"
                      maxLength={64}
                      placeholder="再次输入新家庭密码"
                      value={confirmFamilyPassword}
                      onChange={(e) => setConfirmFamilyPassword(e.target.value)}
                    />
                  </label>

                  <div className="flex flex-wrap items-center gap-3 pt-1 sm:col-span-2">
                    <Button type="submit" variant="warm" disabled={savingCredentials}>
                      {savingCredentials ? '更新中...' : '更新安全凭据'}
                    </Button>
                    {credentialsMessage && (
                      <span className="text-sm font-medium text-emerald-600">
                        {credentialsMessage}
                      </span>
                    )}
                    {credentialsError && (
                      <span className="text-sm font-medium text-rose-600">{credentialsError}</span>
                    )}
                  </div>
                </form>
              </CardContent>
            </Card>

            {/* PWA Installation Card */}
            <PwaInstallSettingsCard />

            {/* Developer Debug Panel Toggle */}
            <Card className="border-slate-200">
              <CardHeader>
                <div className="flex items-center justify-between gap-4">
                  <div className="space-y-1">
                    <CardTitle className="flex items-center gap-2 text-base">
                      <Bug className="h-4 w-4 text-sky-600" />
                      开发调试面板（Debug 入口）
                    </CardTitle>
                    <CardDescription>
                      开启后将在页面右下角显示 Debug 悬浮入口（支持快捷键 Ctrl/Cmd + Shift + D），实时查看大模型 Prompt、工具调用与语音耗时；日常给孩子使用时建议保持关闭。
                    </CardDescription>
                  </div>
                  <div className="flex shrink-0 items-center gap-2.5">
                    <span className="text-xs font-semibold text-slate-500">
                      {debugEnabled ? '已开启' : '已关闭'}
                    </span>
                    <SwitchPrimitive.Root
                      checked={debugEnabled}
                      disabled={savingDebugToggle}
                      onCheckedChange={(checked) => void handleToggleDebugPanel(checked)}
                      aria-label="切换开发调试面板"
                      className="relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent bg-slate-200 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:bg-sky-500"
                    >
                      <SwitchPrimitive.Thumb className="pointer-events-none block h-5 w-5 rounded-full bg-white shadow-sm ring-0 transition-transform data-[state=checked]:translate-x-5 data-[state=unchecked]:translate-x-0" />
                    </SwitchPrimitive.Root>
                  </div>
                </div>
              </CardHeader>
            </Card>

            {/* 2-step confirmed Audit Mode */}
            <Card className="border-slate-200">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <Eye className="h-4 w-4 text-slate-500" />
                  AI 质检 / 原始记录查看（二次确认出口）
                </CardTitle>
                <CardDescription>
                  仅用于家庭自用初期排查 AI 科普幻觉或人设跑偏。建议平时尽量尊重孩子的树洞空间。
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-2">
                {dashboard.recentSummaries.slice(0, 6).map((s) => (
                  <div
                    key={s.id}
                    className="flex items-center justify-between rounded-2xl bg-slate-50 px-4 py-2.5 text-sm"
                  >
                    <span>
                      <strong>{s.characterName}</strong> ·{' '}
                      {new Date(s.startedAt).toLocaleString('zh-CN')}
                    </span>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setAuditConfirmSessionId(s.id)}
                    >
                      质检原话
                    </Button>
                  </div>
                ))}
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </div>

      {/* Step 2 Confirmation Dialog */}
      <Dialog
        open={auditConfirmSessionId !== null}
        onOpenChange={(open) => {
          if (!open) setAuditConfirmSessionId(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>确认进入原始记录质检？</DialogTitle>
            <DialogDescription>
              为了保护孩子对“情绪树洞”的信任感，系统默认隐藏逐字稿。请确认本次查看仅用于排查 AI 回复质量或安全兜底。
            </DialogDescription>
          </DialogHeader>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setAuditConfirmSessionId(null)}>
              取消
            </Button>
            <Button variant="default" onClick={handleConfirmAudit}>
              确认查看
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Audit Messages Modal */}
      <Dialog
        open={auditMessages !== null}
        onOpenChange={(open) => {
          if (!open) setAuditMessages(null);
        }}
      >
        <DialogContent className="max-h-[75%] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>会话原始记录（质检视图）</DialogTitle>
          </DialogHeader>
          <div className="space-y-2.5 text-sm">
            {auditMessages?.map((m) => (
              <div
                key={m.id}
                className={
                  m.role === 'user'
                    ? 'rounded-2xl bg-amber-50 p-3 text-slate-800'
                    : 'rounded-2xl bg-slate-100 p-3 text-slate-700'
                }
              >
                <p className="mb-0.5 text-xs font-bold text-slate-400">
                  {m.role === 'user' ? '孩子' : '角色回复'}
                </p>
                <p>{m.content}</p>
              </div>
            ))}
          </div>
        </DialogContent>
      </Dialog>
      {/* Full Config Export / Import Dialog */}
      <ConfigTransferDialog
        open={configTransferOpen}
        onOpenChange={setConfigTransferOpen}
        pinToken={pinToken}
        onImported={loadAll}
      />
    </div>
  );
}

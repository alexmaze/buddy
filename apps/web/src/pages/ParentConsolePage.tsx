import { lazy, useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  CHILD_AVATAR_PRESETS,
  CHILD_THEME_PRESETS,
  type AuditMessageDTO,
  type EmotionLabel,
  type McpSettingsPublicDTO,
  type ModelSettingsPublicDTO,
  type ParentCharacterDTO,
  type ParentDashboardDTO,
  type SafetyAlertDTO,
  type SessionSummaryDTO,
  type SubtitleMode,
} from '@buddy/shared';
import {
  AlertTriangle,
  ArrowLeft,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Cpu,
  Eye,
  HeartPulse,
  Loader2,
  Lock,
  Menu,
  MessageCircleHeart,
  Palette,
  Plug,
  Plus,
  Settings,
  ShieldAlert,
  Sparkles,
  UserCog,
  X,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ChildAvatarBadge } from '@/components/ChildAvatarBadge';
import { ThemeCycleButton, ThemeSegmentedControl } from '@/components/ThemeToggle';
import { ConfigTransferDialog } from '@/components/parent/ConfigTransferDialog';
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
import { useTheme } from '@/contexts/ThemeContext';
import { api } from '@/lib/api';

const CharacterWorkshopTab = lazy(() => import('@/components/parent/CharacterWorkshopTab').then((m) => ({ default: m.CharacterWorkshopTab })));
const ChildProfileTab = lazy(() => import('@/components/parent/ChildProfileTab').then((m) => ({ default: m.ChildProfileTab })));
const ManagerChatTab = lazy(() => import('@/components/parent/ManagerChatTab').then((m) => ({ default: m.ManagerChatTab })));
const McpConfigTab = lazy(() => import('@/components/parent/McpConfigTab').then((m) => ({ default: m.McpConfigTab })));
const ModelConfigTab = lazy(() => import('@/components/parent/ModelConfigTab').then((m) => ({ default: m.ModelConfigTab })));
const SystemSecurityTab = lazy(() => import('@/components/parent/SystemSecurityTab').then((m) => ({ default: m.SystemSecurityTab })));
const WhispersTab = lazy(() => import('@/components/parent/WhispersTab').then((m) => ({ default: m.WhispersTab })));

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
  'alerts',
  'profile',
  'workshop',
  'models',
  'mcp',
  'system',
] as const;

type ParentTab = (typeof VALID_PARENT_TABS)[number];

const CHILD_SCOPED_TABS = new Set<ParentTab>([
  'overview',
  'manager',
  'whispers',
  'alerts',
  'profile',
]);

function isValidParentTab(value: string | undefined): value is ParentTab {
  return Boolean(value && (VALID_PARENT_TABS as readonly string[]).includes(value));
}

const TAB_META: Record<ParentTab, { title: string; subtitle: string }> = {
  overview: {
    title: '概览与情绪',
    subtitle: '查看孩子近期情绪晴雨表、每日陪伴时长与互动摘要',
  },
  manager: {
    title: '管理者 AI',
    subtitle: '与幕后角色管家文字沟通，了解近况或自然语言下发悄悄话',
  },
  whispers: {
    title: '悄悄话',
    subtitle: '向指定角色或全部角色下发温和的日常引导目标',
  },
  alerts: {
    title: '安全告警',
    subtitle: '仅在识别到高敏心理或安全信号时触发，附带上下文原话片段',
  },
  profile: {
    title: '档案与防沉迷',
    subtitle: '管理孩子头像、主题色、切换 PIN 码、防沉迷作息与伙伴可见权限',
  },
  workshop: {
    title: '角色工坊',
    subtitle: '家庭共享角色池：新增、编辑人设、音色与 7 态表情头像',
  },
  models: {
    title: '模型与语音',
    subtitle: '配置大模型供应商、各场景模型槽位与实时语音服务',
  },
  mcp: {
    title: 'MCP 工具',
    subtitle: '管理供角色按需调用的外部检索与扩展工具服务',
  },
  system: {
    title: '系统与安全',
    subtitle: '家庭时区、登录密码与家长 PIN、配置备份迁移与调试开关',
  },
};

const EMOTION_LABELS: Record<EmotionLabel, string> = {
  happy: '开心',
  calm: '平静',
  excited: '兴奋好奇',
  sad: '低落委屈',
  anxious: '焦虑紧张',
  angry: '生气受挫',
};

const PARENT_SELECTED_CHILD_KEY = 'buddy_parent_selected_child_id';

function readParentSelectedChildId(): string | undefined {
  try {
    return (
      sessionStorage.getItem(PARENT_SELECTED_CHILD_KEY) ||
      localStorage.getItem('buddy_active_child_id') ||
      undefined
    );
  } catch {
    return undefined;
  }
}

function writeParentSelectedChildId(childId: string): void {
  try {
    sessionStorage.setItem(PARENT_SELECTED_CHILD_KEY, childId);
  } catch {
    // Ignore storage errors
  }
}

export function ParentConsolePage({
  pinToken,
  onExit,
  onPinExpired,
  debugPanelEnabled: externalDebugEnabled = false,
  onDebugPanelEnabledChange,
}: ParentConsolePageProps) {
  const { tab } = useParams<{ tab?: string }>();
  const navigate = useNavigate();
  const { isDark } = useTheme();
  const activeTab: ParentTab = isValidParentTab(tab) ? tab : 'overview';

  useEffect(() => {
    if (tab === 'settings') {
      navigate('/parent/profile', { replace: true });
      return;
    }
    if (!isValidParentTab(tab)) {
      navigate('/parent/overview', { replace: true });
    }
  }, [tab, navigate]);

  const [selectedChildId, setSelectedChildId] = useState<string | undefined>(() =>
    readParentSelectedChildId(),
  );
  const [dashboard, setDashboard] = useState<ParentDashboardDTO | null>(null);
  const [summaries, setSummaries] = useState<SessionSummaryDTO[]>([]);
  const [summariesHasMore, setSummariesHasMore] = useState(false);
  const [summariesNextCursor, setSummariesNextCursor] = useState<string | null>(null);
  const [loadingMoreSummaries, setLoadingMoreSummaries] = useState(false);
  const [summariesError, setSummariesError] = useState<string | null>(null);

  const [alerts, setAlerts] = useState<SafetyAlertDTO[]>([]);
  const [alertStatusFilter, setAlertStatusFilter] = useState<'all' | 'unresolved' | 'resolved'>(
    'all',
  );
  const [alertsLoading, setAlertsLoading] = useState(false);
  const [alertsHasMore, setAlertsHasMore] = useState(false);
  const [alertsNextCursor, setAlertsNextCursor] = useState<string | null>(null);
  const [loadingMoreAlerts, setLoadingMoreAlerts] = useState(false);
  const [alertsError, setAlertsError] = useState<string | null>(null);

  const [characters, setCharacters] = useState<ParentCharacterDTO[]>([]);
  const [modelSettings, setModelSettings] = useState<ModelSettingsPublicDTO | null>(null);
  const [modelSettingsError, setModelSettingsError] = useState<string | null>(null);
  const [mcpSettings, setMcpSettings] = useState<McpSettingsPublicDTO | null>(null);
  const [mcpSettingsError, setMcpSettingsError] = useState<string | null>(null);
  const [whispersRefreshTick, setWhispersRefreshTick] = useState(0);
  const [loading, setLoading] = useState(true);

  // Navigation & popover state
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [childMenuOpen, setChildMenuOpen] = useState(false);
  const childMenuRef = useRef<HTMLDivElement | null>(null);

  // Create child dialog state
  const [createChildOpen, setCreateChildOpen] = useState(false);
  const [newChildName, setNewChildName] = useState('');
  const [newChildAvatar, setNewChildAvatar] = useState('rabbit');
  const [newChildThemeColor, setNewChildThemeColor] = useState('#3B82F6');
  const [newChildPin, setNewChildPin] = useState('');
  const [newChildSubtitleMode, setNewChildSubtitleMode] = useState<SubtitleMode>('pinyin');
  const [creatingChild, setCreatingChild] = useState(false);
  const [createChildError, setCreateChildError] = useState<string | null>(null);

  // 2-step Audit Mode state
  const [auditConfirmSessionId, setAuditConfirmSessionId] = useState<string | null>(null);
  const [auditSessionId, setAuditSessionId] = useState<string | null>(null);
  const [auditMessages, setAuditMessages] = useState<AuditMessageDTO[] | null>(null);
  const [auditHasMore, setAuditHasMore] = useState(false);
  const [auditNextCursor, setAuditNextCursor] = useState<string | null>(null);
  const [loadingMoreAudit, setLoadingMoreAudit] = useState(false);
  const [auditError, setAuditError] = useState<string | null>(null);
  const [configTransferOpen, setConfigTransferOpen] = useState(false);
  const [debugEnabled, setDebugEnabled] = useState(externalDebugEnabled);
  const [extendingTime, setExtendingTime] = useState(false);

  useEffect(() => {
    setDebugEnabled(externalDebugEnabled);
  }, [externalDebugEnabled]);

  // Close child switcher dropdown on outside click or Escape
  useEffect(() => {
    if (!childMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (childMenuRef.current && !childMenuRef.current.contains(e.target as Node)) {
        setChildMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setChildMenuOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [childMenuOpen]);

  const loadSeqRef = useRef(0);
  const alertsLoadSeqRef = useRef(0);
  const [loadError, setLoadError] = useState<string | null>(null);

  const loadAll = useCallback(
    async (overrideChildId?: string) => {
      const seq = ++loadSeqRef.current;
      const targetChildId = overrideChildId ?? selectedChildId;
      setLoading(true);
      setLoadError(null);
      try {
        let dash: ParentDashboardDTO;
        try {
          dash = await api.getParentDashboard(pinToken, targetChildId);
        } catch (err) {
          const msg = err instanceof Error ? err.message : '';
          if (targetChildId && msg.includes('CHILD_NOT_FOUND')) {
            dash = await api.getParentDashboard(pinToken);
          } else {
            throw err;
          }
        }
        if (seq !== loadSeqRef.current) return;

        const resolvedChildId = dash.child.id;
        writeParentSelectedChildId(resolvedChildId);

        const charRes = await api.getParentCharacters(pinToken, resolvedChildId);
        if (seq !== loadSeqRef.current) return;

        setDashboard(dash);
        setSummaries(dash.recentSummaries);
        setSummariesHasMore(dash.recentSummariesHasMore);
        setSummariesNextCursor(dash.recentSummariesNextCursor);
        setSummariesError(null);
        setCharacters(charRes.characters);
        setDebugEnabled(Boolean(dash.debugPanelEnabled));
        onDebugPanelEnabledChange?.(Boolean(dash.debugPanelEnabled));
        if (resolvedChildId !== selectedChildId) {
          setSelectedChildId(resolvedChildId);
        }
      } catch (err) {
        if (seq !== loadSeqRef.current) return;
        const msg = err instanceof Error ? err.message : '加载家长控制台失败';
        if (
          msg.includes('401') ||
          msg.includes('403') ||
          msg.includes('PIN') ||
          msg.includes('Unauthorized')
        ) {
          onPinExpired?.();
        } else {
          setLoadError(msg);
        }
      } finally {
        if (seq === loadSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [pinToken, selectedChildId, onPinExpired, onDebugPanelEnabledChange],
  );

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const activeChildId = dashboard?.child.id;

  // On-demand load: Safety Alerts (paginated + status filtered)
  const loadAlerts = useCallback(
    async (childId: string, status: 'all' | 'unresolved' | 'resolved') => {
      const seq = ++alertsLoadSeqRef.current;
      setAlerts([]);
      setAlertsHasMore(false);
      setAlertsNextCursor(null);
      setAlertsError(null);
      setAlertsLoading(true);
      try {
        const res = await api.getParentAlerts(pinToken, childId, { status, limit: 20 });
        if (seq !== alertsLoadSeqRef.current) return;
        setAlerts(res.alerts);
        setAlertsHasMore(res.hasMore);
        setAlertsNextCursor(res.nextCursor);
      } catch (err) {
        if (seq === alertsLoadSeqRef.current) {
          setAlertsError(err instanceof Error ? err.message : '加载安全告警失败');
        }
      } finally {
        if (seq === alertsLoadSeqRef.current) {
          setAlertsLoading(false);
        }
      }
    },
    [pinToken],
  );

  useEffect(() => {
    if (activeTab !== 'alerts' || !activeChildId) return;
    void loadAlerts(activeChildId, alertStatusFilter);
  }, [activeTab, activeChildId, alertStatusFilter, loadAlerts]);

  // On-demand load: Model Settings (needed by Models & Workshop tabs)
  const loadModelSettings = useCallback(async () => {
    setModelSettingsError(null);
    try {
      const res = await api.getModelSettings(pinToken);
      setModelSettings(res);
    } catch (err) {
      setModelSettingsError(err instanceof Error ? err.message : '加载模型配置失败');
    }
  }, [pinToken]);

  useEffect(() => {
    if ((activeTab !== 'models' && activeTab !== 'workshop') || modelSettings) return;
    void loadModelSettings();
  }, [activeTab, modelSettings, loadModelSettings]);

  // On-demand load: MCP Settings (needed by MCP tab)
  const loadMcpSettings = useCallback(async () => {
    setMcpSettingsError(null);
    try {
      const res = await api.getMcpSettings(pinToken);
      setMcpSettings(res);
    } catch (err) {
      setMcpSettingsError(err instanceof Error ? err.message : '加载 MCP 配置失败');
    }
  }, [pinToken]);

  useEffect(() => {
    if (activeTab !== 'mcp' || mcpSettings) return;
    void loadMcpSettings();
  }, [activeTab, mcpSettings, loadMcpSettings]);

  const handleLoadMoreSummaries = async () => {
    if (!dashboard || !summariesHasMore || !summariesNextCursor || loadingMoreSummaries) return;
    const seq = loadSeqRef.current;
    setLoadingMoreSummaries(true);
    setSummariesError(null);
    try {
      const res = await api.getParentSessions(pinToken, dashboard.child.id, {
        limit: 15,
        cursor: summariesNextCursor,
      });
      if (seq !== loadSeqRef.current) return;
      setSummaries((prev) => {
        const ids = new Set(prev.map((s) => s.id));
        return [...prev, ...res.sessions.filter((s) => !ids.has(s.id))];
      });
      setSummariesHasMore(res.hasMore);
      setSummariesNextCursor(res.nextCursor);
    } catch (err) {
      if (seq === loadSeqRef.current) {
        setSummariesError(err instanceof Error ? err.message : '加载更多互动摘要失败');
      }
    } finally {
      if (seq === loadSeqRef.current) {
        setLoadingMoreSummaries(false);
      }
    }
  };

  const handleLoadMoreAlerts = async () => {
    if (!dashboard || !alertsHasMore || !alertsNextCursor || loadingMoreAlerts) return;
    const seq = alertsLoadSeqRef.current;
    setLoadingMoreAlerts(true);
    setAlertsError(null);
    try {
      const res = await api.getParentAlerts(pinToken, dashboard.child.id, {
        status: alertStatusFilter,
        limit: 20,
        cursor: alertsNextCursor,
      });
      if (seq !== alertsLoadSeqRef.current) return;
      setAlerts((prev) => {
        const ids = new Set(prev.map((a) => a.id));
        return [...prev, ...res.alerts.filter((a) => !ids.has(a.id))];
      });
      setAlertsHasMore(res.hasMore);
      setAlertsNextCursor(res.nextCursor);
    } catch (err) {
      if (seq === alertsLoadSeqRef.current) {
        setAlertsError(err instanceof Error ? err.message : '加载更多告警失败');
      }
    } finally {
      if (seq === alertsLoadSeqRef.current) {
        setLoadingMoreAlerts(false);
      }
    }
  };

  const handleNavigateTab = (next: ParentTab) => {
    setMobileNavOpen(false);
    if (next !== activeTab) {
      navigate(`/parent/${next}`);
    }
  };

  const handleSwitchChild = (childId: string) => {
    setChildMenuOpen(false);
    setMobileNavOpen(false);
    if (dashboard?.child.id === childId) return;
    setSelectedChildId(childId);
    writeParentSelectedChildId(childId);
  };

  const handleCreateChild = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateChildError(null);
    const trimmedName = newChildName.trim();
    if (!trimmedName) {
      setCreateChildError('请输入孩子昵称');
      return;
    }
    const trimmedPin = newChildPin.trim();
    if (trimmedPin && !/^\d{4}$/.test(trimmedPin)) {
      setCreateChildError('专属 PIN 码需为 4 位数字，或留空');
      return;
    }
    setCreatingChild(true);
    try {
      const res = await api.createChild(pinToken, {
        name: trimmedName,
        avatar: newChildAvatar,
        themeColor: newChildThemeColor,
        pin: trimmedPin || null,
        subtitleMode: newChildSubtitleMode,
      });
      setCreateChildOpen(false);
      setNewChildName('');
      setNewChildPin('');
      setSelectedChildId(res.child.id);
      writeParentSelectedChildId(res.child.id);
      await loadAll(res.child.id);
    } catch (err) {
      setCreateChildError(err instanceof Error ? err.message : '新增孩子失败');
    } finally {
      setCreatingChild(false);
    }
  };

  const handleChildDeleted = async (deletedChildId: string) => {
    const fallbackChild = dashboard?.children.find((c) => c.id !== deletedChildId);
    const nextId = fallbackChild?.id;
    setSelectedChildId(nextId);
    if (nextId) writeParentSelectedChildId(nextId);
    await loadAll(nextId);
  };

  const handleQuickExtend = async () => {
    if (!dashboard || extendingTime) return;
    setExtendingTime(true);
    try {
      await api.extendChildTime(pinToken, dashboard.child.id, 15);
      await loadAll(dashboard.child.id);
    } finally {
      setExtendingTime(false);
    }
  };

  const handleResolveAlert = async (alertId: string) => {
    await api.resolveAlert(pinToken, alertId);
    if (dashboard) {
      await Promise.all([loadAll(dashboard.child.id), loadAlerts(dashboard.child.id, alertStatusFilter)]);
    } else {
      await loadAll();
    }
  };

  const handleToggleDebugPanel = async (next: boolean) => {
    const res = await api.updateDebugPanelEnabled(pinToken, next);
    setDebugEnabled(res.enabled);
    onDebugPanelEnabledChange?.(res.enabled);
  };

  const auditSeq = useRef(0);
  const clearAudit = useCallback(() => {
    auditSeq.current++;
    setAuditConfirmSessionId(null);
    setAuditMessages(null);
    setAuditSessionId(null);
    setAuditHasMore(false);
    setAuditNextCursor(null);
    setLoadingMoreAudit(false);
    setAuditError(null);
  }, []);
  useEffect(clearAudit, [selectedChildId, clearAudit]);

  const handleConfirmAudit = async () => {
    if (!auditConfirmSessionId) return;
    const seq = ++auditSeq.current;
    const targetSessionId = auditConfirmSessionId;
    setAuditError(null);
    try {
      const res = await api.getAuditSessionMessages(pinToken, targetSessionId, { limit: 50 });
      if (seq !== auditSeq.current) return;
      setAuditSessionId(targetSessionId);
      setAuditMessages(res.messages);
      setAuditHasMore(res.hasMore);
      setAuditNextCursor(res.nextCursor);
      setAuditConfirmSessionId(null);
    } catch (err) {
      if (seq !== auditSeq.current) return;
      setAuditError(err instanceof Error ? err.message : '加载原始记录失败');
    }
  };

  const handleLoadMoreAudit = async () => {
    if (!auditSessionId || !auditHasMore || !auditNextCursor || loadingMoreAudit) return;
    const seq = ++auditSeq.current;
    const targetSessionId = auditSessionId;
    setLoadingMoreAudit(true);
    setAuditError(null);
    try {
      const res = await api.getAuditSessionMessages(pinToken, targetSessionId, {
        limit: 50,
        cursor: auditNextCursor,
      });
      if (seq !== auditSeq.current) return;
      setAuditMessages((prev) => {
        if (!prev) return res.messages;
        const ids = new Set(prev.map((m) => m.id));
        return [...prev, ...res.messages.filter((m) => !ids.has(m.id))];
      });
      setAuditHasMore(res.hasMore);
      setAuditNextCursor(res.nextCursor);
    } catch (err) {
      if (seq !== auditSeq.current) return;
      setAuditError(err instanceof Error ? err.message : '加载更多记录失败');
    } finally {
      if (seq === auditSeq.current) setLoadingMoreAudit(false);
    }
  };

  if (loading && !dashboard) {
    return (
      <div className="bg-buddy-console flex min-h-dvh items-center justify-center text-sm font-medium text-slate-500 dark:text-slate-400">
        正在加载家长控制台...
      </div>
    );
  }

  if (!dashboard) {
    return (
      <div className="bg-buddy-console flex min-h-dvh flex-col items-center justify-center gap-3 px-4 text-center text-slate-600 dark:text-slate-300">
        <p className="text-sm">{loadError || '家长控制台数据暂未加载'}</p>
        <Button type="button" variant="outline" size="sm" className="rounded-full" onClick={() => void loadAll()}>
          重新加载
        </Button>
      </div>
    );
  }

  const usedMin = Math.round(dashboard.child.todayUsedSeconds / 60);
  const totalSessions7d = dashboard.emotionBarometer.reduce((s, d) => s + d.sessionCount, 0);
  const totalMinutes7d = dashboard.emotionBarometer.reduce((s, d) => s + d.totalMinutes, 0);
  const otherChildrenWithAlerts = dashboard.children.filter(
    (c) => c.id !== dashboard.child.id && (dashboard.unresolvedAlertsByChild?.[c.id] ?? 0) > 0,
  );
  const otherChildrenUnresolvedAlerts = otherChildrenWithAlerts.reduce(
    (sum, c) => sum + (dashboard.unresolvedAlertsByChild?.[c.id] ?? 0),
    0,
  );
  const isChildScopedTab = CHILD_SCOPED_TABS.has(activeTab);
  const isFullHeightTab = activeTab === 'manager';

  const childNavItems: Array<{
    id: ParentTab;
    label: string;
    icon: typeof HeartPulse;
    badge?: number;
    extraBadge?: string;
  }> = [
    { id: 'overview', label: '概览与情绪', icon: HeartPulse },
    { id: 'manager', label: '管理者 AI', icon: Bot },
    { id: 'whispers', label: '悄悄话', icon: MessageCircleHeart },
    {
      id: 'alerts',
      label: '安全告警',
      icon: ShieldAlert,
      badge: dashboard.unresolvedAlertCount > 0 ? dashboard.unresolvedAlertCount : undefined,
      extraBadge:
        otherChildrenUnresolvedAlerts > 0 ? `其他 +${otherChildrenUnresolvedAlerts}` : undefined,
    },
    { id: 'profile', label: '档案与防沉迷', icon: UserCog },
  ];

  const systemNavItems: Array<{
    id: ParentTab;
    label: string;
    icon: typeof Palette;
  }> = [
    { id: 'workshop', label: '角色工坊', icon: Palette },
    { id: 'models', label: '模型与语音', icon: Cpu },
    { id: 'mcp', label: 'MCP 工具', icon: Plug },
    { id: 'system', label: '系统与安全', icon: Settings },
  ];

  const renderSidebarContent = () => (
    <div className="flex h-full flex-col bg-white/80 backdrop-blur-lg dark:bg-slate-900/85">
      {/* Sidebar Brand Header */}
      <div className="flex h-15 shrink-0 items-center justify-between border-b border-slate-200/60 px-4 dark:border-slate-800">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-full bg-gradient-to-b from-amber-300 to-amber-500 text-slate-900 shadow-sm shadow-amber-400/30 ring-2 ring-white dark:ring-slate-800">
            <Sparkles className="h-4 w-4" />
          </div>
          <span className="text-sm font-extrabold tracking-tight text-slate-900 dark:text-slate-100">家长控制台</span>
        </div>
        <button
          type="button"
          onClick={() => setMobileNavOpen(false)}
          className="flex h-8 w-8 items-center justify-center rounded-full text-slate-400 hover:bg-slate-100/80 hover:text-slate-600 dark:hover:bg-slate-800 dark:hover:text-slate-200 md:hidden cursor-pointer"
          aria-label="关闭导航菜单"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Scrollable Navigation Groups */}
      <div className="flex-1 space-y-5 overflow-y-auto px-3 py-4">
        {/* Group 1: Child Management */}
        <div className="space-y-2">
          <div className="px-2.5 text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
            孩子管理
          </div>

          {/* Compact Child Switcher Dropdown */}
          <div className="relative" ref={childMenuRef}>
            <button
              type="button"
              onClick={() => setChildMenuOpen((prev) => !prev)}
              className="flex w-full items-center gap-2.5 rounded-2xl border border-white/90 bg-white/90 p-2.5 text-left shadow-xs transition-all hover:bg-white hover:shadow-sm dark:border-slate-700/80 dark:bg-slate-800/80 dark:hover:bg-slate-800 cursor-pointer"
              style={{
                borderColor: `${dashboard.child.themeColor}40`,
              }}
            >
              <div className="relative shrink-0">
                <ChildAvatarBadge
                  avatar={dashboard.child.avatar}
                  themeColor={dashboard.child.themeColor}
                  size="sm"
                />
                {otherChildrenUnresolvedAlerts > 0 && (
                  <span
                    className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full border-2 border-white bg-rose-500 dark:border-slate-800"
                    title={`其他孩子有 ${otherChildrenUnresolvedAlerts} 条未处理告警`}
                  />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1">
                  <span className="truncate text-sm font-bold text-slate-900 dark:text-slate-100">
                    {dashboard.child.name}
                  </span>
                  {dashboard.child.hasPin && (
                    <Lock className="h-3 w-3 shrink-0 text-slate-400" aria-label="已设 PIN" />
                  )}
                </div>
                <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                  {dashboard.children.length > 1
                    ? `共 ${dashboard.children.length} 个孩子 · 点击切换`
                    : '点击管理或新增孩子'}
                </p>
              </div>
              <ChevronDown
                className={`h-4 w-4 shrink-0 text-slate-400 transition-transform ${
                  childMenuOpen ? 'rotate-180' : ''
                }`}
              />
            </button>

            {childMenuOpen && (
              <div className="absolute left-0 right-0 top-full z-30 mt-1.5 rounded-2xl border border-white/90 bg-white/95 p-1.5 shadow-xl shadow-slate-900/10 backdrop-blur-lg dark:border-slate-700/80 dark:bg-slate-900/95 dark:shadow-black/50">
                <div className="max-h-56 space-y-0.5 overflow-y-auto">
                  {dashboard.children.map((c) => {
                    const isSelected = c.id === dashboard.child.id;
                    const cAlerts = dashboard.unresolvedAlertsByChild?.[c.id] ?? 0;
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => handleSwitchChild(c.id)}
                        className={`flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-xs font-semibold transition cursor-pointer ${
                          isSelected
                            ? 'bg-amber-50 text-slate-900 dark:bg-amber-500/15 dark:text-amber-200'
                            : 'text-slate-700 hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-slate-800'
                        }`}
                      >
                        <ChildAvatarBadge avatar={c.avatar} themeColor={c.themeColor} size="xs" />
                        <span className="min-w-0 flex-1 truncate">{c.name}</span>
                        {c.hasPin && <Lock className="h-3 w-3 shrink-0 text-slate-400" />}
                        {cAlerts > 0 && (
                          <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-bold text-white">
                            {cAlerts}
                          </span>
                        )}
                        {isSelected && <Check className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />}
                      </button>
                    );
                  })}
                </div>
                <div className="my-1.5 h-px bg-slate-100 dark:bg-slate-800" />
                <button
                  type="button"
                  onClick={() => {
                    setChildMenuOpen(false);
                    setMobileNavOpen(false);
                    setCreateChildError(null);
                    setCreateChildOpen(true);
                  }}
                  className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-xs font-semibold text-amber-700 hover:bg-amber-50 dark:text-amber-300 dark:hover:bg-amber-500/15 cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>新增孩子档案</span>
                </button>
              </div>
            )}
          </div>

          {/* Child Nav Items */}
          <nav className="space-y-1 pt-1" aria-label="孩子管理导航">
            {childNavItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleNavigateTab(item.id)}
                  className={`flex w-full items-center gap-2.5 rounded-2xl px-3 py-2.5 text-sm font-medium transition-all cursor-pointer ${
                    active
                      ? 'bg-slate-900 font-semibold text-white shadow-sm dark:bg-amber-400 dark:text-slate-950'
                      : 'text-slate-600 hover:bg-white/90 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800/80 dark:hover:text-slate-100'
                  }`}
                >
                  <Icon
                    className={`h-4 w-4 shrink-0 ${
                      active ? 'text-amber-300 dark:text-slate-950' : 'text-slate-400'
                    }`}
                  />
                  <span className="min-w-0 flex-1 truncate text-left">{item.label}</span>
                  {item.badge !== undefined && (
                    <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-rose-500 px-1.5 text-[11px] font-bold text-white">
                      {item.badge}
                    </span>
                  )}
                  {item.extraBadge && (
                    <span
                      className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                        active
                          ? 'bg-rose-500/25 text-rose-200 dark:bg-slate-950/15 dark:text-slate-900'
                          : 'bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300'
                      }`}
                    >
                      {item.extraBadge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Divider */}
        <div className="mx-2 h-px bg-slate-200/60 dark:bg-slate-800" />

        {/* Group 2: Family & System (Global) */}
        <div className="space-y-1.5">
          <div className="px-2.5 text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
            家庭与系统
          </div>
          <nav className="space-y-1" aria-label="家庭与系统导航">
            {systemNavItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleNavigateTab(item.id)}
                  className={`flex w-full items-center gap-2.5 rounded-2xl px-3 py-2.5 text-sm font-medium transition-all cursor-pointer ${
                    active
                      ? 'bg-slate-900 font-semibold text-white shadow-sm dark:bg-amber-400 dark:text-slate-950'
                      : 'text-slate-600 hover:bg-white/90 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800/80 dark:hover:text-slate-100'
                  }`}
                >
                  <Icon
                    className={`h-4 w-4 shrink-0 ${
                      active ? 'text-amber-300 dark:text-slate-950' : 'text-slate-400'
                    }`}
                  />
                  <span className="min-w-0 flex-1 truncate text-left">{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>
      </div>

      {/* Sidebar Footer */}
      <div className="shrink-0 space-y-2.5 border-t border-slate-200/60 p-3 dark:border-slate-800">
        <ThemeSegmentedControl compact />
        <button
          type="button"
          onClick={onExit}
          className="flex h-9 w-full items-center justify-center gap-2 rounded-full border border-white/90 bg-white/90 px-3 text-xs font-semibold text-slate-700 shadow-xs transition-all hover:bg-white active:scale-[0.98] dark:border-slate-700/80 dark:bg-slate-800/90 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          返回孩子界面
        </button>
      </div>
    </div>
  );

  return (
    <div className="bg-buddy-console flex h-dvh w-full max-w-full overflow-hidden">
      {/* Desktop / iPad Left Sidebar */}
      <aside className="hidden w-64 shrink-0 border-r border-white/80 shadow-[4px_0_24px_rgba(15,23,42,0.03)] dark:border-slate-800 dark:shadow-[4px_0_24px_rgba(0,0,0,0.35)] md:block">
        {renderSidebarContent()}
      </aside>

      {/* Mobile Slide-Over Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-40 flex md:hidden">
          <div
            className="fixed inset-0 bg-slate-900/35 dark:bg-slate-950/70 backdrop-blur-xs"
            onClick={() => setMobileNavOpen(false)}
          />
          <aside className="relative z-50 h-full w-72 max-w-[85vw] shadow-2xl">
            {renderSidebarContent()}
          </aside>
        </div>
      )}

      {/* Right Main Column */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {/* Mobile Top Bar */}
        <header className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-white/80 bg-white/75 px-3 backdrop-blur-md dark:border-slate-800 dark:bg-slate-900/80 md:hidden">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/90 bg-white/90 text-slate-700 shadow-xs transition-all hover:bg-white active:scale-95 dark:border-slate-700/80 dark:bg-slate-800/90 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
              aria-label="打开导航菜单"
            >
              <Menu className="h-4 w-4" />
              {otherChildrenUnresolvedAlerts > 0 && (
                <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-rose-500" />
              )}
            </button>
            <h1 className="truncate text-base font-extrabold tracking-tight text-slate-900 dark:text-slate-100">
              {TAB_META[activeTab].title}
            </h1>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <ThemeCycleButton className="h-8 w-8" />
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-full border bg-white/90 py-1 pl-1.5 pr-2.5 text-xs font-bold text-slate-700 shadow-xs backdrop-blur-md transition-all active:scale-95 dark:bg-slate-800/90 dark:text-slate-200 cursor-pointer"
              style={{ borderColor: `${dashboard.child.themeColor}55` }}
            >
              <ChildAvatarBadge
                avatar={dashboard.child.avatar}
                themeColor={dashboard.child.themeColor}
                size="xs"
              />
              <span className="max-w-[72px] truncate">{dashboard.child.name}</span>
            </button>
          </div>
        </header>

        {/* Main Content Viewport */}
        {isFullHeightTab ? (
          <main className="flex min-h-0 flex-1 flex-col overflow-hidden p-3 sm:p-5">
            <div className="mx-auto flex min-h-0 w-full max-w-5xl flex-1 flex-col">
              <ManagerChatTab
                pinToken={pinToken}
                childId={dashboard.child.id}
                childName={dashboard.child.name}
                onWhispersChanged={() => setWhispersRefreshTick((t) => t + 1)}
              />
            </div>
          </main>
        ) : (
          <main className="min-h-0 flex-1 overflow-y-auto px-4 py-5 sm:px-8 sm:py-6">
            <div className="mx-auto max-w-5xl space-y-5">
              {/* Clean Page Title Header */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
                      {TAB_META[activeTab].title}
                    </h2>
                    {isChildScopedTab ? (
                      <span
                        className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold text-slate-700 dark:text-slate-200"
                        style={{
                          borderColor: `${dashboard.child.themeColor}55`,
                          backgroundColor: `${dashboard.child.themeColor}14`,
                        }}
                      >
                        <ChildAvatarBadge
                          avatar={dashboard.child.avatar}
                          themeColor={dashboard.child.themeColor}
                          size="xs"
                          className="h-4 w-4 text-[10px]"
                        />
                        {dashboard.child.name}
                      </span>
                    ) : (
                      <Badge variant="outline" className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        家庭全局
                      </Badge>
                    )}
                  </div>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{TAB_META[activeTab].subtitle}</p>
                </div>
              </div>

              {/* View: Overview & Emotion Barometer */}
              {activeTab === 'overview' && (
                <div className="space-y-5">
                  {/* Top KPI Summary Cards */}
                  <div className="grid gap-3 sm:grid-cols-3">
                    <Card>
                      <CardContent className="flex items-center justify-between gap-2 p-4">
                        <div className="space-y-1">
                          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">今日陪伴时长</p>
                          <p className="text-lg font-extrabold text-slate-900 dark:text-slate-100">
                            {usedMin}{' '}
                            <span className="text-xs font-normal text-slate-400">
                              / {dashboard.child.dailyLimitMin} 分钟
                            </span>
                          </p>
                        </div>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={extendingTime}
                          onClick={() => void handleQuickExtend()}
                          className="shrink-0 rounded-full text-xs"
                        >
                          <Clock className="h-3.5 w-3.5" />
                          +15分
                        </Button>
                      </CardContent>
                    </Card>

                    <Card>
                      <CardContent className="p-4">
                        <p className="text-xs font-medium text-slate-500 dark:text-slate-400">近 7 日互动</p>
                        <p className="mt-1 text-lg font-extrabold text-slate-900 dark:text-slate-100">
                          {totalSessions7d}{' '}
                          <span className="text-xs font-normal text-slate-400">
                            次对话 · 共 {totalMinutes7d} 分钟
                          </span>
                        </p>
                      </CardContent>
                    </Card>

                    <Card
                      className={
                        dashboard.unresolvedAlertCount > 0
                          ? 'cursor-pointer border-rose-200 bg-rose-50/40 transition hover:bg-rose-50/70 dark:border-rose-500/35 dark:bg-rose-950/35 dark:hover:bg-rose-950/55'
                          : 'cursor-pointer transition hover:border-slate-300 dark:hover:border-slate-600'
                      }
                      onClick={() => handleNavigateTab('alerts')}
                    >
                      <CardContent className="flex items-center justify-between p-4">
                        <div className="space-y-1">
                          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">待关注安全告警</p>
                          <p
                            className={`text-lg font-extrabold ${
                              dashboard.unresolvedAlertCount > 0
                                ? 'text-rose-600 dark:text-rose-400'
                                : 'text-emerald-600 dark:text-emerald-400'
                            }`}
                          >
                            {dashboard.unresolvedAlertCount} 条
                          </p>
                        </div>
                        {dashboard.unresolvedAlertCount > 0 ? (
                          <AlertTriangle className="h-5 w-5 text-rose-500" />
                        ) : (
                          <CheckCircle2 className="h-5 w-5 text-emerald-500" />
                        )}
                      </CardContent>
                    </Card>
                  </div>

                  {(dashboard.reviewQueue.pending > 0 || dashboard.reviewQueue.failed > 0) && (
                    <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
                      <div>
                        <p className="font-semibold">还有对话未完成评估</p>
                        <p>处理中 {dashboard.reviewQueue.pending} 条，失败 {dashboard.reviewQueue.failed} 条。情绪统计仅包含已完成的复盘。</p>
                      </div>
                      <Button variant="outline" size="sm" disabled={loading} onClick={async () => {
                        if (dashboard.reviewQueue.failed > 0) {
                          try { await api.retryReviews(pinToken, dashboard.child.id); }
                          catch { setLoadError('重新提交失败，请稍后重试'); return; }
                        }
                        void loadAll();
                      }}>{dashboard.reviewQueue.failed ? '重试失败的复盘' : '刷新进度'}</Button>
                    </div>
                  )}

                  {/* 7-Day Emotion Barometer */}
                  <Card>
                    <CardHeader>
                      <CardTitle className="text-base">近 7 日情绪晴雨表与互动时长</CardTitle>
                      <CardDescription>
                        保护孩子对树洞的信任，默认仅展示宏观情绪趋势与成长摘要。
                      </CardDescription>
                    </CardHeader>
                    <CardContent>
                      <div className="h-56 w-full">
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart data={dashboard.emotionBarometer}>
                            <CartesianGrid
                              strokeDasharray="3 3"
                              stroke={isDark ? '#334155' : '#e2e8f0'}
                            />
                            <XAxis
                              dataKey="date"
                              tick={{ fontSize: 12, fill: isDark ? '#94a3b8' : '#64748b' }}
                              stroke={isDark ? '#475569' : '#cbd5e1'}
                            />
                            <YAxis
                              tick={{ fontSize: 12, fill: isDark ? '#94a3b8' : '#64748b' }}
                              stroke={isDark ? '#475569' : '#cbd5e1'}
                              unit="分"
                            />
                            <Tooltip
                              contentStyle={
                                isDark
                                  ? {
                                      backgroundColor: '#1e293b',
                                      borderColor: '#334155',
                                      borderRadius: '12px',
                                      color: '#f1f5f9',
                                    }
                                  : { borderRadius: '12px' }
                              }
                              itemStyle={isDark ? { color: '#fbbf24' } : undefined}
                              labelStyle={isDark ? { color: '#e2e8f0' } : undefined}
                              formatter={(value: number) => [`${value} 分钟`, '陪伴时长']}
                              labelFormatter={(label) => `日期：${label}`}
                            />
                            <Bar dataKey="totalMinutes" fill="#f59e0b" radius={[8, 8, 0, 0]} />
                          </BarChart>
                        </ResponsiveContainer>
                      </div>
                      <div className="mt-4 flex flex-wrap gap-2">
                        {dashboard.emotionBarometer.map((day) => (
                          <div
                            key={day.date}
                            className="rounded-full border border-white/90 bg-white/85 px-3 py-1 text-xs shadow-2xs dark:border-slate-700/80 dark:bg-slate-800/80"
                          >
                            <span className="font-semibold text-slate-700 dark:text-slate-200">
                              {day.date.slice(5)}
                            </span>
                            <span className="mx-1.5 text-slate-300 dark:text-slate-600">|</span>
                            <span className="text-slate-600 dark:text-slate-300">
                              {day.sessionCount > 0 ? EMOTION_LABELS[day.dominantEmotion] : '无互动'}
                            </span>
                          </div>
                        ))}
                      </div>
                    </CardContent>
                  </Card>

                  {/* Recent Summaries with Inline 2-Step Audit Button */}
                  <Card>
                    <CardHeader>
                      <CardTitle className="text-base">最近互动摘要</CardTitle>
                      <CardDescription>
                        按角色自动生成的会话复盘摘要；如需排查 AI 回复质量，可点击单条记录右侧「质检原话」（需二次确认）。
                      </CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-3">
                      {summaries.length === 0 ? (
                        <p className="py-6 text-center text-sm text-slate-400">
                          还没有已归档的互动摘要，去陪孩子聊一会儿吧。
                        </p>
                      ) : (
                        <>
                          {summaries.map((s) => (
                            <div
                              key={s.id}
                              className="flex flex-col gap-1.5 rounded-2xl border border-white/90 bg-white/75 p-4 shadow-2xs dark:border-slate-700/70 dark:bg-slate-800/70"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-2">
                                  <Badge variant="secondary">{s.characterName}</Badge>
                                  <Badge variant="outline">{EMOTION_LABELS[s.emotionLabel]}</Badge>
                                  {s.safetyLevel !== 'normal' && (
                                    <Badge variant="danger">需关注</Badge>
                                  )}
                                  <span className="text-xs text-slate-400">
                                    {new Date(s.startedAt).toLocaleString('zh-CN')} ·{' '}
                                    {Math.max(1, Math.round(s.durationSeconds / 60))} 分钟
                                  </span>
                                </div>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  className="h-7 px-2.5 text-xs text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-100"
                                  onClick={() => setAuditConfirmSessionId(s.id)}
                                >
                                  <Eye className="h-3.5 w-3.5" />
                                  质检原话
                                </Button>
                              </div>
                              <p className="text-sm leading-relaxed text-slate-700 dark:text-slate-200">
                                {s.summaryText}
                              </p>
                            </div>
                          ))}
                          {summariesError && (
                            <p className="text-center text-xs text-rose-600">{summariesError}</p>
                          )}
                          {summariesHasMore && (
                            <div className="flex justify-center pt-1">
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                className="rounded-full"
                                disabled={loadingMoreSummaries}
                                onClick={() => void handleLoadMoreSummaries()}
                              >
                                {loadingMoreSummaries && (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                )}
                                {loadingMoreSummaries ? '正在加载...' : '加载更多互动摘要'}
                              </Button>
                            </div>
                          )}
                        </>
                      )}
                    </CardContent>
                  </Card>
                </div>
              )}

              {/* View: Whispers Board */}
              {activeTab === 'whispers' && (
                <WhispersTab
                  pinToken={pinToken}
                  childId={dashboard.child.id}
                  characters={characters}
                  refreshTrigger={whispersRefreshTick}
                />
              )}

              {/* View: Safety Alerts */}
              {activeTab === 'alerts' && (
                <div className="space-y-4">
                  {otherChildrenWithAlerts.length > 0 && (
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900 dark:border-rose-500/35 dark:bg-rose-950/50 dark:text-rose-200">
                      <div className="flex items-center gap-2">
                        <AlertTriangle className="h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
                        <span>其他孩子有未处理的安全告警，可一键切换查看：</span>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {otherChildrenWithAlerts.map((c) => (
                          <Button
                            key={c.id}
                            size="sm"
                            variant="outline"
                            className="h-7 rounded-full border-rose-300 bg-white text-xs text-rose-700 hover:bg-rose-100 dark:border-rose-500/40 dark:bg-rose-950/80 dark:text-rose-200 dark:hover:bg-rose-900/80"
                            onClick={() => handleSwitchChild(c.id)}
                          >
                            {c.name} ({dashboard.unresolvedAlertsByChild?.[c.id] ?? 0})
                          </Button>
                        ))}
                      </div>
                    </div>
                  )}

                  <Card>
                    <CardHeader>
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="space-y-1">
                          <CardTitle className="text-base">
                            「{dashboard.child.name}」的高敏心理与安全告警
                          </CardTitle>
                          <CardDescription>
                            仅当识别到校园霸凌、持续严重焦虑、自我否定或极端情绪信号时触发，并附带上下文原话片段。
                          </CardDescription>
                        </div>
                        <div className="inline-flex items-center gap-0.5 rounded-full border border-slate-200/80 bg-white/80 p-0.5 shadow-2xs dark:border-slate-700/80 dark:bg-slate-800/80">
                          {(
                            [
                              { id: 'all', label: '全部' },
                              { id: 'unresolved', label: '未处理' },
                              { id: 'resolved', label: '已处理' },
                            ] as const
                          ).map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => setAlertStatusFilter(opt.id)}
                              className={`rounded-full px-3 py-1 text-xs font-semibold transition-all cursor-pointer ${
                                alertStatusFilter === opt.id
                                  ? 'bg-slate-900 text-white shadow-xs dark:bg-amber-400 dark:text-slate-950'
                                  : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-100'
                              }`}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    </CardHeader>
                    <CardContent className="space-y-4">
                      {alertsError && (
                        <div className="flex items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-500/35 dark:bg-rose-950/50 dark:text-rose-300">
                          <span>{alertsError}</span>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="h-7 text-xs"
                            onClick={() => void loadAlerts(dashboard.child.id, alertStatusFilter)}
                          >
                            重试
                          </Button>
                        </div>
                      )}
                      {alertsLoading && alerts.length === 0 ? (
                        <div className="flex items-center justify-center gap-2 py-8 text-sm text-slate-400">
                          <Loader2 className="h-4 w-4 animate-spin" />
                          正在加载告警记录...
                        </div>
                      ) : alerts.length === 0 ? (
                        <div className="flex flex-col items-center gap-2 py-8 text-slate-400">
                          <CheckCircle2 className="h-8 w-8 text-emerald-500" />
                          <p className="text-sm">
                            {alertStatusFilter === 'unresolved'
                              ? '当前没有未处理的安全告警。'
                              : alertStatusFilter === 'resolved'
                                ? '暂无已处理的历史告警。'
                                : '近期未触发高敏风险告警，一切安好。'}
                          </p>
                        </div>
                      ) : (
                        <>
                          {alerts.map((al) => (
                            <div
                              key={al.id}
                              className="space-y-3 rounded-2xl border border-rose-200 bg-rose-50/60 p-4 dark:border-rose-500/30 dark:bg-rose-950/35"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex items-center gap-2">
                                  <Badge variant={al.isResolved ? 'secondary' : 'danger'}>
                                    {al.isResolved ? '已处理' : '高敏关注'}
                                  </Badge>
                                  <span className="text-sm font-bold text-slate-900 dark:text-slate-100">
                                    与 {al.characterName} 的对话
                                  </span>
                                  <span className="text-xs text-slate-500 dark:text-slate-400">
                                    {new Date(al.createdAt).toLocaleString('zh-CN')}
                                  </span>
                                </div>
                                {!al.isResolved && (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    onClick={() => void handleResolveAlert(al.id)}
                                  >
                                    标记已关注
                                  </Button>
                                )}
                              </div>
                              <p className="text-sm font-medium text-rose-900 dark:text-rose-200">{al.summary}</p>
                              {al.excerpts.length > 0 && (
                                <div className="space-y-1.5 rounded-xl bg-white/90 p-3 text-xs text-slate-600 dark:bg-slate-900/80 dark:text-slate-300">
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
                          ))}
                          {alertsHasMore && (
                            <div className="flex justify-center pt-1">
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                className="rounded-full"
                                disabled={loadingMoreAlerts}
                                onClick={() => void handleLoadMoreAlerts()}
                              >
                                {loadingMoreAlerts && (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                )}
                                {loadingMoreAlerts ? '正在加载...' : '加载更多告警'}
                              </Button>
                            </div>
                          )}
                        </>
                      )}
                    </CardContent>
                  </Card>
                </div>
              )}

              {/* View: Child Profile, PIN, Guardrails & Character Visibility */}
              {activeTab === 'profile' && (
                <ChildProfileTab
                  pinToken={pinToken}
                  child={dashboard.child}
                  totalChildren={dashboard.children.length}
                  characters={characters}
                  onRefresh={loadAll}
                  onChildDeleted={handleChildDeleted}
                />
              )}

              {/* View: Global Character Workshop */}
              {activeTab === 'workshop' && (
                <CharacterWorkshopTab
                  pinToken={pinToken}
                  characters={characters}
                  modelSettings={modelSettings}
                  onRefresh={async () => {
                    const res = await api.getParentCharacters(pinToken, dashboard.child.id);
                    setCharacters(res.characters);
                  }}
                  onDeleted={async () => {
                    await loadAll();
                    setWhispersRefreshTick((t) => t + 1);
                  }}
                />
              )}

              {/* View: Global Model & Voice Settings */}
              {activeTab === 'models' &&
                (modelSettings ? (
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
                ) : modelSettingsError ? (
                  <div className="flex items-center justify-between gap-3 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 dark:border-rose-500/35 dark:bg-rose-950/50 dark:text-rose-300">
                    <span>{modelSettingsError}</span>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => void loadModelSettings()}
                    >
                      重试
                    </Button>
                  </div>
                ) : (
                  <div className="flex items-center justify-center gap-2 py-12 text-sm text-slate-400">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    正在加载模型与语音配置...
                  </div>
                ))}

              {/* View: Global MCP Tools */}
              {activeTab === 'mcp' &&
                (mcpSettings ? (
                  <McpConfigTab
                    pinToken={pinToken}
                    settings={mcpSettings}
                    onUpdated={(next) => setMcpSettings(next)}
                  />
                ) : mcpSettingsError ? (
                  <div className="flex items-center justify-between gap-3 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 dark:border-rose-500/35 dark:bg-rose-950/50 dark:text-rose-300">
                    <span>{mcpSettingsError}</span>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => void loadMcpSettings()}
                    >
                      重试
                    </Button>
                  </div>
                ) : (
                  <div className="flex items-center justify-center gap-2 py-12 text-sm text-slate-400">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    正在加载 MCP 工具配置...
                  </div>
                ))}

              {/* View: Global System & Security */}
              {activeTab === 'system' && (
                <SystemSecurityTab
                  pinToken={pinToken}
                  childId={dashboard.child.id}
                  familyTimezone={dashboard.familyTimezone}
                  debugEnabled={debugEnabled}
                  onTimezoneSaved={async () => {
                    await loadAll(dashboard.child.id);
                  }}
                  onOpenConfigTransfer={() => setConfigTransferOpen(true)}
                  onToggleDebugPanel={handleToggleDebugPanel}
                />
              )}
            </div>
          </main>
        )}
      </div>

      {/* Step 2 Audit Confirmation Dialog */}
      <Dialog
        open={auditConfirmSessionId !== null}
        onOpenChange={(open) => {
          if (!open) {
            clearAudit();
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>确认进入原始记录质检？</DialogTitle>
            <DialogDescription>
              为了保护孩子对“情绪树洞”的信任感，系统默认隐藏逐字稿。请确认本次查看仅用于排查 AI 回复质量或安全兜底。
            </DialogDescription>
          </DialogHeader>
          {auditError && <p className="text-xs text-rose-600">{auditError}</p>}
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={clearAudit}>
              取消
            </Button>
            <Button variant="default" onClick={() => void handleConfirmAudit()}>
              确认查看
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Audit Messages Modal */}
      <Dialog
        open={auditMessages !== null}
        onOpenChange={(open) => {
          if (!open) {
            clearAudit();
          }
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
                    ? 'rounded-2xl bg-amber-50 p-3 text-slate-800 dark:bg-amber-500/15 dark:text-slate-100'
                    : 'rounded-2xl bg-slate-100 p-3 text-slate-700 dark:bg-slate-800 dark:text-slate-200'
                }
              >
                <p className="mb-0.5 text-xs font-bold text-slate-400">
                  {m.role === 'user' ? '孩子' : '角色回复'}
                </p>
                <p>{m.content}</p>
              </div>
            ))}
            {auditError && <p className="text-center text-xs text-rose-600">{auditError}</p>}
            {auditHasMore && (
              <div className="flex justify-center pt-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="rounded-full"
                  disabled={loadingMoreAudit}
                  onClick={() => void handleLoadMoreAudit()}
                >
                  {loadingMoreAudit && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  {loadingMoreAudit ? '正在加载...' : '加载更多记录'}
                </Button>
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* Create Child Dialog */}
      <Dialog open={createChildOpen} onOpenChange={setCreateChildOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>新增孩子档案</DialogTitle>
            <DialogDescription>
              每个孩子拥有完全独立的角色记忆、探索档案、悄悄话、防沉迷作息与专属切换 PIN 码。
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreateChild} className="space-y-4">
            <label className="block space-y-1.5 text-sm font-medium">
              <span>孩子昵称</span>
              <Input
                placeholder="例如：二宝、小满"
                maxLength={20}
                value={newChildName}
                onChange={(e) => setNewChildName(e.target.value)}
                autoFocus
              />
            </label>

            <div className="space-y-1.5 text-sm font-medium">
              <span>选择头像</span>
              <div className="flex flex-wrap gap-1.5">
                {CHILD_AVATAR_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => setNewChildAvatar(preset.id)}
                    className={`flex items-center gap-1 rounded-xl border px-2.5 py-1 text-xs transition cursor-pointer ${
                      newChildAvatar === preset.id
                        ? 'border-amber-400 bg-amber-50 font-semibold text-slate-900 dark:bg-amber-500/20 dark:text-amber-200'
                        : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:border-slate-600'
                    }`}
                  >
                    <span className="text-base leading-none">{preset.emoji}</span>
                    <span>{preset.label}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5 text-sm font-medium">
              <span>专属主题色</span>
              <div className="flex flex-wrap gap-2">
                {CHILD_THEME_PRESETS.map((preset) => (
                  <button
                    key={preset.color}
                    type="button"
                    onClick={() => setNewChildThemeColor(preset.color)}
                    title={preset.label}
                    className={`h-7 w-7 rounded-full border-2 transition cursor-pointer ${
                      newChildThemeColor === preset.color
                        ? 'scale-110 border-slate-900 dark:border-white'
                        : 'border-white shadow-xs dark:border-slate-700'
                    }`}
                    style={{ backgroundColor: preset.color }}
                  />
                ))}
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-1.5 text-sm font-medium">
                <span>专属切换 PIN 码（4 位数字，可选）</span>
                <Input
                  type="password"
                  inputMode="numeric"
                  maxLength={4}
                  placeholder="留空则切换无需 PIN"
                  value={newChildPin}
                  onChange={(e) => setNewChildPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                />
              </label>

              <label className="space-y-1.5 text-sm font-medium">
                <span>默认字幕模式</span>
                <select
                  value={newChildSubtitleMode}
                  onChange={(e) => setNewChildSubtitleMode(e.target.value as SubtitleMode)}
                  className="flex h-11 w-full rounded-2xl border border-slate-200 bg-white px-4 text-sm text-slate-900 dark:border-slate-700/80 dark:bg-slate-800/90 dark:text-slate-100"
                >
                  <option value="pinyin">带拼音（识字辅助）</option>
                  <option value="hanzi">纯汉字</option>
                  <option value="hidden">隐藏字幕</option>
                </select>
              </label>
            </div>

            {createChildError && (
              <p className="text-xs font-medium text-rose-600">{createChildError}</p>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="outline"
                disabled={creatingChild}
                onClick={() => setCreateChildOpen(false)}
              >
                取消
              </Button>
              <Button type="submit" variant="warm" disabled={creatingChild}>
                {creatingChild ? '创建中...' : '创建孩子档案'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Full Config Export / Import Dialog */}
      <ConfigTransferDialog
        open={configTransferOpen}
        onOpenChange={setConfigTransferOpen}
        pinToken={pinToken}
        onImported={async () => {
          setModelSettings(null);
          setMcpSettings(null);
          await loadAll();
        }}
      />
    </div>
  );
}

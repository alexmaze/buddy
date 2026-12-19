import { useEffect, useState } from 'react';
import * as SwitchPrimitive from '@radix-ui/react-switch';
import { FAMILY_TIMEZONE_PRESETS } from '@buddy/shared';
import { ArrowUpDown, Bug, Globe, KeyRound } from 'lucide-react';
import { PwaInstallSettingsCard } from '@/components/PwaInstallPrompt';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { api } from '@/lib/api';

interface SystemSecurityTabProps {
  pinToken: string;
  childId: string;
  familyTimezone: string;
  debugAvailable: boolean;
  debugEnabled: boolean;
  onTimezoneSaved: (nextTz: string) => Promise<void>;
  onOpenConfigTransfer: () => void;
  onToggleDebugPanel: (enabled: boolean) => Promise<void>;
}

export function SystemSecurityTab({
  pinToken,
  childId,
  familyTimezone: initialTimezone,
  debugAvailable,
  debugEnabled,
  onTimezoneSaved,
  onOpenConfigTransfer,
  onToggleDebugPanel,
}: SystemSecurityTabProps) {
  const [familyTimezone, setFamilyTimezone] = useState(initialTimezone || 'Asia/Shanghai');
  const [savingTimezone, setSavingTimezone] = useState(false);
  const [timezoneMessage, setTimezoneMessage] = useState<string | null>(null);

  const [currentPin, setCurrentPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmNewPin, setConfirmNewPin] = useState('');
  const [newFamilyPassword, setNewFamilyPassword] = useState('');
  const [confirmFamilyPassword, setConfirmFamilyPassword] = useState('');
  const [savingCredentials, setSavingCredentials] = useState(false);
  const [credentialsMessage, setCredentialsMessage] = useState<string | null>(null);
  const [credentialsError, setCredentialsError] = useState<string | null>(null);

  const [savingDebugToggle, setSavingDebugToggle] = useState(false);

  useEffect(() => {
    setFamilyTimezone(initialTimezone || 'Asia/Shanghai');
  }, [initialTimezone]);

  const handleSaveTimezone = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingTimezone(true);
    setTimezoneMessage(null);
    try {
      await api.updateChildSettings(pinToken, childId, { familyTimezone });
      setTimezoneMessage('已保存家庭时区');
      await onTimezoneSaved(familyTimezone);
    } finally {
      setSavingTimezone(false);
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

  const handleDebugChange = async (checked: boolean) => {
    setSavingDebugToggle(true);
    try {
      await onToggleDebugPanel(checked);
    } finally {
      setSavingDebugToggle(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* 1. Family Timezone */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <span className="flex h-7 w-7 items-center justify-center rounded-xl bg-sky-100/90 text-sky-600 dark:bg-sky-500/15 dark:text-sky-300">
              <Globe className="h-4 w-4" />
            </span>
            家庭时区
          </CardTitle>
          <CardDescription>
            全局影响所有孩子的伙伴时间感知、夜间休眠判断与每日使用时长统计。
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSaveTimezone} className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-medium text-slate-600 dark:text-slate-300">当前时区</span>
              <button
                type="button"
                className="font-medium text-amber-600 hover:text-amber-700 hover:underline cursor-pointer dark:text-amber-400 dark:hover:text-amber-300"
                onClick={() => {
                  const detected = Intl.DateTimeFormat().resolvedOptions().timeZone;
                  if (detected) setFamilyTimezone(detected);
                }}
              >
                使用当前设备时区
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <select
                value={familyTimezone}
                onChange={(e) => setFamilyTimezone(e.target.value)}
                className="flex h-11 min-w-[260px] flex-1 rounded-2xl border border-slate-200/80 bg-white/90 px-4 text-sm text-slate-800 shadow-2xs focus:border-amber-300 focus:outline-none focus:ring-2 focus:ring-amber-300/60 dark:border-slate-700/80 dark:bg-slate-800/90 dark:text-slate-100 dark:focus:border-amber-400/70"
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
              <Button type="submit" variant="warm" disabled={savingTimezone}>
                {savingTimezone ? '保存中...' : '保存时区'}
              </Button>
              {timezoneMessage && (
                <span className="text-sm font-medium text-emerald-600 dark:text-emerald-400">{timezoneMessage}</span>
              )}
            </div>
          </form>
        </CardContent>
      </Card>

      {/* 2. Security Credentials Management */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <span className="flex h-7 w-7 items-center justify-center rounded-xl bg-amber-100/90 text-amber-600 dark:bg-amber-500/15 dark:text-amber-300">
              <KeyRound className="h-4 w-4" />
            </span>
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
                <span className="text-sm font-medium text-emerald-600 dark:text-emerald-400">{credentialsMessage}</span>
              )}
              {credentialsError && (
                <span className="text-sm font-medium text-rose-600 dark:text-rose-400">{credentialsError}</span>
              )}
            </div>
          </form>
        </CardContent>
      </Card>

      {/* 3. Full Config Export / Import */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <CardTitle className="flex items-center gap-2 text-base">
                <span className="flex h-7 w-7 items-center justify-center rounded-xl bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                  <ArrowUpDown className="h-4 w-4" />
                </span>
                系统配置备份与迁移（导出 / 导入）
              </CardTitle>
              <CardDescription>
                一键导出或恢复模型供应商、语音配置、MCP 工具、角色设定及所有孩子档案配置（不含聊天隐私与密码）。
              </CardDescription>
            </div>
            <Button variant="outline" size="sm" onClick={onOpenConfigTransfer}>
              <ArrowUpDown className="h-3.5 w-3.5" />
              打开导出 / 导入
            </Button>
          </div>
        </CardHeader>
      </Card>

      {/* 4. PWA Installation Card */}
      <PwaInstallSettingsCard />

      {/* 5. Developer Debug Panel Toggle */}
      {debugAvailable && <Card>
        <CardHeader>
          <div className="flex items-center justify-between gap-4">
            <div className="space-y-1">
              <CardTitle className="flex items-center gap-2 text-base">
                <span className="flex h-7 w-7 items-center justify-center rounded-xl bg-sky-100/90 text-sky-600 dark:bg-sky-500/15 dark:text-sky-300">
                  <Bug className="h-4 w-4" />
                </span>
                开发调试面板（Debug 入口）
              </CardTitle>
              <CardDescription>
                开启后仅在家长端显示 Debug 悬浮入口（支持快捷键 Ctrl/Cmd + Shift + D），实时查看大模型 Prompt、工具调用与语音耗时；15 分钟后自动停止采集并清空，日常请保持关闭。
              </CardDescription>
            </div>
            <div className="flex shrink-0 items-center gap-2.5">
              <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                {debugEnabled ? '已开启' : '已关闭'}
              </span>
              <SwitchPrimitive.Root
                checked={debugEnabled}
                disabled={savingDebugToggle}
                onCheckedChange={(checked) => void handleDebugChange(checked)}
                aria-label="切换开发调试面板"
                className="relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent bg-slate-200 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:bg-sky-500 dark:bg-slate-700 dark:data-[state=checked]:bg-sky-500"
              >
                <SwitchPrimitive.Thumb className="pointer-events-none block h-5 w-5 rounded-full bg-white shadow-sm ring-0 transition-transform data-[state=checked]:translate-x-5 data-[state=unchecked]:translate-x-0" />
              </SwitchPrimitive.Root>
            </div>
          </div>
        </CardHeader>
      </Card>}
    </div>
  );
}

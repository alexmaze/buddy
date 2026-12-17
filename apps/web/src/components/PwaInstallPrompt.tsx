import { useState } from 'react';
import { CheckCircle2, Download, PlusSquare, Share, Smartphone, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { type PwaPlatform, usePwaInstall } from '@/hooks/usePwaInstall';

interface PwaInstallGuideDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  platform: PwaPlatform;
  isSecureContext: boolean;
}

export function PwaInstallGuideDialog({
  open,
  onOpenChange,
  platform,
  isSecureContext,
}: PwaInstallGuideDialogProps) {
  const isIos = platform === 'ios-safari' || platform === 'ios-other';

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <div className="mb-1 flex items-center gap-3">
            <img
              src="/icons/pwa-192x192.png"
              alt="小小世界"
              className="h-11 w-11 rounded-2xl shadow-sm"
            />
            <div>
              <DialogTitle>安装「小小世界」到主屏幕</DialogTitle>
              <DialogDescription className="mt-0.5">
                独立全屏运行，像原生 App 一样一键打开
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        {isIos ? (
          <div className="space-y-3 text-sm text-slate-700 dark:text-slate-300">
            {platform === 'ios-other' && (
              <div className="rounded-2xl border border-amber-200 bg-amber-50/80 px-3.5 py-2.5 text-xs leading-relaxed text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-200">
                提示：如果当前浏览器菜单里没有「添加到主屏幕」，请先在系统自带的 <strong>Safari</strong> 中打开本页面。
              </div>
            )}

            <ol className="space-y-2.5">
              <li className="flex items-start gap-3 rounded-2xl bg-slate-50 p-3 dark:bg-slate-800/70">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-amber-400 text-xs font-bold text-slate-900">
                  1
                </span>
                <div className="space-y-1">
                  <p className="font-semibold text-slate-900 dark:text-slate-100">点击浏览器工具栏的「分享」按钮</p>
                  <p className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                    <span className="inline-flex h-6 w-6 items-center justify-center rounded-lg border border-sky-200 bg-sky-50 text-sky-600 dark:border-sky-500/30 dark:bg-sky-500/15 dark:text-sky-300">
                      <Share className="h-3.5 w-3.5" />
                    </span>
                    iPhone 通常在屏幕底部，iPad 通常在右上角地址栏旁
                  </p>
                </div>
              </li>

              <li className="flex items-start gap-3 rounded-2xl bg-slate-50 p-3 dark:bg-slate-800/70">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-amber-400 text-xs font-bold text-slate-900">
                  2
                </span>
                <div className="space-y-1">
                  <p className="font-semibold text-slate-900 dark:text-slate-100">向上滑动菜单，选择「添加到主屏幕」</p>
                  <p className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                    <span className="inline-flex h-6 w-6 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                      <PlusSquare className="h-3.5 w-3.5" />
                    </span>
                    点击后可确认名称为「小小世界」
                  </p>
                </div>
              </li>

              <li className="flex items-start gap-3 rounded-2xl bg-slate-50 p-3 dark:bg-slate-800/70">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-amber-400 text-xs font-bold text-slate-900">
                  3
                </span>
                <div className="space-y-1">
                  <p className="font-semibold text-slate-900 dark:text-slate-100">点击右上角「添加」完成安装</p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    之后直接从桌面图标进入即可全屏使用（首次从桌面打开需重新输入一次家庭访问密码）
                  </p>
                </div>
              </li>
            </ol>
          </div>
        ) : (
          <div className="space-y-3 text-sm text-slate-700 dark:text-slate-300">
            {!isSecureContext && (
              <div className="rounded-2xl border border-amber-200 bg-amber-50/80 px-3.5 py-2.5 text-xs leading-relaxed text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-200">
                当前页面未通过 HTTPS 访问，浏览器可能不会自动弹出安装选项。建议通过 HTTPS 域名访问以获得完整 PWA 安装体验。
              </div>
            )}

            <div className="space-y-2 rounded-2xl bg-slate-50 p-3.5 text-xs leading-relaxed text-slate-600 dark:bg-slate-800/70 dark:text-slate-300">
              <p>
                <strong className="text-slate-900 dark:text-slate-100">Chrome / Edge（电脑或 Android）：</strong>
                点击浏览器地址栏右侧的「安装」图标，或在右上角菜单中选择「安装小小世界 / 添加到主屏幕」。
              </p>
              <p>
                <strong className="text-slate-900 dark:text-slate-100">macOS Safari：</strong>
                点击顶部菜单栏「文件 → 添加到程序坞…」。
              </p>
            </div>
          </div>
        )}

        <div className="flex justify-end pt-1">
          <Button variant="warm" size="sm" onClick={() => onOpenChange(false)}>
            知道了
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

interface PwaInstallBannerProps {
  className?: string;
}

/**
 * Lightweight, dismissible install prompt for Login & Home pages.
 * Automatically hidden once installed, dismissed, or on browsers that don't support installation.
 */
export function PwaInstallBanner({ className = '' }: PwaInstallBannerProps) {
  const {
    isInstalled,
    canNativeInstall,
    platform,
    isIos,
    isSecureContext,
    bannerDismissed,
    dismissBanner,
    promptInstall,
  } = usePwaInstall();
  const [guideOpen, setGuideOpen] = useState(false);
  const [installing, setInstalling] = useState(false);

  if (isInstalled || bannerDismissed || (!canNativeInstall && !isIos)) {
    return null;
  }

  const handleAction = async () => {
    if (canNativeInstall) {
      setInstalling(true);
      try {
        await promptInstall();
      } finally {
        setInstalling(false);
      }
      return;
    }
    setGuideOpen(true);
  };

  return (
    <>
      <div
        className={`flex items-center justify-between gap-3 rounded-3xl border border-white/90 bg-white/85 px-4 py-3 shadow-[0_8px_24px_rgb(15,23,42,0.05)] backdrop-blur-md dark:border-slate-700/70 dark:bg-slate-900/80 dark:shadow-[0_10px_28px_rgb(0,0,0,0.35)] ${className}`}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <img
            src="/icons/pwa-192x192.png"
            alt="小小世界"
            className="h-9 w-9 shrink-0 rounded-xl shadow-2xs"
          />
          <div className="min-w-0">
            <p className="truncate text-xs font-bold text-slate-900 dark:text-slate-100 sm:text-sm">
              {isIos ? '添加到主屏幕，像 App 一样打开' : '安装「小小世界」到桌面'}
            </p>
            <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
              全屏无地址栏，孩子使用更专注
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <Button
            type="button"
            variant="warm"
            size="sm"
            className="h-8 px-3 text-xs"
            disabled={installing}
            onClick={() => void handleAction()}
          >
            <Download className="h-3.5 w-3.5" />
            {canNativeInstall ? (installing ? '安装中...' : '立即安装') : '查看步骤'}
          </Button>
          <button
            type="button"
            onClick={dismissBanner}
            aria-label="关闭安装提示"
            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <PwaInstallGuideDialog
        open={guideOpen}
        onOpenChange={setGuideOpen}
        platform={platform}
        isSecureContext={isSecureContext}
      />
    </>
  );
}

/**
 * Compact header button for Parent Console (hidden when already installed).
 */
export function PwaInstallHeaderButton() {
  const { isInstalled, canNativeInstall, platform, isSecureContext, promptInstall } =
    usePwaInstall();
  const [guideOpen, setGuideOpen] = useState(false);

  if (isInstalled) {
    return null;
  }

  const handleClick = async () => {
    if (canNativeInstall) {
      const result = await promptInstall();
      if (result === 'unavailable') {
        setGuideOpen(true);
      }
      return;
    }
    setGuideOpen(true);
  };

  return (
    <>
      <Button variant="outline" size="sm" onClick={() => void handleClick()}>
        <Download className="h-3.5 w-3.5" />
        安装应用
      </Button>
      <PwaInstallGuideDialog
        open={guideOpen}
        onOpenChange={setGuideOpen}
        platform={platform}
        isSecureContext={isSecureContext}
      />
    </>
  );
}

/**
 * Dedicated installation card in Parent Console Settings tab.
 */
export function PwaInstallSettingsCard() {
  const { isInstalled, canNativeInstall, platform, isIos, isSecureContext, promptInstall } =
    usePwaInstall();
  const [guideOpen, setGuideOpen] = useState(false);
  const [installing, setInstalling] = useState(false);

  const handleInstallClick = async () => {
    if (canNativeInstall) {
      setInstalling(true);
      try {
        const result = await promptInstall();
        if (result === 'unavailable') {
          setGuideOpen(true);
        }
      } finally {
        setInstalling(false);
      }
      return;
    }
    setGuideOpen(true);
  };

  return (
    <>
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <CardTitle className="flex items-center gap-2 text-base">
                <span className="flex h-7 w-7 items-center justify-center rounded-xl bg-amber-100/90 text-amber-600 dark:bg-amber-500/20 dark:text-amber-300">
                  <Smartphone className="h-4 w-4" />
                </span>
                安装到主屏幕 / 桌面（PWA）
              </CardTitle>
              <CardDescription>
                将「小小世界」安装到 iPad、手机或电脑桌面，隐藏浏览器地址栏，让孩子像使用原生 App 一样一键进入。
              </CardDescription>
            </div>

            <div className="shrink-0">
              {isInstalled ? (
                <Badge variant="secondary" className="gap-1.5 bg-emerald-50 px-3 py-1.5 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  已以独立应用运行
                </Badge>
              ) : (
                <Button
                  type="button"
                  variant="warm"
                  size="sm"
                  disabled={installing}
                  onClick={() => void handleInstallClick()}
                >
                  <Download className="h-3.5 w-3.5" />
                  {canNativeInstall
                    ? installing
                      ? '正在安装...'
                      : '立即安装到本机'
                    : isIos
                      ? '查看 iOS 安装步骤'
                      : '查看安装方式'}
                </Button>
              )}
            </div>
          </div>
        </CardHeader>
      </Card>

      <PwaInstallGuideDialog
        open={guideOpen}
        onOpenChange={setGuideOpen}
        platform={platform}
        isSecureContext={isSecureContext}
      />
    </>
  );
}

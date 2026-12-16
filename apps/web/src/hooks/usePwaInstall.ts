import { useCallback, useEffect, useState } from 'react';

interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
  prompt(): Promise<void>;
}

export type PwaPlatform = 'ios-safari' | 'ios-other' | 'other';

const BANNER_DISMISSED_KEY = 'buddy_pwa_install_banner_dismissed_v1';

// Module-level store so beforeinstallprompt is captured even before pages mount.
let deferredPromptEvent: BeforeInstallPromptEvent | null = null;
let installedState = false;
const listeners = new Set<() => void>();
let initialized = false;

function notifyListeners() {
  for (const listener of listeners) {
    listener();
  }
}

function detectStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = navigator as Navigator & { standalone?: boolean };
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    window.matchMedia('(display-mode: window-controls-overlay)').matches ||
    Boolean(nav.standalone)
  );
}

function detectPlatform(): PwaPlatform {
  if (typeof window === 'undefined') return 'other';
  const ua = navigator.userAgent || '';
  const isIosDevice =
    /iPad|iPhone|iPod/.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

  if (!isIosDevice) return 'other';

  const isNonSafariIos = /CriOS|FxiOS|EdgiOS|OPiOS|UCBrowser|MicroMessenger|QQ\//.test(ua);
  const isSafari = /Safari/.test(ua) && !isNonSafariIos;
  return isSafari ? 'ios-safari' : 'ios-other';
}

function initPwaListeners() {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;
  installedState = detectStandalone();

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredPromptEvent = event as BeforeInstallPromptEvent;
    notifyListeners();
  });

  window.addEventListener('appinstalled', () => {
    deferredPromptEvent = null;
    installedState = true;
    notifyListeners();
  });

  const mql = window.matchMedia('(display-mode: standalone)');
  const onDisplayModeChange = (e: MediaQueryListEvent) => {
    if (e.matches) {
      deferredPromptEvent = null;
      installedState = true;
      notifyListeners();
    }
  };
  mql.addEventListener?.('change', onDisplayModeChange);
}

function readBannerDismissed(): boolean {
  try {
    return localStorage.getItem(BANNER_DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
}

// Initialize eagerly on module load so early beforeinstallprompt events aren't missed.
initPwaListeners();

export interface UsePwaInstallResult {
  isInstalled: boolean;
  canNativeInstall: boolean;
  platform: PwaPlatform;
  isIos: boolean;
  isSecureContext: boolean;
  bannerDismissed: boolean;
  dismissBanner: () => void;
  promptInstall: () => Promise<'accepted' | 'dismissed' | 'unavailable'>;
}

export function usePwaInstall(): UsePwaInstallResult {
  const [, setVersion] = useState(0);
  const [bannerDismissed, setBannerDismissed] = useState<boolean>(() => readBannerDismissed());

  useEffect(() => {
    initPwaListeners();
    const bump = () => setVersion((v) => v + 1);
    listeners.add(bump);
    return () => {
      listeners.delete(bump);
    };
  }, []);

  const dismissBanner = useCallback(() => {
    setBannerDismissed(true);
    try {
      localStorage.setItem(BANNER_DISMISSED_KEY, '1');
    } catch {
      // Ignore storage errors
    }
  }, []);

  const promptInstall = useCallback(async (): Promise<'accepted' | 'dismissed' | 'unavailable'> => {
    const promptEvent = deferredPromptEvent;
    if (!promptEvent) return 'unavailable';
    try {
      await promptEvent.prompt();
      const choice = await promptEvent.userChoice;
      if (choice.outcome === 'accepted') {
        deferredPromptEvent = null;
        notifyListeners();
        return 'accepted';
      }
      return 'dismissed';
    } catch {
      return 'unavailable';
    }
  }, []);

  const platform = detectPlatform();
  const isIos = platform === 'ios-safari' || platform === 'ios-other';
  const isSecureContext = typeof window !== 'undefined' ? window.isSecureContext : true;

  return {
    isInstalled: installedState,
    canNativeInstall: deferredPromptEvent !== null && !installedState,
    platform,
    isIos,
    isSecureContext,
    bannerDismissed,
    dismissBanner,
    promptInstall,
  };
}

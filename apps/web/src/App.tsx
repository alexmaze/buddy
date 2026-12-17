import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Navigate, Outlet, Route, Routes, useNavigate } from 'react-router-dom';
import { PinInputDialog } from '@/components/PinInputDialog';
import { ChildRosterProvider } from '@/contexts/ChildRosterContext';
import { MainContentOverlayProvider } from '@/contexts/MainContentOverlayContext';
import { api, registerParentPinHandlers, setActiveParentPinToken } from '@/lib/api';
import { BuddyHubPage } from '@/pages/BuddyHubPage';
import { ChildChatPage } from '@/pages/ChildChatPage';
import { ExplorationArchivePage } from '@/pages/ExplorationArchivePage';
import { LoginPage } from '@/pages/LoginPage';
import { ParentConsolePage } from '@/pages/ParentConsolePage';
import { ParentPinGatePage } from '@/pages/ParentPinGatePage';

const DebugPanelRoot = lazy(() => import('@/debug/DebugPanelRoot'));

const PARENT_PIN_STORAGE_KEY = 'buddy_parent_pin_token';
const MOBILE_MEDIA_QUERY = '(max-width: 767px)';

function useIsMobileViewport(): boolean {
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia(MOBILE_MEDIA_QUERY).matches : false,
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mql = window.matchMedia(MOBILE_MEDIA_QUERY);
    const onChange = (e: MediaQueryListEvent) => setIsMobile(e.matches);
    setIsMobile(mql.matches);
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, []);

  return isMobile;
}

function readStoredPinToken(): string | null {
  try {
    return sessionStorage.getItem(PARENT_PIN_STORAGE_KEY);
  } catch {
    return null;
  }
}

function ChildShellLayout() {
  return (
    <ChildRosterProvider>
      <Outlet />
    </ChildRosterProvider>
  );
}

function ParentRouteView({
  pinToken,
  onVerified,
  onClearPin,
  debugPanelEnabled,
  onDebugPanelEnabledChange,
}: {
  pinToken: string | null;
  onVerified: (token: string) => void;
  onClearPin: () => void;
  debugPanelEnabled: boolean;
  onDebugPanelEnabledChange: (enabled: boolean) => void;
}) {
  const navigate = useNavigate();

  if (!pinToken) {
    return <ParentPinGatePage onVerified={onVerified} />;
  }

  return (
    <ParentConsolePage
      pinToken={pinToken}
      onExit={() => navigate('/')}
      onPinExpired={onClearPin}
      debugPanelEnabled={debugPanelEnabled}
      onDebugPanelEnabledChange={onDebugPanelEnabledChange}
    />
  );
}

export function App() {
  const [authChecked, setAuthChecked] = useState(false);
  const [authenticated, setAuthenticated] = useState(false);
  const [debugPanelEnabled, setDebugPanelEnabled] = useState(false);
  const [debugDock, setDebugDock] = useState<{ open: boolean; dock: 'right' | 'bottom' }>({
    open: false,
    dock: 'right',
  });
  const [parentPinToken, setParentPinToken] = useState<string | null>(() => {
    const stored = readStoredPinToken();
    setActiveParentPinToken(stored);
    return stored;
  });
  const [pinReauthOpen, setPinReauthOpen] = useState(false);
  const pinReauthResolverRef = useRef<((token: string | null) => void) | null>(null);
  const [overlayContainer, setOverlayContainer] = useState<HTMLDivElement | null>(null);
  const isMobile = useIsMobileViewport();
  const showDebugPanel = debugPanelEnabled && !isMobile;

  const persistPinToken = useCallback((token: string) => {
    // Only update api.ts module cache + sessionStorage; do NOT call setParentPinToken here,
    // because sliding PIN refresh fires on every parent API response and changing the pinToken
    // prop would re-trigger ParentConsolePage's loadAll effect in an infinite loop.
    setActiveParentPinToken(token);
    try {
      sessionStorage.setItem(PARENT_PIN_STORAGE_KEY, token);
    } catch {
      // Ignore storage quota / privacy mode errors
    }
  }, []);

  const handleSetPinToken = useCallback(
    (token: string) => {
      setParentPinToken(token);
      persistPinToken(token);
    },
    [persistPinToken],
  );

  const handleClearPinToken = useCallback(() => {
    setParentPinToken(null);
    setActiveParentPinToken(null);
    try {
      sessionStorage.removeItem(PARENT_PIN_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
  }, []);

  const handlePinReauthRequired = useCallback(() => {
    return new Promise<string | null>((resolve) => {
      pinReauthResolverRef.current = resolve;
      setPinReauthOpen(true);
    });
  }, []);

  const handlePinReauthVerified = useCallback(
    (freshToken: string) => {
      persistPinToken(freshToken);
      setPinReauthOpen(false);
      const resolve = pinReauthResolverRef.current;
      pinReauthResolverRef.current = null;
      resolve?.(freshToken);
    },
    [persistPinToken],
  );

  const handlePinReauthOpenChange = useCallback(
    (open: boolean) => {
      setPinReauthOpen(open);
      if (!open && pinReauthResolverRef.current) {
        const resolve = pinReauthResolverRef.current;
        pinReauthResolverRef.current = null;
        handleClearPinToken();
        resolve(null);
      }
    },
    [handleClearPinToken],
  );

  useEffect(() => {
    return registerParentPinHandlers({
      onRefreshed: persistPinToken,
      onReauthRequired: handlePinReauthRequired,
    });
  }, [persistPinToken, handlePinReauthRequired]);

  const handleDebugPanelEnabledChange = useCallback((enabled: boolean) => {
    setDebugPanelEnabled(enabled);
    if (!enabled) {
      setDebugDock({ open: false, dock: 'right' });
    }
  }, []);

  const handleDebugDockChange = useCallback(
    (next: { open: boolean; dock: 'right' | 'bottom' }) => {
      setDebugDock((prev) =>
        prev.open === next.open && prev.dock === next.dock ? prev : next,
      );
    },
    [],
  );

  useEffect(() => {
    if (isMobile) {
      setDebugDock({ open: false, dock: 'right' });
    }
  }, [isMobile]);

  useEffect(() => {
    api
      .getAuthStatus()
      .then((res) => {
        setAuthenticated(res.authenticated);
        setDebugPanelEnabled(Boolean(res.debugPanelEnabled));
      })
      .catch(() => setAuthenticated(false))
      .finally(() => setAuthChecked(true));
  }, []);

  if (!authChecked) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-[#FFFDF7] text-slate-500 dark:bg-[#0F1420] dark:text-slate-400">
        正在打开小小世界...
      </div>
    );
  }

  if (!authenticated) {
    return (
      <LoginPage
        onSuccess={() => {
          setAuthenticated(true);
          void api
            .getAuthStatus()
            .then((s) => setDebugPanelEnabled(Boolean(s.debugPanelEnabled)))
            .catch(() => {});
        }}
      />
    );
  }

  const pageContent = (
    <Routes>
      <Route element={<ChildShellLayout />}>
        <Route path="/" element={<BuddyHubPage />} />
        <Route path="/chat/:slug" element={<ChildChatPage />} />
        <Route path="/chat/:slug/archive" element={<ExplorationArchivePage />} />
        <Route path="/chat/:slug/archive/:cardId" element={<ExplorationArchivePage />} />
      </Route>

      <Route path="/parent" element={<Navigate to="/parent/overview" replace />} />
      <Route
        path="/parent/:tab"
        element={
          <ParentRouteView
            pinToken={parentPinToken}
            onVerified={handleSetPinToken}
            onClearPin={handleClearPinToken}
            debugPanelEnabled={debugPanelEnabled}
            onDebugPanelEnabledChange={handleDebugPanelEnabledChange}
          />
        }
      />

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );

  return (
    <MainContentOverlayProvider
      container={overlayContainer}
      debugPanelEnabled={showDebugPanel && debugDock.open}
    >
      <div
        className={
          debugDock.open && showDebugPanel
            ? `flex h-dvh w-screen overflow-hidden ${
                debugDock.dock === 'right' ? 'flex-row' : 'flex-col'
              }`
            : 'min-h-dvh w-full max-w-full overflow-x-hidden'
        }
      >
        <div
          className={
            debugDock.open && showDebugPanel
              ? 'relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden [contain:layout]'
              : 'min-w-0 w-full'
          }
        >
          <div
            className={
              debugDock.open && showDebugPanel
                ? `min-h-0 min-w-0 flex-1 overflow-y-auto ${
                    debugDock.dock === 'bottom' ? '[&>*]:!min-h-full' : ''
                  }`
                : 'min-w-0 w-full'
            }
          >
            {pageContent}
          </div>
          <PinInputDialog
            open={pinReauthOpen}
            onOpenChange={handlePinReauthOpenChange}
            title="家长身份验证已过期"
            description="由于长时间未操作，家长 PIN 已失效。请重新输入 4 位 PIN 码以继续当前操作，已填写的内容不会丢失。"
            onVerified={handlePinReauthVerified}
          />
          <div
            ref={setOverlayContainer}
            className={
              debugDock.open && showDebugPanel
                ? 'pointer-events-none absolute inset-0 z-50'
                : 'pointer-events-none fixed inset-0 z-50'
            }
          />
        </div>
        {showDebugPanel && (
          <Suspense fallback={null}>
            <DebugPanelRoot onDockStateChange={handleDebugDockChange} />
          </Suspense>
        )}
      </div>
    </MainContentOverlayProvider>
  );
}

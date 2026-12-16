import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { Navigate, Outlet, Route, Routes, useNavigate } from 'react-router-dom';
import { ChildRosterProvider } from '@/contexts/ChildRosterContext';
import { MainContentOverlayProvider } from '@/contexts/MainContentOverlayContext';
import { api } from '@/lib/api';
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
  const [parentPinToken, setParentPinToken] = useState<string | null>(readStoredPinToken);
  const [overlayContainer, setOverlayContainer] = useState<HTMLDivElement | null>(null);
  const isMobile = useIsMobileViewport();
  const showDebugPanel = debugPanelEnabled && !isMobile;

  const handleSetPinToken = useCallback((token: string) => {
    setParentPinToken(token);
    try {
      sessionStorage.setItem(PARENT_PIN_STORAGE_KEY, token);
    } catch {
      // Ignore storage quota / privacy mode errors
    }
  }, []);

  const handleClearPinToken = useCallback(() => {
    setParentPinToken(null);
    try {
      sessionStorage.removeItem(PARENT_PIN_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
  }, []);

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
      <div className="flex min-h-dvh items-center justify-center bg-[#FFFDF7] text-slate-500">
        正在打开小小世界...
      </div>
    );
  }

  if (!authenticated) {
    return <LoginPage onSuccess={() => setAuthenticated(true)} />;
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
      debugPanelEnabled={showDebugPanel}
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

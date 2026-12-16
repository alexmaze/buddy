import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { ChildHomePage } from '@/pages/ChildHomePage';
import { LoginPage } from '@/pages/LoginPage';
import { ParentConsolePage } from '@/pages/ParentConsolePage';

const DebugPanelRoot = lazy(() => import('@/debug/DebugPanelRoot'));

export function App() {
  const [authChecked, setAuthChecked] = useState(false);
  const [authenticated, setAuthenticated] = useState(false);
  const [debugPanelEnabled, setDebugPanelEnabled] = useState(false);
  const [debugDock, setDebugDock] = useState<{ open: boolean; dock: 'right' | 'bottom' }>({
    open: false,
    dock: 'right',
  });
  const [parentPinToken, setParentPinToken] = useState<string | null>(null);

  const handleDebugDockChange = useCallback(
    (next: { open: boolean; dock: 'right' | 'bottom' }) => {
      setDebugDock((prev) =>
        prev.open === next.open && prev.dock === next.dock ? prev : next,
      );
    },
    [],
  );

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
      <div className="flex min-h-screen items-center justify-center bg-[#FFFDF7] text-slate-500">
        正在唤醒伙伴们...
      </div>
    );
  }

  if (!authenticated) {
    return <LoginPage onSuccess={() => setAuthenticated(true)} />;
  }

  const pageContent = parentPinToken ? (
    <ParentConsolePage
      pinToken={parentPinToken}
      onExit={() => setParentPinToken(null)}
    />
  ) : (
    <ChildHomePage onOpenParentConsole={(token) => setParentPinToken(token)} />
  );

  return (
    <div
      className={
        debugDock.open
          ? `flex h-screen w-screen overflow-hidden ${
              debugDock.dock === 'right' ? 'flex-row' : 'flex-col'
            }`
          : undefined
      }
    >
      <div
        className={
          debugDock.open
            ? `min-h-0 min-w-0 flex-1 overflow-y-auto ${
                debugDock.dock === 'bottom' ? '[&>*]:!min-h-full' : ''
              }`
            : undefined
        }
      >
        {pageContent}
      </div>
      {debugPanelEnabled && (
        <Suspense fallback={null}>
          <DebugPanelRoot onDockStateChange={handleDebugDockChange} />
        </Suspense>
      )}
    </div>
  );
}

import { createContext, useContext, useMemo, type ReactNode } from 'react';

interface MainContentOverlayContextValue {
  container: HTMLElement | null;
  debugPanelEnabled: boolean;
}

const MainContentOverlayContext = createContext<MainContentOverlayContextValue>({
  container: null,
  debugPanelEnabled: false,
});

export function MainContentOverlayProvider({
  container,
  debugPanelEnabled,
  children,
}: {
  container: HTMLElement | null;
  debugPanelEnabled: boolean;
  children: ReactNode;
}) {
  const value = useMemo(
    () => ({ container, debugPanelEnabled }),
    [container, debugPanelEnabled],
  );

  return (
    <MainContentOverlayContext.Provider value={value}>
      {children}
    </MainContentOverlayContext.Provider>
  );
}

export function useMainContentOverlay(): MainContentOverlayContextValue {
  return useContext(MainContentOverlayContext);
}

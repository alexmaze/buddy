import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { ChildHomePage } from '@/pages/ChildHomePage';
import { LoginPage } from '@/pages/LoginPage';
import { ParentConsolePage } from '@/pages/ParentConsolePage';

export function App() {
  const [authChecked, setAuthChecked] = useState(false);
  const [authenticated, setAuthenticated] = useState(false);
  const [parentPinToken, setParentPinToken] = useState<string | null>(null);

  useEffect(() => {
    api
      .getAuthStatus()
      .then((res) => setAuthenticated(res.authenticated))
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

  if (parentPinToken) {
    return (
      <ParentConsolePage
        pinToken={parentPinToken}
        onExit={() => setParentPinToken(null)}
      />
    );
  }

  return <ChildHomePage onOpenParentConsole={(token) => setParentPinToken(token)} />;
}

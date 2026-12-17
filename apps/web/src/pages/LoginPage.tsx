import { useState } from 'react';
import { Sparkles, Lock } from 'lucide-react';
import { PwaInstallBanner } from '@/components/PwaInstallPrompt';
import { ThemeCycleButton } from '@/components/ThemeToggle';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { api } from '@/lib/api';

interface LoginPageProps {
  onSuccess: () => void;
}

export function LoginPage({ onSuccess }: LoginPageProps) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await api.login(password);
      onSuccess();
    } catch {
      setError('家庭访问密码不正确，请重试');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="bg-buddy-hub relative flex min-h-dvh flex-col items-center justify-center gap-4 px-4 py-8 sm:p-6">
      <div className="fixed right-4 top-4 z-20 sm:right-6 sm:top-6">
        <ThemeCycleButton />
      </div>
      <Card className="w-full max-w-md rounded-3xl border border-white/90 bg-white/85 shadow-[0_12px_40px_rgb(15,23,42,0.06)] backdrop-blur-md dark:border-slate-700/70 dark:bg-slate-900/80 dark:shadow-[0_14px_44px_rgb(0,0,0,0.45)]">
        <CardHeader className="items-center text-center pb-4">
          <div className="mb-2 flex h-15 w-15 items-center justify-center rounded-full bg-gradient-to-b from-amber-300 to-amber-500 text-slate-900 shadow-lg shadow-amber-400/30 ring-4 ring-white dark:ring-slate-800">
            <Sparkles className="h-7 w-7" />
          </div>
          <CardTitle className="text-2xl font-extrabold tracking-tight text-slate-900 dark:text-slate-100">
            小小世界
          </CardTitle>
          <CardDescription className="text-slate-500 dark:text-slate-400">
            家庭专属空间 · 一次登录后持久保持
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="relative">
              <Lock className="pointer-events-none absolute left-4 top-3.5 h-4 w-4 text-slate-400" />
              <Input
                type="password"
                placeholder="输入家庭访问密码"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="h-11 rounded-full pl-10 pr-4"
                autoFocus
              />
            </div>
            {error && <p className="text-center text-sm font-medium text-rose-500">{error}</p>}
            <button
              type="submit"
              disabled={loading || !password}
              className="flex h-12 w-full items-center justify-center rounded-full bg-gradient-to-b from-amber-400 to-amber-500 px-6 text-base font-bold text-slate-900 shadow-lg shadow-amber-400/30 transition-all hover:from-amber-400 hover:to-amber-500/95 active:scale-[0.98] cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
            >
              {loading ? '正在进入...' : '进入小小世界'}
            </button>
          </form>
        </CardContent>
      </Card>
      <PwaInstallBanner className="w-full max-w-md" />
    </div>
  );
}

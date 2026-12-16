import { useState } from 'react';
import { Sparkles, Lock } from 'lucide-react';
import { PwaInstallBanner } from '@/components/PwaInstallPrompt';
import { Button } from '@/components/ui/button';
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
    <div className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-gradient-to-br from-amber-50 via-[#FFFDF7] to-sky-50 p-6">
      <Card className="w-full max-w-md border-amber-200/80 shadow-lg">
        <CardHeader className="items-center text-center">
          <div className="mb-2 flex h-14 w-14 items-center justify-center rounded-3xl bg-amber-400 text-slate-900 shadow-sm">
            <Sparkles className="h-7 w-7" />
          </div>
          <CardTitle className="text-2xl">小小世界</CardTitle>
          <CardDescription>家庭专属空间 · 一次登录后在 iPad 上持久保持</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="relative">
              <Lock className="pointer-events-none absolute left-3.5 top-3.5 h-4 w-4 text-slate-400" />
              <Input
                type="password"
                placeholder="输入家庭访问密码"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="pl-10"
                autoFocus
              />
            </div>
            {error && <p className="text-center text-sm text-rose-500">{error}</p>}
            <Button type="submit" variant="warm" size="lg" className="w-full" disabled={loading || !password}>
              {loading ? '正在进入...' : '进入小小世界'}
            </Button>
          </form>
        </CardContent>
      </Card>
      <PwaInstallBanner className="w-full max-w-md" />
    </div>
  );
}

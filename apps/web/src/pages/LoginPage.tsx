import { useState } from 'react';
import { ArrowRight, Eye, EyeOff, Lock } from 'lucide-react';
import { PwaInstallBanner } from '@/components/PwaInstallPrompt';
import { EntryPage } from '@/components/BuddyBrand';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { api } from '@/lib/api';

interface LoginPageProps {
  onSuccess: () => void;
}

export function LoginPage({ onSuccess }: LoginPageProps) {
  const [visible, setVisible] = useState(false);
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
    <EntryPage title="欢迎来到小小世界" footer={<PwaInstallBanner className="w-full max-w-md" />}>
      <p className="entry-note">输入家庭密码，去见你的好朋友吧！</p>
      <form onSubmit={handleSubmit} className="grid gap-5">
        <div className="relative">
          <Lock className="pointer-events-none absolute top-1/2 left-4 size-5 -translate-y-1/2 text-slate-500 dark:text-slate-300" />
          <Input
            type={visible ? 'text' : 'password'}
            autoComplete="current-password"
            placeholder="输入家庭访问密码"
            aria-label="家庭访问密码"
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
              setError(null);
            }}
            className="h-13 pr-13 pl-12 text-base"
            autoFocus
          />
          <button
            type="button"
            className="absolute inset-y-0 right-1 grid w-11 place-items-center rounded-full text-slate-500 dark:text-slate-300"
            aria-label={visible ? '隐藏密码' : '显示密码'}
            onClick={() => setVisible((v) => !v)}
          >
            {visible ? <EyeOff size={20} /> : <Eye size={20} />}
          </button>
        </div>
        {error && (
          <p role="alert" className="text-center text-sm font-semibold text-rose-700 dark:text-rose-300">
            {error}
          </p>
        )}
        <Button type="submit" size="lg" disabled={loading || !password} className="h-13 text-base">
          {loading ? '正在进入…' : '进入小小世界'}
          <ArrowRight size={20} />
        </Button>
      </form>
    </EntryPage>
  );
}

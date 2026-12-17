import { useCallback, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, Lock } from 'lucide-react';
import { PinNumpad } from '@/components/PinNumpad';
import { ThemeCycleButton } from '@/components/ThemeToggle';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { api } from '@/lib/api';

interface ParentPinGatePageProps {
  onVerified: (pinToken: string) => void;
}

export function ParentPinGatePage({ onVerified }: ParentPinGatePageProps) {
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [resetSignal, setResetSignal] = useState(0);

  const handleComplete = useCallback(
    async (pin: string) => {
      setError(null);
      setLoading(true);
      try {
        const res = await api.verifyParentPin(pin);
        onVerified(res.pinToken);
      } catch {
        setError('PIN 码不正确，请重试');
        setResetSignal((n) => n + 1);
      } finally {
        setLoading(false);
      }
    },
    [onVerified],
  );

  return (
    <div className="bg-buddy-hub relative flex min-h-dvh w-full max-w-full flex-col items-center justify-center overflow-x-hidden px-4 py-8">
      <div className="fixed right-4 top-4 z-20 sm:right-6 sm:top-6">
        <ThemeCycleButton />
      </div>
      <Card className="w-full max-w-sm shadow-[0_12px_40px_rgb(15,23,42,0.06)] dark:shadow-[0_14px_44px_rgb(0,0,0,0.45)]">
        <CardHeader className="text-center pb-4">
          <div className="mx-auto mb-2 flex h-14 w-14 items-center justify-center rounded-full bg-gradient-to-b from-amber-300 to-amber-500 text-slate-900 shadow-lg shadow-amber-400/30 ring-4 ring-white dark:ring-slate-800">
            <Lock className="h-6 w-6" />
          </div>
          <CardTitle className="text-xl font-extrabold tracking-tight text-slate-900 dark:text-slate-100">
            家长控制台验证
          </CardTitle>
          <CardDescription>使用下方数字键盘输入 4 位家长 PIN 码</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <PinNumpad
            active
            loading={loading}
            error={error}
            resetSignal={resetSignal}
            onComplete={handleComplete}
            onClearError={() => setError(null)}
          />

          <button
            type="button"
            onClick={() => navigate('/')}
            className="flex h-10 w-full items-center justify-center gap-1.5 rounded-full border border-slate-200/80 bg-white/80 text-xs font-semibold text-slate-600 shadow-2xs transition-all hover:bg-white hover:text-slate-900 active:scale-[0.98] dark:border-slate-700/80 dark:bg-slate-800/80 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-slate-100 cursor-pointer"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            返回小小世界
          </button>
        </CardContent>
      </Card>
    </div>
  );
}

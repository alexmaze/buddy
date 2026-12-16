import { useCallback, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, Lock } from 'lucide-react';
import { PinNumpad } from '@/components/PinNumpad';
import { Button } from '@/components/ui/button';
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
    <div className="flex min-h-dvh w-full max-w-full flex-col items-center justify-center overflow-x-hidden bg-slate-50 px-4 py-8">
      <Card className="w-full max-w-sm border-slate-200 shadow-sm">
        <CardHeader className="text-center">
          <div className="mx-auto mb-2 flex h-12 w-12 items-center justify-center rounded-full bg-amber-100 text-amber-600">
            <Lock className="h-6 w-6" />
          </div>
          <CardTitle className="text-xl">家长控制台验证</CardTitle>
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

          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="w-full text-slate-500"
            onClick={() => navigate('/')}
          >
            <ArrowLeft className="h-4 w-4" />
            返回小小世界
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}

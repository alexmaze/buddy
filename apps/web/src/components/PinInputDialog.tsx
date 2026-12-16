import { useCallback, useEffect, useState } from 'react';
import { Lock } from 'lucide-react';
import { PinNumpad } from '@/components/PinNumpad';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { api } from '@/lib/api';

interface PinInputDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title?: string;
  description?: string;
  onVerified: (pinToken: string) => void;
}

export function PinInputDialog({
  open,
  onOpenChange,
  title = '家长控制台验证',
  description = '请使用下方数字键盘输入 4 位家长 PIN 码。',
  onVerified,
}: PinInputDialogProps) {
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [resetSignal, setResetSignal] = useState(0);

  useEffect(() => {
    if (open) {
      setError(null);
      setResetSignal((n) => n + 1);
    }
  }, [open]);

  const handleComplete = useCallback(
    async (pin: string) => {
      setError(null);
      setLoading(true);
      try {
        const res = await api.verifyParentPin(pin);
        setResetSignal((n) => n + 1);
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
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Lock className="h-5 w-5 text-amber-500" />
            {title}
          </DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <div className="pt-2">
          <PinNumpad
            active={open}
            loading={loading}
            error={error}
            resetSignal={resetSignal}
            onComplete={handleComplete}
            onClearError={() => setError(null)}
          />
        </div>
      </DialogContent>
    </Dialog>
  );
}

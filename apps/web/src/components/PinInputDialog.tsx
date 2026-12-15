import { useState } from 'react';
import { Lock } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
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
  description = '请输入家长 PIN 码（默认 1234）以继续。',
  onVerified,
}: PinInputDialogProps) {
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await api.verifyParentPin(pin);
      setPin('');
      onVerified(res.pinToken);
    } catch {
      setError('PIN 码不正确，请重试');
    } finally {
      setLoading(false);
    }
  };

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
        <form onSubmit={handleSubmit} className="space-y-4">
          <Input
            type="password"
            inputMode="numeric"
            maxLength={8}
            placeholder="输入 4~8 位 PIN 码"
            value={pin}
            onChange={(e) => setPin(e.target.value)}
            className="text-center text-xl tracking-[0.4em]"
            autoFocus
          />
          {error && <p className="text-center text-sm text-rose-500">{error}</p>}
          <Button type="submit" variant="warm" className="w-full" disabled={loading || pin.length < 4}>
            {loading ? '验证中...' : '解锁进入'}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

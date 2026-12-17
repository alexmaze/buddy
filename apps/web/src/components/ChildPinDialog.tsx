import { useCallback, useEffect, useState } from 'react';
import type { ChildProfileDTO } from '@buddy/shared';
import { Lock } from 'lucide-react';
import { ChildAvatarBadge } from '@/components/ChildAvatarBadge';
import { PinNumpad } from '@/components/PinNumpad';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { api } from '@/lib/api';

interface ChildPinDialogProps {
  childProfile: ChildProfileDTO | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onVerified: (childId: string) => void;
}

export function ChildPinDialog({
  childProfile,
  open,
  onOpenChange,
  onVerified,
}: ChildPinDialogProps) {
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [resetSignal, setResetSignal] = useState(0);

  useEffect(() => {
    if (open) {
      setError(null);
      setResetSignal((n) => n + 1);
    }
  }, [open, childProfile?.id]);

  const handleComplete = useCallback(
    async (pin: string) => {
      if (!childProfile) return;
      setError(null);
      setLoading(true);
      try {
        await api.verifyChildPin(childProfile.id, pin);
        setResetSignal((n) => n + 1);
        onVerified(childProfile.id);
      } catch {
        setError('PIN 码不正确，请重试');
        setResetSignal((n) => n + 1);
      } finally {
        setLoading(false);
      }
    },
    [childProfile, onVerified],
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2.5">
            {childProfile ? (
              <ChildAvatarBadge
                avatar={childProfile.avatar}
                themeColor={childProfile.themeColor}
                size="sm"
              />
            ) : (
              <Lock className="h-5 w-5 text-amber-500" />
            )}
            <span>
              {childProfile ? `进入「${childProfile.name}」的小小世界` : '输入专属 PIN 码'}
            </span>
          </DialogTitle>
          <DialogDescription>
            请输入 {childProfile ? `${childProfile.name} 的` : ''} 4 位数字专属 PIN 码。
          </DialogDescription>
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

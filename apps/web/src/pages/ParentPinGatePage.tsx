import { useCallback, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { PinNumpad } from '@/components/PinNumpad';
import { EntryPage } from '@/components/BuddyBrand';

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
    <EntryPage secure title="家长控制台验证">
      <PinNumpad
        active
        loading={loading}
        error={error}
        resetSignal={resetSignal}
        onComplete={handleComplete}
        onClearError={() => setError(null)}
      />

      <button type="button" className="buddy-pill mx-auto mt-5 text-sm" onClick={() => navigate('/')}>
        <ArrowLeft size={16} />
        返回小小世界
      </button>
    </EntryPage>
  );
}

import { useCallback, useEffect, useRef, useState } from 'react';
import { Delete, Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';

const PIN_LENGTH = 4;
const DIGITS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'] as const;

interface PinNumpadProps {
  /** Whether physical keyboard capture is active (e.g. dialog is open or page is visible). */
  active?: boolean;
  loading?: boolean;
  error?: string | null;
  /** Increment to clear the current input (e.g. after a failed verification). */
  resetSignal?: number;
  onComplete: (pin: string) => void;
  onClearError?: () => void;
}

export function PinNumpad({
  active = true,
  loading = false,
  error = null,
  resetSignal = 0,
  onComplete,
  onClearError,
}: PinNumpadProps) {
  const [digits, setDigits] = useState<string>('');
  const digitsRef = useRef<string>('');

  useEffect(() => {
    digitsRef.current = '';
    setDigits('');
  }, [resetSignal]);

  const appendDigit = useCallback(
    (d: string) => {
      if (loading || digitsRef.current.length >= PIN_LENGTH) return;
      onClearError?.();
      const next = digitsRef.current + d;
      digitsRef.current = next;
      setDigits(next);
      if (next.length === PIN_LENGTH) {
        // Defer callback so the 4th dot renders before submitting
        queueMicrotask(() => onComplete(next));
      }
    },
    [loading, onComplete, onClearError],
  );

  const handleBackspace = useCallback(() => {
    if (loading) return;
    onClearError?.();
    const next = digitsRef.current.slice(0, -1);
    digitsRef.current = next;
    setDigits(next);
  }, [loading, onClearError]);

  const handleClear = useCallback(() => {
    if (loading) return;
    onClearError?.();
    digitsRef.current = '';
    setDigits('');
  }, [loading, onClearError]);

  // Support physical keyboard input on desktop without rendering a native <input>
  useEffect(() => {
    if (!active) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (/^\d$/.test(e.key)) {
        e.preventDefault();
        appendDigit(e.key);
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        handleBackspace();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        handleClear();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [active, appendDigit, handleBackspace, handleClear]);

  return (
    <div className="flex flex-col items-center gap-5 select-none">
      {/* 4-digit PIN Indicators */}
      <div className="flex items-center justify-center gap-3.5" aria-label="4位PIN码输入状态">
        {Array.from({ length: PIN_LENGTH }).map((_, idx) => {
          const filled = idx < digits.length;
          const isCurrent = idx === digits.length && !loading;
          return (
            <div
              key={idx}
              className={cn(
                'flex h-13 w-12 items-center justify-center rounded-2xl border-2 bg-white transition-all dark:bg-slate-800/90',
                error
                  ? 'border-rose-400 bg-rose-50/60 dark:border-rose-500/80 dark:bg-rose-950/50'
                  : filled
                    ? 'border-amber-400 bg-amber-50/70 dark:border-amber-400/80 dark:bg-amber-500/15'
                    : isCurrent
                      ? 'border-amber-300 ring-2 ring-amber-200/70 dark:border-amber-400/70 dark:ring-amber-400/30'
                      : 'border-slate-200 dark:border-slate-700',
              )}
            >
              <span
                className={cn(
                  'h-3.5 w-3.5 rounded-full transition-all duration-150',
                  filled ? 'scale-100 bg-slate-900 dark:bg-amber-300' : 'scale-0 bg-transparent',
                )}
              />
            </div>
          );
        })}
      </div>

      {/* Status / Error Line */}
      <div className="flex h-5 items-center justify-center text-xs font-medium">
        {loading ? (
          <span className="flex items-center gap-1.5 text-amber-600">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            正在验证...
          </span>
        ) : error ? (
          <span className="text-rose-500">{error}</span>
        ) : (
          <span className="text-slate-400">请输入 4 位数字 PIN 码</span>
        )}
      </div>

      {/* 3x4 Virtual Numeric Keypad */}
      <div className="grid w-full max-w-[264px] grid-cols-3 gap-2.5">
        {DIGITS.map((digit) => (
          <button
            key={digit}
            type="button"
            disabled={loading}
            onClick={() => appendDigit(digit)}
            className="flex h-14 items-center justify-center rounded-2xl border border-slate-200/90 bg-white text-xl font-bold text-slate-800 shadow-2xs transition-all hover:bg-amber-50 active:scale-95 active:bg-amber-100 dark:border-slate-700/80 dark:bg-slate-800/90 dark:text-slate-100 dark:hover:bg-slate-700/90 dark:active:bg-amber-500/20 cursor-pointer disabled:opacity-50"
          >
            {digit}
          </button>
        ))}

        <button
          type="button"
          disabled={loading || digits.length === 0}
          onClick={handleClear}
          className="flex h-14 items-center justify-center rounded-2xl border border-slate-200/70 bg-slate-50 text-xs font-semibold text-slate-500 transition-all hover:bg-slate-100 active:scale-95 dark:border-slate-700/70 dark:bg-slate-800/50 dark:text-slate-400 dark:hover:bg-slate-700/70 cursor-pointer disabled:opacity-40"
        >
          清空
        </button>

        <button
          type="button"
          disabled={loading}
          onClick={() => appendDigit('0')}
          className="flex h-14 items-center justify-center rounded-2xl border border-slate-200/90 bg-white text-xl font-bold text-slate-800 shadow-2xs transition-all hover:bg-amber-50 active:scale-95 active:bg-amber-100 cursor-pointer disabled:opacity-50"
        >
          0
        </button>

        <button
          type="button"
          disabled={loading || digits.length === 0}
          onClick={handleBackspace}
          aria-label="删除一位"
          className="flex h-14 items-center justify-center rounded-2xl border border-slate-200/70 bg-slate-50 text-slate-600 transition-all hover:bg-slate-100 active:scale-95 dark:border-slate-700/70 dark:bg-slate-800/50 dark:text-slate-300 dark:hover:bg-slate-700/70 cursor-pointer disabled:opacity-40"
        >
          <Delete className="h-5 w-5" />
        </button>
      </div>
    </div>
  );
}

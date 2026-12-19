import { Monitor, Moon, Sun } from 'lucide-react';
import { useTheme, type ThemeMode } from '@/contexts/ThemeContext';
import { cn } from '@/lib/utils';

const MODE_META: Record<ThemeMode, { label: string; shortLabel: string; nextHint: string }> = {
  system: { label: '跟随系统', shortLabel: '自动', nextHint: '点击切换为日间模式' },
  light: { label: '日间模式', shortLabel: '日间', nextHint: '点击切换为夜间模式' },
  dark: { label: '夜间模式', shortLabel: '夜间', nextHint: '点击切换为跟随系统' },
};

const SEGMENT_OPTIONS: Array<{ value: ThemeMode; label: string; Icon: typeof Sun }> = [
  { value: 'light', label: '日间', Icon: Sun },
  { value: 'dark', label: '夜间', Icon: Moon },
  { value: 'system', label: '自动', Icon: Monitor },
];

export function ThemeCycleButton({
  className,
  showLabel = false,
}: {
  className?: string;
  showLabel?: boolean;
}) {
  const { themeMode, cycleTheme } = useTheme();
  const meta = MODE_META[themeMode];

  const Icon = themeMode === 'light' ? Sun : themeMode === 'dark' ? Moon : Monitor;

  return (
    <button
      type="button"
      onClick={cycleTheme}
      title={`当前：${meta.label}（${meta.nextHint}）`}
      aria-label={`当前：${meta.label}，${meta.nextHint}`}
      className={cn(
        'buddy-outline inline-flex items-center justify-center gap-1.5 rounded-full text-sm font-bold transition cursor-pointer active:scale-95',
        showLabel ? 'h-9 px-3 text-xs font-semibold' : 'h-9 w-9',
        className,
      )}
    >
      <Icon
        className={cn(
          'h-5 w-5 shrink-0',
          themeMode === 'light'
            ? 'text-amber-500'
            : themeMode === 'dark'
              ? 'text-indigo-400'
              : 'text-slate-600 dark:text-slate-300',
        )}
      />
      {showLabel && <span>{meta.shortLabel}</span>}
    </button>
  );
}

export function ThemeSegmentedControl({
  className,
  compact = false,
}: {
  className?: string;
  compact?: boolean;
}) {
  const { themeMode, setThemeMode } = useTheme();

  return (
    <div
      role="group"
      aria-label="外观主题"
      className={cn(
        'grid grid-cols-3 gap-1 rounded-xl bg-slate-100 p-1 dark:bg-slate-800/90',
        className,
      )}
    >
      {SEGMENT_OPTIONS.map(({ value, label, Icon }) => {
        const active = themeMode === value;
        return (
          <button
            key={value}
            type="button"
            aria-pressed={active}
            onClick={() => setThemeMode(value)}
            className={cn(
              'inline-flex items-center justify-center gap-1 rounded-lg font-semibold transition-all cursor-pointer',
              compact ? 'py-1.5 text-xs' : 'py-1.5 text-xs',
              active
                ? 'buddy-selected'
                : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200',
            )}
          >
            <Icon className="h-3.5 w-3.5 shrink-0" />
            <span>{label}</span>
          </button>
        );
      })}
    </div>
  );
}

import * as React from 'react';
import { cn } from '@/lib/utils';

export const Input = React.forwardRef<
  HTMLInputElement,
  React.InputHTMLAttributes<HTMLInputElement>
>(({ className, ...props }, ref) => (
  <input
    ref={ref}
    className={cn(
      'flex h-11 w-full rounded-2xl border border-slate-200/80 bg-white/90 px-4 py-2 text-sm text-slate-900 shadow-2xs placeholder:text-slate-400 focus-visible:border-amber-300 focus-visible:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/60 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-700/80 dark:bg-slate-800/85 dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus-visible:border-amber-400/70 dark:focus-visible:bg-slate-800',
      className,
    )}
    {...props}
  />
));
Input.displayName = 'Input';

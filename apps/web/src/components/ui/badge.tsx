import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const badgeVariants = cva(
  'inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold transition-colors',
  {
    variants: {
      variant: {
        default: 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900',
        secondary: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200',
        warm: 'bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300',
        success: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300',
        danger: 'bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300',
        outline: 'border border-slate-200 text-slate-600 dark:border-slate-700 dark:text-slate-300',
      },
    },
    defaultVariants: {
      variant: 'default',
    },
  },
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}

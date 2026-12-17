import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-full text-sm font-semibold transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 disabled:pointer-events-none disabled:opacity-50 active:scale-[0.97] cursor-pointer',
  {
    variants: {
      variant: {
        default:
          'bg-slate-900 text-white hover:bg-slate-800 shadow-sm shadow-slate-900/15 dark:bg-amber-400 dark:text-slate-950 dark:hover:bg-amber-300 dark:shadow-amber-500/20',
        warm: 'bg-gradient-to-b from-amber-400 to-amber-500 text-slate-900 hover:from-amber-400 hover:to-amber-500/95 shadow-sm shadow-amber-400/30',
        outline:
          'border border-white/90 bg-white/85 text-slate-700 shadow-2xs backdrop-blur-xs hover:bg-white hover:border-slate-200/90 dark:border-slate-700/80 dark:bg-slate-800/85 dark:text-slate-200 dark:hover:bg-slate-800 dark:hover:border-slate-600',
        secondary:
          'bg-slate-100/90 text-slate-800 hover:bg-slate-200/80 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700',
        ghost: 'hover:bg-white/80 text-slate-700 dark:text-slate-300 dark:hover:bg-slate-800/80',
        destructive:
          'bg-gradient-to-b from-rose-500 to-rose-600 text-white hover:from-rose-500 hover:to-rose-700 shadow-sm shadow-rose-500/25',
      },
      size: {
        default: 'h-10 px-4 py-2',
        sm: 'h-8 rounded-full px-3 text-xs',
        lg: 'h-12 rounded-full px-6 text-base',
        icon: 'h-10 w-10 rounded-full',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, ...props }, ref) => (
    <button
      ref={ref}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  ),
);
Button.displayName = 'Button';

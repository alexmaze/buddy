import { CHILD_AVATAR_PRESETS } from '@buddy/shared';
import { cn } from '@/lib/utils';

export function getChildAvatarEmoji(avatarId: string | undefined | null): string {
  const found = CHILD_AVATAR_PRESETS.find((item) => item.id === avatarId);
  return found?.emoji ?? '🐻';
}

interface ChildAvatarBadgeProps {
  avatar: string;
  themeColor: string;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  className?: string;
}

const SIZE_CLASSES: Record<'xs' | 'sm' | 'md' | 'lg', string> = {
  xs: 'h-6 w-6 text-sm',
  sm: 'h-8 w-8 text-base',
  md: 'h-12 w-12 text-2xl',
  lg: 'h-20 w-20 text-4xl',
};

export function ChildAvatarBadge({
  avatar,
  themeColor,
  size = 'md',
  className,
}: ChildAvatarBadgeProps) {
  const color = themeColor || '#F59E0B';
  return (
    <div
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-full border-2 shadow-2xs select-none',
        SIZE_CLASSES[size],
        className,
      )}
      style={{
        backgroundColor: `${color}22`,
        borderColor: `${color}66`,
      }}
      aria-hidden="true"
    >
      <span className="leading-none">{getChildAvatarEmoji(avatar)}</span>
    </div>
  );
}

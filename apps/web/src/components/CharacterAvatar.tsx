import { useEffect, useState } from 'react';
import { BUILTIN_CHARACTER_SLUGS, builtinAvatarUrl, type CharacterExpression } from '@buddy/shared';
import { useTheme } from '@/contexts/ThemeContext';
import { cn } from '@/lib/utils';
import type { AssistantPhase } from '@/hooks/useVoiceSession';

interface CharacterAvatarProps {
  slug: string;
  name: string;
  expression: CharacterExpression;
  phase: AssistantPhase;
  themeColor: string;
  imageUrl?: string;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  micLevel?: number;
  onTap?: () => void;
}

export function CharacterAvatar({
  slug,
  name,
  expression,
  phase,
  themeColor,
  imageUrl,
  size = 'lg',
  micLevel = 0,
  onTap,
}: CharacterAvatarProps) {
  const { isDark } = useTheme();
  const isLg = size === 'lg';
  const isAnimated = size === 'lg' || size === 'md';
  const isSpeaking = phase === 'speaking';
  const isListening = phase === 'listening';
  const isThinking = phase === 'thinking';
  const [failedUrls, setFailedUrls] = useState<string[]>([]);
  const builtin = BUILTIN_CHARACTER_SLUGS.has(slug) ? builtinAvatarUrl(slug, expression) : undefined;
  const preferred =
    imageUrl?.startsWith('/uploads/') || imageUrl?.startsWith('/avatars/') ? imageUrl : builtin;

  useEffect(() => {
    setFailedUrls([]);
  }, [preferred, builtin]);

  const src = [preferred, builtin].find((url) => url && !failedUrls.includes(url));

  const sizeClass =
    size === 'xs'
      ? 'h-11 w-11 shrink-0'
      : size === 'sm'
        ? 'h-14 w-14 shrink-0'
        : size === 'md'
          ? 'h-24 w-24 sm:h-28 sm:w-28 shrink-0'
          : 'h-36 w-36 sm:h-44 sm:w-44 md:h-52 md:w-52 shrink-0';

  const activeBorderColor = isListening
    ? '#10B981'
    : isThinking
      ? '#F59E0B'
      : isSpeaking
        ? themeColor
        : `${themeColor}66`;

  const ambientGlowColor = isListening
    ? '#10B98133'
    : isThinking
      ? '#F59E0B33'
      : isSpeaking
        ? `${themeColor}38`
        : `${themeColor}22`;

  const liveHaloScale = isListening ? 1.03 + Math.min(1, micLevel) * 0.16 : 1;

  return (
    <div
      onClick={onTap}
      role={onTap ? 'button' : undefined}
      tabIndex={onTap ? 0 : undefined}
      onKeyDown={(e) => {
        if (onTap && (e.key === 'Enter' || e.key === ' ')) onTap();
      }}
      aria-label={name}
      className={cn(
        'relative flex items-center justify-center select-none',
        sizeClass,
        onTap && 'cursor-pointer',
      )}
    >
      {/* Warm ambient backdrop glow */}
      {isLg && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -inset-5 rounded-full blur-2xl transition-colors duration-500"
          style={{ backgroundColor: ambientGlowColor }}
        />
      )}

      {/* Listening: live mic-volume halo + double staggered emerald pulse rings */}
      {isLg && isListening && (
        <>
          <span
            aria-hidden="true"
            className="animate-buddy-ring pointer-events-none absolute -inset-1 rounded-full border-2 border-emerald-400/60 bg-emerald-400/15"
          />
          <span
            aria-hidden="true"
            className="animate-buddy-ring-delayed pointer-events-none absolute -inset-1 rounded-full border-2 border-emerald-400/45 bg-emerald-400/10"
          />
          <span
            aria-hidden="true"
            className="pointer-events-none absolute -inset-1.5 rounded-full bg-emerald-400/20 transition-transform duration-100 ease-out"
            style={{ transform: `scale(${liveHaloScale})` }}
          />
        </>
      )}

      {/* Thinking: rotating amber orbital arc */}
      {isLg && isThinking && (
        <span
          aria-hidden="true"
          className="animate-buddy-think-orbit pointer-events-none absolute -inset-2 rounded-full border-[3.5px] border-amber-200/70 border-t-amber-500 border-r-amber-400"
        />
      )}

      {/* Speaking: double staggered theme-color pulse rings */}
      {isLg && isSpeaking && (
        <>
          <span
            aria-hidden="true"
            className="animate-buddy-ring pointer-events-none absolute -inset-1 rounded-full"
            style={{ backgroundColor: `${themeColor}38` }}
          />
          <span
            aria-hidden="true"
            className="animate-buddy-ring-delayed pointer-events-none absolute -inset-1 rounded-full"
            style={{ backgroundColor: `${themeColor}24` }}
          />
        </>
      )}

      <div
        className={cn(
          'relative flex h-full w-full items-center justify-center rounded-full shadow-xl transition-all duration-300',
          isAnimated && (isSpeaking ? 'animate-buddy-speak' : 'animate-buddy-breathe'),
        )}
        style={{
          background: isDark
            ? `radial-gradient(circle at 30% 25%, #1E293B 0%, ${themeColor}2E 100%)`
            : `radial-gradient(circle at 30% 25%, #FFFFFF 0%, ${themeColor}24 100%)`,
          border: `${size === 'xs' ? '2.5px' : '4px'} solid ${activeBorderColor}`,
          boxShadow: isListening
            ? '0 12px 32px -8px rgba(16, 185, 129, 0.42)'
            : isThinking
              ? '0 12px 32px -8px rgba(245, 158, 11, 0.38)'
              : isSpeaking
                ? `0 14px 36px -10px ${themeColor}66`
                : isDark
                  ? '0 10px 28px -10px rgba(0, 0, 0, 0.55)'
                  : '0 10px 28px -10px rgba(15, 23, 42, 0.14)',
        }}
      >
        {src ? (
          <img
            src={src}
            alt={`${name}-${expression}`}
            className="h-[92%] w-[92%] rounded-full object-cover"
            onError={() => setFailedUrls((urls) => [...urls, src])}
          />
        ) : (
          <span className="font-bold" aria-label={name}>{Array.from(name)[0]}</span>
        )}
      </div>
    </div>
  );
}

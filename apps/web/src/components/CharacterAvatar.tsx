import { useEffect, useState } from 'react';
import type { CharacterExpression } from '@buddy/shared';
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
  onTap?: () => void;
}

function Eyes({ expression }: { expression: CharacterExpression }) {
  if (expression === 'happy') {
    return (
      <>
        <path d="M 76 92 Q 86 80 96 92" fill="none" stroke="#1E293B" strokeWidth="5" strokeLinecap="round" />
        <path d="M 124 92 Q 134 80 144 92" fill="none" stroke="#1E293B" strokeWidth="5" strokeLinecap="round" />
      </>
    );
  }
  if (expression === 'sleepy') {
    return (
      <>
        <path d="M 76 94 Q 86 102 96 94" fill="none" stroke="#1E293B" strokeWidth="4.5" strokeLinecap="round" />
        <path d="M 124 94 Q 134 102 144 94" fill="none" stroke="#1E293B" strokeWidth="4.5" strokeLinecap="round" />
        <text x="158" y="64" fontSize="22" fontWeight="bold" fill="#64748B">Z</text>
        <text x="174" y="48" fontSize="16" fontWeight="bold" fill="#94A3B8">z</text>
      </>
    );
  }
  if (expression === 'surprised') {
    return (
      <>
        <circle cx="86" cy="90" r="11" fill="#FFFFFF" stroke="#1E293B" strokeWidth="3.5" />
        <circle cx="86" cy="90" r="4.5" fill="#1E293B" />
        <circle cx="134" cy="90" r="11" fill="#FFFFFF" stroke="#1E293B" strokeWidth="3.5" />
        <circle cx="134" cy="90" r="4.5" fill="#1E293B" />
      </>
    );
  }
  if (expression === 'thinking') {
    return (
      <>
        <circle cx="86" cy="88" r="8" fill="#1E293B" />
        <circle cx="89" cy="85" r="2.8" fill="#FFFFFF" />
        <circle cx="134" cy="88" r="8" fill="#1E293B" />
        <circle cx="137" cy="85" r="2.8" fill="#FFFFFF" />
        <circle cx="176" cy="54" r="6" fill="#CBD5E1" />
        <circle cx="188" cy="40" r="9" fill="#E2E8F0" />
      </>
    );
  }
  return (
    <>
      <circle cx="86" cy="90" r="8" fill="#1E293B" />
      <circle cx="89" cy="87" r="2.8" fill="#FFFFFF" />
      <circle cx="134" cy="90" r="8" fill="#1E293B" />
      <circle cx="137" cy="87" r="2.8" fill="#FFFFFF" />
    </>
  );
}

function Mouth({ expression }: { expression: CharacterExpression }) {
  if (expression === 'happy') {
    return <path d="M 88 128 Q 110 152 132 128" fill="#FB7185" stroke="#1E293B" strokeWidth="4" strokeLinecap="round" />;
  }
  if (expression === 'surprised') {
    return <ellipse cx="110" cy="136" rx="10" ry="13" fill="#FB7185" stroke="#1E293B" strokeWidth="4" />;
  }
  if (expression === 'comforting') {
    return <path d="M 94 132 Q 110 144 126 132" fill="none" stroke="#1E293B" strokeWidth="4.5" strokeLinecap="round" />;
  }
  if (expression === 'thinking') {
    return <path d="M 98 134 Q 112 130 124 136" fill="none" stroke="#1E293B" strokeWidth="4.5" strokeLinecap="round" />;
  }
  if (expression === 'sleepy') {
    return <ellipse cx="110" cy="134" rx="7" ry="6" fill="#FDA4AF" stroke="#1E293B" strokeWidth="3.5" />;
  }
  return <path d="M 94 130 Q 110 144 126 130" fill="none" stroke="#1E293B" strokeWidth="4.5" strokeLinecap="round" />;
}

export function CharacterAvatar({
  slug,
  name,
  expression,
  phase,
  themeColor,
  imageUrl,
  size = 'lg',
  onTap,
}: CharacterAvatarProps) {
  const isLg = size === 'lg';
  const isAnimated = size === 'lg' || size === 'md';
  const isSpeaking = phase === 'speaking';
  const isListening = phase === 'listening';
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [imageUrl]);

  const canRenderImage =
    !imgFailed &&
    Boolean(imageUrl) &&
    (imageUrl!.startsWith('/uploads/') || imageUrl!.startsWith('/avatars/'));

  const sizeClass =
    size === 'xs'
      ? 'h-11 w-11 shrink-0'
      : size === 'sm'
        ? 'h-14 w-14 shrink-0'
        : size === 'md'
          ? 'h-24 w-24 sm:h-28 sm:w-28 shrink-0'
          : 'h-32 w-32 sm:h-44 sm:w-44 md:h-52 md:w-52 shrink-0';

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
      {/* Listening / speaking ambient pulse ring */}
      {isLg && (isListening || isSpeaking) && (
        <span
          className="animate-buddy-ring absolute inset-1.5 rounded-full"
          style={{
            backgroundColor: isListening ? '#34D39944' : `${themeColor}33`,
          }}
        />
      )}

      <div
        className={cn(
          'relative flex h-full w-full items-center justify-center rounded-full shadow-lg transition-transform',
          isAnimated && (isSpeaking ? 'animate-buddy-speak' : 'animate-buddy-breathe'),
        )}
        style={{
          background: `radial-gradient(circle at 30% 25%, #FFFFFF 0%, ${themeColor}22 100%)`,
          border: `${size === 'xs' ? '2px' : '4px'} solid ${themeColor}55`,
        }}
      >
        {canRenderImage ? (
          <img
            src={imageUrl}
            alt={`${name}-${expression}`}
            className="h-[92%] w-[92%] rounded-full object-cover"
            onError={() => setImgFailed(true)}
          />
        ) : (
        <svg viewBox="0 0 220 220" className="h-[92%] w-[92%]">
          {slug === 'doraemon' && (
            <>
              {/* Blue robot cat head */}
              <circle cx="110" cy="112" r="78" fill="#3B9EFF" stroke="#1E293B" strokeWidth="4.5" />
              <ellipse cx="110" cy="126" rx="64" ry="56" fill="#FFFFFF" stroke="#1E293B" strokeWidth="3.5" />
              {/* Red nose & collar */}
              <circle cx="110" cy="108" r="10" fill="#EF4444" stroke="#1E293B" strokeWidth="3" />
              <circle cx="107" cy="105" r="3" fill="#FFFFFF" />
              <line x1="110" y1="118" x2="110" y2="132" stroke="#1E293B" strokeWidth="3.5" />
              {/* Whiskers */}
              <line x1="48" y1="106" x2="76" y2="112" stroke="#1E293B" strokeWidth="3" strokeLinecap="round" />
              <line x1="46" y1="120" x2="75" y2="120" stroke="#1E293B" strokeWidth="3" strokeLinecap="round" />
              <line x1="172" y1="106" x2="144" y2="112" stroke="#1E293B" strokeWidth="3" strokeLinecap="round" />
              <line x1="174" y1="120" x2="145" y2="120" stroke="#1E293B" strokeWidth="3" strokeLinecap="round" />
              {/* Golden bell */}
              <rect x="66" y="176" width="88" height="12" rx="6" fill="#EF4444" stroke="#1E293B" strokeWidth="3" />
              <circle cx="110" cy="186" r="12" fill="#FACC15" stroke="#1E293B" strokeWidth="3" />
              <Eyes expression={expression} />
              <Mouth expression={expression} />
            </>
          )}

          {slug === 'mike-fox' && (
            <>
              {/* Fox ears */}
              <polygon points="48,96 64,28 102,68" fill="#F28C38" stroke="#1E293B" strokeWidth="4.5" strokeLinejoin="round" />
              <polygon points="172,96 156,28 118,68" fill="#F28C38" stroke="#1E293B" strokeWidth="4.5" strokeLinejoin="round" />
              <polygon points="58,86 68,44 92,70" fill="#FDE68A" />
              <polygon points="162,86 152,44 128,70" fill="#FDE68A" />
              {/* Fox face */}
              <ellipse cx="110" cy="120" rx="74" ry="64" fill="#F28C38" stroke="#1E293B" strokeWidth="4.5" />
              <path d="M 42 128 Q 76 116 110 156 Q 144 116 178 128 Q 162 184 110 184 Q 58 184 42 128 Z" fill="#FFFBEB" />
              {/* Detective deerstalker cap accent */}
              <path d="M 68 62 Q 110 38 152 62 Z" fill="#2B4C7E" stroke="#1E293B" strokeWidth="3.5" />
              {/* Nose */}
              <polygon points="102,112 118,112 110,122" fill="#1E293B" />
              <Eyes expression={expression} />
              <Mouth expression={expression} />
            </>
          )}

          {slug !== 'doraemon' && slug !== 'mike-fox' && (
            <>
              {/* Ultraman silver & red heroic helmet */}
              <ellipse cx="110" cy="116" rx="70" ry="76" fill="#E2E8F0" stroke="#1E293B" strokeWidth="4.5" />
              <path d="M 110 34 L 122 86 L 98 86 Z" fill="#CBD5E1" stroke="#1E293B" strokeWidth="3.5" strokeLinejoin="round" />
              <path d="M 46 110 Q 52 54 110 46 Q 168 54 174 110 Q 152 84 110 84 Q 68 84 46 110 Z" fill="#E5484D" stroke="#1E293B" strokeWidth="3" />
              {/* Glowing golden eyes */}
              {expression === 'sleepy' ? (
                <>
                  <path d="M 72 104 Q 84 112 96 104" fill="none" stroke="#1E293B" strokeWidth="4.5" strokeLinecap="round" />
                  <path d="M 124 104 Q 136 112 148 104" fill="none" stroke="#1E293B" strokeWidth="4.5" strokeLinecap="round" />
                  <text x="158" y="64" fontSize="22" fontWeight="bold" fill="#64748B">Z</text>
                </>
              ) : (
                <>
                  <ellipse cx="82" cy="104" rx="18" ry="12" transform="rotate(-10 82 104)" fill="#FDE047" stroke="#1E293B" strokeWidth="3.5" />
                  <ellipse cx="138" cy="104" rx="18" ry="12" transform="rotate(10 138 104)" fill="#FDE047" stroke="#1E293B" strokeWidth="3.5" />
                </>
              )}
              {/* Color timer gem on chest hint */}
              <circle cx="110" cy="182" r="11" fill={expression === 'sleepy' ? '#F43F5E' : '#38BDF8'} stroke="#1E293B" strokeWidth="3" />
              <Mouth expression={expression} />
            </>
          )}
        </svg>
        )}
      </div>
    </div>
  );
}

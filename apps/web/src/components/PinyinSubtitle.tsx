import type { SubtitleMode } from '@buddy/shared';
import { pinyin } from 'pinyin-pro';
import { cn } from '@/lib/utils';

interface PinyinSubtitleProps {
  text: string;
  mode: SubtitleMode;
  compact?: boolean;
  align?: 'center' | 'left';
}

const CJK_RE = /[\u4e00-\u9fff]/;

export function PinyinSubtitle({
  text,
  mode,
  compact = false,
  align = 'center',
}: PinyinSubtitleProps) {
  if (mode === 'hidden' || !text.trim()) return null;

  const alignClass = align === 'left' ? 'text-left justify-start' : 'text-center justify-center';

  if (mode === 'hanzi') {
    return (
      <p
        className={cn(
          'font-bold tracking-wide text-slate-800 dark:text-slate-100 break-words',
          alignClass,
          compact
            ? 'text-sm leading-relaxed sm:text-base'
            : 'text-base leading-relaxed sm:text-xl sm:leading-relaxed',
        )}
      >
        {text}
      </p>
    );
  }

  // Split character by character and annotate CJK characters with tone pinyin via <ruby>
  const chars = Array.from(text);
  const pinyinList = pinyin(text, { type: 'array' });

  return (
    <p
      className={cn(
        'flex flex-wrap items-end font-bold text-slate-800 dark:text-slate-100 break-words',
        alignClass,
        compact
          ? 'gap-x-0.5 gap-y-1 text-sm leading-snug sm:text-base'
          : 'gap-x-0.5 gap-y-1.5 text-base leading-snug sm:text-xl sm:gap-y-2',
      )}
    >
      {chars.map((ch, idx) => {
        if (CJK_RE.test(ch)) {
          const py = pinyinList[idx] ?? '';
          return (
            <ruby key={`${idx}-${ch}`} className="mx-[1px]">
              {ch}
              <rp>(</rp>
              <rt>{py}</rt>
              <rp>)</rp>
            </ruby>
          );
        }
        return (
          <span key={`${idx}-${ch}`} className="mx-[1px]">
            {ch}
          </span>
        );
      })}
    </p>
  );
}

import { Fragment } from 'react';
import type { SubtitleMode } from '@buddy/shared';
import { pinyin } from 'pinyin-pro';
import { cn } from '@/lib/utils';

interface PinyinSubtitleProps {
  text: string;
  mode: SubtitleMode;
  compact?: boolean;
  align?: 'center' | 'left';
}

const CJK_RUN_RE = /([\u4e00-\u9fff]+)/g;
const CJK_TEST_RE = /[\u4e00-\u9fff]/;
const LATIN_START_RE = /^[A-Za-z0-9]/;
const LATIN_END_RE = /[A-Za-z0-9]$/;

interface SubtitleSegment {
  text: string;
  isCjk: boolean;
  gapBefore: boolean;
  gapAfter: boolean;
}

function tokenizeSubtitle(text: string): SubtitleSegment[] {
  const parts = text.split(CJK_RUN_RE).filter((part) => part.length > 0);
  return parts.map((part, idx) => {
    const isCjk = CJK_TEST_RE.test(part);
    const prev = idx > 0 ? (parts[idx - 1] ?? '') : '';
    const next = idx < parts.length - 1 ? (parts[idx + 1] ?? '') : '';
    return {
      text: part,
      isCjk,
      gapBefore: isCjk && LATIN_END_RE.test(prev),
      gapAfter: isCjk && LATIN_START_RE.test(next),
    };
  });
}

export function PinyinSubtitle({
  text,
  mode,
  compact = false,
  align = 'center',
}: PinyinSubtitleProps) {
  if (mode === 'hidden' || !text.trim()) return null;

  const alignClass = align === 'left' ? 'text-left' : 'text-center';
  const segments = tokenizeSubtitle(text);
  const hasCjk = segments.some((seg) => seg.isCjk);

  if (mode === 'hanzi' || !hasCjk) {
    return (
      <p
        className={cn(
          'whitespace-pre-wrap break-words font-semibold tracking-normal text-slate-800 dark:text-slate-100',
          alignClass,
          compact
            ? 'text-sm leading-relaxed sm:text-base'
            : 'text-base leading-relaxed sm:text-xl sm:leading-relaxed',
        )}
      >
        {!hasCjk
          ? text
          : segments.map((seg, idx) =>
              seg.gapBefore || seg.gapAfter ? (
                <span
                  key={idx}
                  className={cn(seg.gapBefore && 'ml-[0.18em]', seg.gapAfter && 'mr-[0.18em]')}
                >
                  {seg.text}
                </span>
              ) : (
                <Fragment key={idx}>{seg.text}</Fragment>
              ),
            )}
      </p>
    );
  }

  return (
    <p
      className={cn(
        'whitespace-pre-wrap break-words font-semibold tracking-normal text-slate-800 dark:text-slate-100',
        alignClass,
        compact
          ? 'text-sm leading-[2.1] sm:text-base'
          : 'text-base leading-[2.15] sm:text-xl sm:leading-[2.2]',
      )}
    >
      {segments.map((seg, segIdx) => {
        if (!seg.isCjk) {
          return <Fragment key={segIdx}>{seg.text}</Fragment>;
        }
        const chars = Array.from(seg.text);
        const pinyinList = pinyin(seg.text, { type: 'array' });
        return (
          <Fragment key={segIdx}>
            {chars.map((ch, charIdx) => {
              const py = pinyinList[charIdx] ?? '';
              const isFirst = charIdx === 0;
              const isLast = charIdx === chars.length - 1;
              return (
                <ruby
                  key={`${segIdx}-${charIdx}-${ch}`}
                  className={cn(
                    'mx-[1px]',
                    isFirst && seg.gapBefore && 'ml-[0.2em]',
                    isLast && seg.gapAfter && 'mr-[0.2em]',
                  )}
                >
                  {ch}
                  <rp>(</rp>
                  <rt>{py}</rt>
                  <rp>)</rp>
                </ruby>
              );
            })}
          </Fragment>
        );
      })}
    </p>
  );
}

import type { SubtitleMode } from '@buddy/shared';
import { pinyin } from 'pinyin-pro';

interface PinyinSubtitleProps {
  text: string;
  mode: SubtitleMode;
}

const CJK_RE = /[\u4e00-\u9fff]/;

export function PinyinSubtitle({ text, mode }: PinyinSubtitleProps) {
  if (mode === 'hidden' || !text.trim()) return null;

  if (mode === 'hanzi') {
    return (
      <p className="text-center text-2xl font-bold leading-relaxed tracking-wide text-slate-800 sm:text-3xl">
        {text}
      </p>
    );
  }

  // Split character by character and annotate CJK characters with tone pinyin via <ruby>
  const chars = Array.from(text);
  const pinyinList = pinyin(text, { type: 'array' });

  return (
    <p className="flex flex-wrap items-end justify-center gap-x-0.5 gap-y-2 text-center text-2xl font-bold leading-snug text-slate-800 sm:text-3xl">
      {chars.map((ch, idx) => {
        if (CJK_RE.test(ch)) {
          const py = pinyinList[idx] ?? '';
          return (
            <ruby key={`${idx}-${ch}`} className="mx-0.5">
              {ch}
              <rp>(</rp>
              <rt>{py}</rt>
              <rp>)</rp>
            </ruby>
          );
        }
        return (
          <span key={`${idx}-${ch}`} className="mx-0.5">
            {ch}
          </span>
        );
      })}
    </p>
  );
}

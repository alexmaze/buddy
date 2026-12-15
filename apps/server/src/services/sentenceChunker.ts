/**
 * Splits streaming LLM text deltas into natural Chinese/English sentences
 * so TTS can start synthesizing on the first clause (~1–1.5s latency).
 */
export class SentenceChunker {
  private buffer = '';
  private emittedFirst = false;

  push(delta: string): string[] {
    this.buffer += delta;
    const sentences: string[] = [];

    while (true) {
      // Always split on strong sentence terminators
      const hardMatch = this.buffer.match(/[。！？；\n!?]/);
      // For the very first chunk, also allow splitting on comma once the clause itself is >= 8 chars
      let splitEnd = -1;

      if (hardMatch && hardMatch.index !== undefined) {
        splitEnd = hardMatch.index + hardMatch[0].length;
      }

      // Allow splitting on comma/colon for ultra-low first-audio latency (>= 5 chars on first clause,
      // and >= 18 chars on subsequent long clauses so TTS starts speaking ASAP).
      const minSoftIdx = this.emittedFirst ? 17 : 4;
      const commaRegex = /[，、,：:]/g;
      let m: RegExpExecArray | null;
      while ((m = commaRegex.exec(this.buffer)) !== null) {
        if (m.index >= minSoftIdx) {
          const candidateEnd = m.index + m[0].length;
          if (splitEnd === -1 || candidateEnd < splitEnd) {
            splitEnd = candidateEnd;
          }
          break;
        }
      }

      if (splitEnd === -1) break;

      const piece = this.buffer.slice(0, splitEnd).trim();
      this.buffer = this.buffer.slice(splitEnd);

      if (piece.length > 0) {
        sentences.push(piece);
        this.emittedFirst = true;
      }
    }

    return sentences;
  }

  flush(): string | null {
    const rest = this.buffer.trim();
    this.buffer = '';
    return rest.length > 0 ? rest : null;
  }

  reset(): void {
    this.buffer = '';
    this.emittedFirst = false;
  }
}

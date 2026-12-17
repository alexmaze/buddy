export interface KeysetCursor {
  ts: string;
  id: string;
}

export function parseLimit(raw: unknown, defaultLimit: number, maxLimit: number): number {
  if (raw === undefined || raw === null || raw === '') return defaultLimit;
  const parsed = typeof raw === 'number' ? raw : Number.parseInt(String(raw), 10);
  if (!Number.isFinite(parsed) || parsed < 1) return defaultLimit;
  return Math.min(Math.floor(parsed), maxLimit);
}

export function encodeCursor(ts: string, id: string): string {
  return Buffer.from(JSON.stringify({ ts, id }), 'utf8').toString('base64url');
}

export function decodeCursor(raw: unknown): KeysetCursor | null {
  if (typeof raw !== 'string' || raw.trim().length === 0) return null;
  try {
    const json = Buffer.from(raw.trim(), 'base64url').toString('utf8');
    const parsed = JSON.parse(json) as { ts?: unknown; id?: unknown };
    if (typeof parsed.ts === 'string' && typeof parsed.id === 'string' && parsed.ts && parsed.id) {
      return { ts: parsed.ts, id: parsed.id };
    }
    return null;
  } catch {
    return null;
  }
}

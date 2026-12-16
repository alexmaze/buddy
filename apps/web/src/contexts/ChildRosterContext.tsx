import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import type { CharacterPublicDTO, ChildProfileDTO, SubtitleMode } from '@buddy/shared';
import { api } from '@/lib/api';

interface ChildRosterContextValue {
  child: ChildProfileDTO | null;
  characters: CharacterPublicDTO[];
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  updateSubtitleMode: (mode: SubtitleMode) => Promise<void>;
}

const ChildRosterContext = createContext<ChildRosterContextValue | null>(null);

export function ChildRosterProvider({ children }: { children: ReactNode }) {
  const [child, setChild] = useState<ChildProfileDTO | null>(null);
  const [characters, setCharacters] = useState<CharacterPublicDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setError(null);
    try {
      const { children: childList } = await api.getChildren();
      const firstChild = childList[0] ?? null;
      setChild(firstChild);
      if (firstChild) {
        const { characters: chars } = await api.getChildCharacters(firstChild.id);
        setCharacters(chars);
      } else {
        setCharacters([]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载伙伴信息失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const updateSubtitleMode = useCallback(
    async (mode: SubtitleMode) => {
      if (!child) return;
      setChild((prev) => (prev ? { ...prev, subtitleMode: mode } : prev));
      await api.updateSubtitleMode(child.id, mode).catch(() => {});
    },
    [child],
  );

  return (
    <ChildRosterContext.Provider
      value={{ child, characters, loading, error, refresh, updateSubtitleMode }}
    >
      {children}
    </ChildRosterContext.Provider>
  );
}

export function useChildRoster(): ChildRosterContextValue {
  const ctx = useContext(ChildRosterContext);
  if (!ctx) {
    throw new Error('useChildRoster must be used within ChildRosterProvider');
  }
  return ctx;
}

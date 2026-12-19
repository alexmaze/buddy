import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { CharacterPublicDTO, ChildProfileDTO, SubtitleMode } from '@buddy/shared';
import { api } from '@/lib/api';

const ACTIVE_CHILD_STORAGE_KEY = 'buddy_active_child_id';

function readStoredChildId(): string | null {
  try {
    return localStorage.getItem(ACTIVE_CHILD_STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeStoredChildId(childId: string | null): void {
  try {
    if (childId) {
      localStorage.setItem(ACTIVE_CHILD_STORAGE_KEY, childId);
    } else {
      localStorage.removeItem(ACTIVE_CHILD_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

interface ChildRosterContextValue {
  childrenList: ChildProfileDTO[];
  child: ChildProfileDTO | null;
  needsChildSelection: boolean;
  characters: CharacterPublicDTO[];
  loading: boolean;
  switchingChild: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  selectChild: (childId: string) => Promise<void>;
  updateSubtitleMode: (mode: SubtitleMode) => Promise<void>;
}

const ChildRosterContext = createContext<ChildRosterContextValue | null>(null);

export function ChildRosterProvider({ children }: { children: ReactNode }) {
  const [childrenList, setChildrenList] = useState<ChildProfileDTO[]>([]);
  const [child, setChild] = useState<ChildProfileDTO | null>(null);
  const [characters, setCharacters] = useState<CharacterPublicDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [switchingChild, setSwitchingChild] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestSeqRef = useRef(0);

  const loadCharactersForChild = useCallback(async (targetChild: ChildProfileDTO, seq: number) => {
    const { characters: chars } = await api.getChildCharacters(targetChild.id);
    if (seq !== requestSeqRef.current) return;
    setChild(targetChild);
    setCharacters(chars);
    writeStoredChildId(targetChild.id);
  }, []);

  const refresh = useCallback(async () => {
    const seq = ++requestSeqRef.current;
    setError(null);
    try {
      const { children: list } = await api.getChildren();
      if (seq !== requestSeqRef.current) return;
      setChildrenList(list);

      if (list.length === 0) {
        setChild(null);
        setCharacters([]);
        writeStoredChildId(null);
        return;
      }

      if (list.length === 1) {
        await loadCharactersForChild(list[0]!, seq);
        return;
      }

      // Multiple children: restore remembered child on this device if still valid
      const storedId = readStoredChildId();
      const matched = storedId ? list.find((c) => c.id === storedId) ?? null : null;
      if (matched) {
        await loadCharactersForChild(matched, seq);
      } else {
        setChild(null);
        setCharacters([]);
        writeStoredChildId(null);
      }
    } catch (err) {
      if (seq === requestSeqRef.current && err instanceof Error && err.message === 'CHILD_PIN_REQUIRED') {
        setChild(null);
        setCharacters([]);
        writeStoredChildId(null);
        return;
      }
      if (seq === requestSeqRef.current) {
        setError(err instanceof Error ? err.message : '加载伙伴信息失败');
      }
    } finally {
      if (seq === requestSeqRef.current) {
        setLoading(false);
        setSwitchingChild(false);
      }
    }
  }, [loadCharactersForChild]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const selectChild = useCallback(
    async (childId: string) => {
      const seq = ++requestSeqRef.current;
      setSwitchingChild(true);
      setError(null);
      try {
        let target = childrenList.find((c) => c.id === childId) ?? null;
        if (!target) {
          const { children: freshList } = await api.getChildren();
          if (seq !== requestSeqRef.current) return;
          setChildrenList(freshList);
          target = freshList.find((c) => c.id === childId) ?? null;
        }
        if (!target) {
          throw new Error('未找到该孩子档案');
        }
        await loadCharactersForChild(target, seq);
      } catch (err) {
        if (seq === requestSeqRef.current) {
          setError(err instanceof Error ? err.message : '切换孩子失败');
        }
      } finally {
        if (seq === requestSeqRef.current) {
          setLoading(false);
          setSwitchingChild(false);
        }
      }
    },
    [childrenList, loadCharactersForChild],
  );

  const updateSubtitleMode = useCallback(
    async (mode: SubtitleMode) => {
      if (!child) return;
      setChild((prev) => (prev ? { ...prev, subtitleMode: mode } : prev));
      setChildrenList((prev) =>
        prev.map((c) => (c.id === child.id ? { ...c, subtitleMode: mode } : c)),
      );
      await api.updateSubtitleMode(child.id, mode).catch(() => {});
    },
    [child],
  );

  const needsChildSelection = !loading && childrenList.length > 0 && child === null;

  return (
    <ChildRosterContext.Provider
      value={{
        childrenList,
        child,
        needsChildSelection,
        characters,
        loading,
        switchingChild,
        error,
        refresh,
        selectChild,
        updateSubtitleMode,
      }}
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

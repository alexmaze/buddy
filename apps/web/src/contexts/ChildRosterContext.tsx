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

  const loadCharactersForChild = useCallback(async (targetChild: ChildProfileDTO) => {
    const { characters: chars } = await api.getChildCharacters(targetChild.id);
    setChild(targetChild);
    setCharacters(chars);
    writeStoredChildId(targetChild.id);
  }, []);

  const refresh = useCallback(async () => {
    setError(null);
    try {
      const { children: list } = await api.getChildren();
      setChildrenList(list);

      if (list.length === 0) {
        setChild(null);
        setCharacters([]);
        writeStoredChildId(null);
        return;
      }

      if (list.length === 1) {
        await loadCharactersForChild(list[0]!);
        return;
      }

      // Multiple children: restore remembered child on this device if still valid
      const storedId = readStoredChildId();
      const matched = storedId ? list.find((c) => c.id === storedId) ?? null : null;
      if (matched) {
        await loadCharactersForChild(matched);
      } else {
        setChild(null);
        setCharacters([]);
        writeStoredChildId(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载伙伴信息失败');
    } finally {
      setLoading(false);
    }
  }, [loadCharactersForChild]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const selectChild = useCallback(
    async (childId: string) => {
      setSwitchingChild(true);
      setError(null);
      try {
        let target = childrenList.find((c) => c.id === childId) ?? null;
        if (!target) {
          const { children: freshList } = await api.getChildren();
          setChildrenList(freshList);
          target = freshList.find((c) => c.id === childId) ?? null;
        }
        if (!target) {
          throw new Error('未找到该孩子档案');
        }
        await loadCharactersForChild(target);
      } catch (err) {
        setError(err instanceof Error ? err.message : '切换孩子失败');
      } finally {
        setSwitchingChild(false);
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

  const needsChildSelection = !loading && childrenList.length > 1 && child === null;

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

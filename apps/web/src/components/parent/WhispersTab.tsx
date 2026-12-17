import { useCallback, useEffect, useRef, useState } from 'react';
import type { ParentCharacterDTO, WhisperScope, WhisperTaskDTO } from '@buddy/shared';
import { CheckCircle2, Clock, Loader2, MessageCircleHeart, Plus, Trash2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { api } from '@/lib/api';

interface WhispersTabProps {
  pinToken: string;
  childId: string;
  characters: ParentCharacterDTO[];
  refreshTrigger?: number;
}

export function WhispersTab({
  pinToken,
  childId,
  characters,
  refreshTrigger = 0,
}: WhispersTabProps) {
  const [activeWhispers, setActiveWhispers] = useState<WhisperTaskDTO[]>([]);
  const [activeHasMore, setActiveHasMore] = useState(false);
  const [activeNextCursor, setActiveNextCursor] = useState<string | null>(null);
  const [loadingMoreActive, setLoadingMoreActive] = useState(false);

  const [archivedWhispers, setArchivedWhispers] = useState<WhisperTaskDTO[]>([]);
  const [archivedHasMore, setArchivedHasMore] = useState(false);
  const [archivedNextCursor, setArchivedNextCursor] = useState<string | null>(null);
  const [loadingMoreArchived, setLoadingMoreArchived] = useState(false);

  const [scope, setScope] = useState<WhisperScope>('global');
  const [characterId, setCharacterId] = useState<string>('');
  const [goal, setGoal] = useState('');
  const [days, setDays] = useState<string>('7');
  const [submitting, setSubmitting] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const loadSeqRef = useRef(0);

  const loadWhispers = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    setLoadError(null);
    setActiveWhispers([]);
    setActiveHasMore(false);
    setActiveNextCursor(null);
    setArchivedWhispers([]);
    setArchivedHasMore(false);
    setArchivedNextCursor(null);
    try {
      const [activeRes, archivedRes] = await Promise.all([
        api.getWhispers(pinToken, childId, { status: 'active', limit: 20 }),
        api.getWhispers(pinToken, childId, { status: 'archived', limit: 10 }),
      ]);
      if (seq !== loadSeqRef.current) return;
      setActiveWhispers(activeRes.whispers);
      setActiveHasMore(activeRes.hasMore);
      setActiveNextCursor(activeRes.nextCursor);
      setArchivedWhispers(archivedRes.whispers);
      setArchivedHasMore(archivedRes.hasMore);
      setArchivedNextCursor(archivedRes.nextCursor);
    } catch (err) {
      if (seq === loadSeqRef.current) {
        setLoadError(err instanceof Error ? err.message : '加载悄悄话列表失败');
      }
    }
  }, [pinToken, childId]);

  useEffect(() => {
    void loadWhispers();
  }, [loadWhispers, refreshTrigger]);

  const handleLoadMoreActive = async () => {
    if (!activeHasMore || !activeNextCursor || loadingMoreActive) return;
    const seq = loadSeqRef.current;
    setLoadingMoreActive(true);
    setLoadError(null);
    try {
      const res = await api.getWhispers(pinToken, childId, {
        status: 'active',
        limit: 20,
        cursor: activeNextCursor,
      });
      if (seq !== loadSeqRef.current) return;
      setActiveWhispers((prev) => {
        const ids = new Set(prev.map((w) => w.id));
        return [...prev, ...res.whispers.filter((w) => !ids.has(w.id))];
      });
      setActiveHasMore(res.hasMore);
      setActiveNextCursor(res.nextCursor);
    } catch (err) {
      if (seq === loadSeqRef.current) {
        setLoadError(err instanceof Error ? err.message : '加载更多进行中任务失败');
      }
    } finally {
      if (seq === loadSeqRef.current) {
        setLoadingMoreActive(false);
      }
    }
  };

  const handleLoadMoreArchived = async () => {
    if (!archivedHasMore || !archivedNextCursor || loadingMoreArchived) return;
    const seq = loadSeqRef.current;
    setLoadingMoreArchived(true);
    setLoadError(null);
    try {
      const res = await api.getWhispers(pinToken, childId, {
        status: 'archived',
        limit: 10,
        cursor: archivedNextCursor,
      });
      if (seq !== loadSeqRef.current) return;
      setArchivedWhispers((prev) => {
        const ids = new Set(prev.map((w) => w.id));
        return [...prev, ...res.whispers.filter((w) => !ids.has(w.id))];
      });
      setArchivedHasMore(res.hasMore);
      setArchivedNextCursor(res.nextCursor);
    } catch (err) {
      if (seq === loadSeqRef.current) {
        setLoadError(err instanceof Error ? err.message : '加载更多已归档任务失败');
      }
    } finally {
      if (seq === loadSeqRef.current) {
        setLoadingMoreArchived(false);
      }
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!goal.trim()) return;
    setSubmitting(true);
    try {
      const numDays = Number(days);
      const expiresAt =
        numDays > 0 ? new Date(Date.now() + numDays * 86_400_000).toISOString() : null;
      await api.createWhisper(pinToken, {
        childId,
        scope,
        characterId: scope === 'character' ? characterId || characters[0]?.id || null : null,
        goal: goal.trim(),
        expiresAt,
      });
      setGoal('');
      await loadWhispers();
    } finally {
      setSubmitting(false);
    }
  };

  const handleArchive = async (id: string) => {
    await api.updateWhisper(pinToken, id, { status: 'completed' });
    await loadWhispers();
  };

  const handleReactivate = async (id: string) => {
    await api.updateWhisper(pinToken, id, { status: 'active' });
    await loadWhispers();
  };

  const handleDelete = async (id: string) => {
    await api.deleteWhisper(pinToken, id);
    await loadWhispers();
  };

  return (
    <div className="space-y-4">
      {loadError && (
        <div className="flex items-center justify-between gap-2 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-700 dark:border-rose-500/35 dark:bg-rose-500/15 dark:text-rose-300">
          <span>{loadError}</span>
          <Button type="button" variant="outline" size="sm" className="h-7 text-xs" onClick={() => void loadWhispers()}>
            重试
          </Button>
        </div>
      )}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <MessageCircleHeart className="h-5 w-5 text-rose-500 dark:text-rose-400" />
            新建悄悄话任务
          </CardTitle>
          <CardDescription>
            角色只会在自然契机下轻柔提及，绝不生硬说教；每次会话结束后自动追踪孩子反应，由您手动确认归档或到期结束。
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleCreate} className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant={scope === 'global' ? 'default' : 'outline'}
                onClick={() => setScope('global')}
              >
                全局悄悄话（所有角色留意）
              </Button>
              <Button
                type="button"
                size="sm"
                variant={scope === 'character' ? 'default' : 'outline'}
                onClick={() => {
                  setScope('character');
                  if (!characterId && characters[0]) setCharacterId(characters[0].id);
                }}
              >
                定向角色悄悄话
              </Button>
              {scope === 'character' && (
                <select
                  value={characterId}
                  onChange={(e) => setCharacterId(e.target.value)}
                  className="h-9 rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-800 dark:border-slate-700/80 dark:bg-slate-800/90 dark:text-slate-100"
                >
                  {characters.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              )}
              <div className="ml-auto flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                <Clock className="h-3.5 w-3.5" />
                有效期（天，0为长期）：
                <Input
                  type="number"
                  min={0}
                  max={90}
                  value={days}
                  onChange={(e) => setDays(e.target.value)}
                  className="h-8 w-16 text-center"
                />
              </div>
            </div>

            <div className="flex gap-2">
              <Input
                placeholder="例如：这周多鼓励他自己勇敢关灯睡觉，表扬他像小英雄一样..."
                value={goal}
                onChange={(e) => setGoal(e.target.value)}
                disabled={submitting}
              />
              <Button type="submit" disabled={submitting || !goal.trim()}>
                <Plus className="h-4 w-4" />
                添加
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">进行中的悄悄话（{activeWhispers.length}）</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {activeWhispers.length === 0 ? (
            <p className="py-4 text-center text-sm text-slate-400 dark:text-slate-500">
              当前没有进行中的悄悄话，可在上方新建或在「管理者 AI」里一句话安排。
            </p>
          ) : (
            activeWhispers.map((w) => (
              <div key={w.id} className="rounded-2xl border border-amber-200 bg-amber-50/40 p-4 dark:border-amber-500/30 dark:bg-amber-500/15">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <Badge variant={w.scope === 'global' ? 'secondary' : 'warm'}>
                        {w.scope === 'global' ? '全局' : `定向 · ${w.characterName ?? '角色'}`}
                      </Badge>
                      {w.expiresAt && (
                        <span className="text-xs text-slate-400">
                          有效期至 {w.expiresAt.slice(0, 10)}
                        </span>
                      )}
                    </div>
                    <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">{w.goal}</p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Button size="sm" variant="outline" onClick={() => void handleArchive(w.id)}>
                      <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                      确认归档
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-rose-500 dark:text-rose-400"
                      onClick={() => void handleDelete(w.id)}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </div>

                {w.progressLog.length > 0 && (
                  <div className="mt-3 space-y-1.5 border-t border-amber-200/70 pt-2.5 dark:border-amber-500/25">
                    <p className="text-xs font-semibold text-amber-800 dark:text-amber-300">异步复盘追踪记录：</p>
                    {w.progressLog.map((log, i) => (
                      <div key={i} className="rounded-xl bg-white px-3 py-1.5 text-xs text-slate-600 dark:bg-slate-800/80 dark:text-slate-300">
                        <span className="font-semibold text-slate-800 dark:text-slate-100">
                          [{log.date}] {log.characterName}：
                        </span>
                        {log.reaction}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))
          )}
          {activeHasMore && (
            <div className="flex justify-center pt-1">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="rounded-full"
                disabled={loadingMoreActive}
                onClick={() => void handleLoadMoreActive()}
              >
                {loadingMoreActive && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {loadingMoreActive ? '正在加载...' : '加载更多进行中任务'}
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      {archivedWhispers.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base text-slate-500 dark:text-slate-400">
              已归档 / 已到期（{archivedWhispers.length}
              {archivedHasMore ? '+' : ''}）
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {archivedWhispers.map((w) => (
              <div
                key={w.id}
                className="flex items-center justify-between gap-2 rounded-2xl border border-slate-100 bg-slate-50 px-4 py-3 text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-800/70 dark:text-slate-400"
              >
                <div>
                  <Badge variant="outline" className="mr-2 text-[11px]">
                    {w.status === 'completed' ? '已归档' : '已到期'}
                  </Badge>
                  {w.goal}
                </div>
                <div className="flex items-center gap-1.5">
                  <Button size="sm" variant="ghost" onClick={() => void handleReactivate(w.id)}>
                    重新启用
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-rose-500 dark:text-rose-400"
                    onClick={() => void handleDelete(w.id)}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            ))}
            {archivedHasMore && (
              <div className="flex justify-center pt-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="rounded-full"
                  disabled={loadingMoreArchived}
                  onClick={() => void handleLoadMoreArchived()}
                >
                  {loadingMoreArchived && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  {loadingMoreArchived ? '正在加载...' : '加载更多已归档任务'}
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}

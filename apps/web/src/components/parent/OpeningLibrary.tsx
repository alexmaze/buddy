import { useState } from 'react';
import type { OpeningReview, OpeningSettings } from '@buddy/shared';
import { ChevronDown, RefreshCw, MessagesSquare } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';

const controls: Array<[keyof OpeningSettings, string, string]> = [
  ['rotation', '动态选题', '按兴趣和近期展示记录选题，关闭后只用原版开场。'],
  ['continuation', '故事接续', '动态选题时，孩子明确约好下次继续的虚构故事可保留 7 天。'],
  ['generation', '后台写稿', '使用复盘模型，按用量计费。每个活跃伙伴每天最多 2 批，每批 5 条。'],
];

export function OpeningLibrary({ pinToken }: { pinToken: string }) {
  const [open, setOpen] = useState(false);
  const [library, setLibrary] = useState<OpeningReview>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<'pending' | 'approved'>('pending');
  async function load(update?: Parameters<typeof api.openings>[1]) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      setLibrary(await api.openings(pinToken, update));
    } catch (e) {
      setError(e instanceof Error ? e.message : '暂时无法更新，请刷新重试。');
    } finally {
      setBusy(false);
    }
  }
  const jobs = library?.jobs ?? [];
  const drafts = library?.drafts.filter((d) => d.status === tab) ?? [];
  return (
    <section className="rounded-3xl border border-slate-200 bg-white/70 p-4 text-sm text-slate-800 dark:border-slate-700 dark:bg-slate-900/50 dark:text-slate-100">
      <button
        type="button"
        className="flex w-full items-center gap-3 text-left"
        aria-expanded={open}
        onClick={() => {
          if (!open) void load();
          setOpen(!open);
        }}
      >
        <MessagesSquare className="size-5 shrink-0 text-teal-600" />
        <span className="grow font-bold">伙伴开场库</span>
        <span className="text-xs text-slate-500 dark:text-slate-400">选题设置与审核</span>
        <ChevronDown className={open ? 'size-4 rotate-180' : 'size-4'} />
      </button>
      {open && (
        <div className="mt-4 space-y-4" aria-busy={busy}>
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm">写稿只使用公共创意。请确认话题适龄、只靠说话就能玩，再通过审核。</p>
            <Button variant="outline" size="sm" disabled={busy} onClick={() => void load()}>
              <RefreshCw className={busy ? 'size-4 animate-spin' : 'size-4'} />
              刷新
            </Button>
          </div>
          {error && (
            <p role="alert" className="text-rose-600">
              {error}
            </p>
          )}
          {library && (
            <>
              <div className="grid gap-3 lg:grid-cols-3">
                {controls.map(([key, title, note]) => (
                  <label
                    key={key}
                    className="flex cursor-pointer items-start gap-2 rounded-2xl bg-slate-100/80 p-3 dark:bg-slate-800"
                  >
                    <input
                      type="checkbox"
                      className="mt-0.5 size-4 shrink-0 accent-teal-600"
                      checked={library.settings[key]}
                      disabled={busy}
                      onChange={(e) =>
                        void load({ settings: { ...library.settings, [key]: e.target.checked } })
                      }
                    />
                    <span>
                      <b>{title}</b>
                      <span className="mt-1 block text-xs leading-5 text-slate-600 dark:text-slate-300">
                        {note}
                      </span>
                    </span>
                  </label>
                ))}
              </div>
              <div className="flex gap-2">
                {(['pending', 'approved'] as const).map((status) => (
                  <Button
                    key={status}
                    size="sm"
                    aria-pressed={tab === status}
                    variant={tab === status ? 'default' : 'outline'}
                    onClick={() => setTab(status)}
                  >
                    {status === 'pending' ? '待审核' : '已通过'} ·{' '}
                    {library.drafts.filter((d) => d.status === status).length}
                  </Button>
                ))}
              </div>
              <div className="max-h-96 space-y-2 overflow-y-auto">
                {!drafts.length && (
                  <p className="py-4 text-center text-slate-500 dark:text-slate-400">
                    {tab === 'approved' ? '暂时没有通过审核的开场' : '暂无待审核的开场'}
                  </p>
                )}
                {drafts.map((d) => (
                  <article
                    key={d.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 p-3 dark:border-slate-700"
                  >
                    <div className="space-y-1">
                      <p className="font-bold">
                        {d.character} · {d.question}
                      </p>
                      <p>{d.opening}</p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">快捷回复「{d.reply}」</p>
                    </div>
                    <div className="flex gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        onClick={() => void load({ id: d.id, status: 'rejected' })}
                      >
                        {tab === 'pending' ? '舍弃' : '撤下'}
                      </Button>
                      {tab === 'pending' && (
                        <Button
                          size="sm"
                          disabled={busy}
                          onClick={() => void load({ id: d.id, status: 'approved' })}
                        >
                          通过
                        </Button>
                      )}
                    </div>
                  </article>
                ))}
              </div>
              {jobs.length > 0 && (
                <details className="text-xs leading-6 text-slate-500 dark:text-slate-400">
                  <summary className="cursor-pointer">最近写稿记录</summary>
                  {jobs.map((job, i) => (
                    <p key={i}>
                      {new Date(job.createdAt).toLocaleString()} · {job.character} ·{' '}
                      {job.status === 'done'
                        ? `入库 ${job.accepted} 条 · 输入 ${job.inputTokens ?? '未知'} · 输出 ${job.tokens || '未知'} tokens`
                        : job.status === 'running'
                          ? '正在写稿'
                          : '未完成'}
                    </p>
                  ))}
                </details>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}

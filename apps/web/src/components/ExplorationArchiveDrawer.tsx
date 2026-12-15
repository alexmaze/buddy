import { useEffect, useState } from 'react';
import type { CharacterArchiveDTO, ExplorationCardDTO } from '@buddy/shared';
import { BookOpen, Printer, Sparkles, Trash2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { api } from '@/lib/api';

interface ExplorationArchiveDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  childId: string;
  characterId: string;
  characterName: string;
}

const STAGE_LABEL: Record<string, string> = {
  first_meet: '初次见面',
  familiar: '熟悉伙伴',
  best_friend: '铁杆好友',
};

function printCardHtml(card: ExplorationCardDTO) {
  const win = window.open('', '_blank', 'width=860,height=720');
  if (!win) return;
  win.document.open();
  win.document.write(card.htmlContent);
  win.document.close();
  win.focus();
  setTimeout(() => {
    win.print();
  }, 350);
}

export function ExplorationArchiveDrawer({
  open,
  onOpenChange,
  childId,
  characterId,
  characterName,
}: ExplorationArchiveDrawerProps) {
  const [archive, setArchive] = useState<CharacterArchiveDTO | null>(null);
  const [loading, setLoading] = useState(false);
  const [selectedCard, setSelectedCard] = useState<ExplorationCardDTO | null>(null);

  const loadArchive = async () => {
    setLoading(true);
    try {
      const res = await api.getCharacterArchive(childId, characterId);
      setArchive(res.archive);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open && childId && characterId) {
      setSelectedCard(null);
      void loadArchive();
    }
  }, [open, childId, characterId]);

  const handleDelete = async (cardId: string) => {
    await api.deleteExplorationCard(childId, cardId);
    if (selectedCard?.id === cardId) setSelectedCard(null);
    await loadArchive();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl max-h-[86vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-xl">
            <BookOpen className="h-5 w-5 text-amber-500" />
            和「{characterName}」的探索档案
            {archive && (
              <Badge variant="secondary" className="ml-2 text-xs">
                {STAGE_LABEL[archive.relationshipStage] ?? '成长伙伴'}
              </Badge>
            )}
          </DialogTitle>
          <DialogDescription>
            这里收藏着你们一起画过的科学探索卡片和共同小回忆（其他伙伴看不到哦）。
          </DialogDescription>
        </DialogHeader>

        {loading && <p className="py-8 text-center text-sm text-slate-400">正在打开探索档案...</p>}

        {!loading && archive && selectedCard && (
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <Button variant="outline" size="sm" onClick={() => setSelectedCard(null)}>
                ← 返回卡片列表
              </Button>
              <div className="flex items-center gap-2">
                <Button size="sm" onClick={() => printCardHtml(selectedCard)}>
                  <Printer className="h-4 w-4" />
                  打印 / 导出 PDF
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-rose-500"
                  onClick={() => void handleDelete(selectedCard.id)}
                >
                  <Trash2 className="h-4 w-4" />
                  删除
                </Button>
              </div>
            </div>
            <div className="overflow-hidden rounded-2xl border border-amber-200 bg-[#FFFDF7]">
              <iframe
                title={selectedCard.title}
                sandbox="allow-scripts"
                srcDoc={selectedCard.htmlContent}
                className="h-[460px] w-full border-0"
              />
            </div>
          </div>
        )}

        {!loading && archive && !selectedCard && (
          <div className="space-y-6">
            {/* Saved Exploration Cards */}
            <div>
              <h4 className="mb-3 flex items-center gap-1.5 text-sm font-bold text-slate-700">
                <Sparkles className="h-4 w-4 text-amber-500" />
                今日探索卡片（{archive.cards.length}）
              </h4>
              {archive.cards.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-amber-200 bg-amber-50/40 p-6 text-center text-sm text-slate-500">
                  还没有收藏探索卡片哦～聊天时点击「画给我看」并收藏，就会出现在这里！
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {archive.cards.map((card) => (
                    <button
                      key={card.id}
                      type="button"
                      onClick={() => setSelectedCard(card)}
                      className="flex flex-col items-start rounded-2xl border border-amber-200 bg-amber-50/50 p-4 text-left transition-all hover:border-amber-400 hover:shadow-sm cursor-pointer"
                    >
                      <div className="flex w-full items-center justify-between gap-2">
                        <span className="font-bold text-slate-800">{card.title}</span>
                        <span className="text-xs text-slate-400">{card.createdAt.slice(0, 10)}</span>
                      </div>
                      <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-slate-600">
                        {card.summary}
                      </p>
                      {card.quizQuestion && (
                        <p className="mt-2 text-xs font-medium text-amber-700">
                          思考题：{card.quizQuestion}
                        </p>
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Shared Highlights & Promises */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="rounded-2xl bg-slate-50 p-4">
                <h4 className="mb-2 text-sm font-bold text-slate-700">共同小回忆</h4>
                {archive.highlights.length === 0 ? (
                  <p className="text-xs text-slate-400">多聊几次就会记下你们的精彩瞬间啦～</p>
                ) : (
                  <ul className="space-y-1.5 text-sm text-slate-700">
                    {archive.highlights.map((h, i) => (
                      <li key={i} className="rounded-xl bg-white px-3 py-2 shadow-2xs">
                        ✨ {h}
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="rounded-2xl bg-slate-50 p-4">
                <h4 className="mb-2 text-sm font-bold text-slate-700">一起探索过的主题 & 小约定</h4>
                {archive.exploredTopics.length === 0 && archive.promises.length === 0 ? (
                  <p className="text-xs text-slate-400">快来问问十万个为什么吧！</p>
                ) : (
                  <div className="space-y-2">
                    <div className="flex flex-wrap gap-1.5">
                      {archive.exploredTopics.map((t, i) => (
                        <Badge key={i} variant="secondary">
                          {t}
                        </Badge>
                      ))}
                    </div>
                    {archive.promises.map((p, i) => (
                      <p key={i} className="rounded-xl bg-white px-3 py-1.5 text-xs text-slate-600">
                        🤝 {p}
                      </p>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

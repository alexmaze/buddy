import { useEffect, useState, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { BookOpen, ChevronRight, Lock, Settings2 } from 'lucide-react';
import { getInvitation, type CharacterArchiveDTO, type CharacterPublicDTO } from '@buddy/shared';
import { useChildRoster } from '@/contexts/ChildRosterContext';
import { api } from '@/lib/api';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './ui/dialog';
import { ThemeSegmentedControl } from './ThemeToggle';
import { CharacterAvatar } from './CharacterAvatar';

export function sceneStyle(ch: CharacterPublicDTO) {
  const { scene } = getInvitation(ch.slug, ch.lore);
  const [top, tint, ink] = {
    cloud: ['#99d9ff', '#dff4ff', '#1465a3'],
    tracks: ['#ffca83', '#ffebcd', '#984412'],
    space: ['#b3b2f8', '#ece8ff', '#5941af'],
    custom: [ch.lore.themeColor, `${ch.lore.themeColor}28`, '#344567'],
  }[scene];
  return { '--top': top, '--tint': tint, '--ink': ink } as React.CSSProperties;
}

function BookSection({ ch, childId }: { ch: CharacterPublicDTO; childId: string }) {
  const navigate = useNavigate();
  const fromHub = useLocation().pathname === '/';
  const path = '/chat/' + encodeURIComponent(ch.slug);
  const [archive, setArchive] = useState<CharacterArchiveDTO>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    api
      .getCharacterArchive(childId, ch.id, { limit: 3 })
      .then(({ archive }) => {
        if (active) setArchive(archive);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [ch.id, childId]);
  return (
    <section className="archive-tile mb-3 p-2" style={sceneStyle(ch)}>
      <button
        type="button"
        onClick={() => navigate(path + '/archive', { state: { fromHub } })}
        className="flex w-full cursor-pointer items-center gap-3 rounded-2xl p-1 text-left font-bold"
      >
        <CharacterAvatar
          slug={ch.slug}
          name={ch.name}
          themeColor={ch.lore.themeColor}
          expression="idle"
          phase="idle"
          size="xs"
          imageUrl={ch.expressions.idle}
        />
        <span className="min-w-0 flex-1 truncate">{ch.name}</span>
        <span className="text-sm font-medium text-slate-500 dark:text-slate-300">
          {archive ? '全部作品 · ' + archive.cardsTotal : failed ? '打开重试' : '翻找中…'}
        </span>
        <ChevronRight size={17} />
      </button>
      {archive?.cards.map((card) => (
        <button
          key={card.id}
          type="button"
          className="mt-2 flex min-h-12 w-full cursor-pointer items-center gap-2 rounded-xl bg-white px-3 text-left dark:bg-slate-900"
          onClick={() => navigate(path + '?card=' + encodeURIComponent(card.id))}
        >
          <BookOpen size={17} className="shrink-0 text-amber-500" />
          <span className="flex-1 truncate">{card.title}</span>
          <span className="text-sm text-amber-800 dark:text-amber-300">接着聊</span>
        </button>
      ))}
    </section>
  );
}

export function PartnerTools({
  partner,
  children,
  onOpen,
}: {
  partner?: CharacterPublicDTO;
  children?: ReactNode;
  onOpen?: () => void;
}) {
  const [panel, setPanel] = useState<'book' | 'settings' | null>(null);
  const { child, characters } = useChildRoster();
  const navigate = useNavigate();
  const book = panel === 'book';
  return (
    <nav className="partner-tools">
      <button
        type="button"
        className="buddy-pill"
        onClick={() => {
          onOpen?.();
          setPanel('book');
        }}
      >
        <BookOpen className="text-amber-600" size={21} />
        探索册
      </button>
      <button
        type="button"
        className="buddy-pill icon-only"
        onClick={() => {
          onOpen?.();
          setPanel('settings');
        }}
        aria-label="偏好设置"
      >
        <Settings2 size={21} />
      </button>
      <Dialog
        open={panel !== null}
        onOpenChange={(open) => {
          if (!open) setPanel(null);
        }}
      >
        <DialogContent className="max-w-md rounded-[28px]">
          <DialogHeader>
            <DialogTitle>{book ? '我的探索册' : '偏好设置'}</DialogTitle>
            <DialogDescription>
              {book ? '点作品接着聊，点伙伴看全部作品和小回忆。' : '选一个你喜欢的方式吧。'}
            </DialogDescription>
          </DialogHeader>
          {book ? (
            child &&
            (partner ? [partner] : characters).map((ch) => (
              <BookSection key={child.id + ch.id} childId={child.id} ch={ch} />
            ))
          ) : (
            <div className="grid gap-4 text-sm font-semibold">
              {children}
              <div>
                外观主题
                <ThemeSegmentedControl className="mt-2 [&_button]:min-h-10" />
              </div>
              {!partner && (
                <button
                  type="button"
                  className="flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-xl bg-slate-100 dark:bg-slate-800"
                  onClick={() => navigate('/parent')}
                >
                  <Lock size={16} />
                  家长入口
                </button>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </nav>
  );
}

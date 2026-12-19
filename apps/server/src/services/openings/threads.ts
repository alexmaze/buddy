import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import type { BuddyDB } from '../../db/client.js';
import { charactersTable, type messagesTable, type sessionsTable } from '../../db/schema.js';
import { DAY, settings, version, type Offer } from './catalog.js';

function currentVersion(db: BuddyDB, character: string) {
  const ch = db.select().from(charactersTable).where(eq(charactersTable.id, character)).get();
  return ch?.isActive ? version(ch) : null;
}
type Source = Pick<typeof sessionsTable.$inferSelect, 'id' | 'childId' | 'characterId' | 'startedAt'>;
type Message = Pick<typeof messagesTable.$inferSelect, 'role' | 'content' | 'id' | 'suggested'>;
const consent = /(?:下次|明天|以后|改天).{0,6}(?:继续|接着|再讲|再编|再写)|(?:故事|探险).{0,4}下次再/u;
const decline =
  /(?:不想|别|不要|不用|不再|不必).{0,8}(?:继续|接着|再讲|再编|这个故事)|(?:故事|探险).{0,5}(?:结束|讲完)/u;
// Never put transcript fragments, model summaries or free-form names into an invitation.
// Keep only verified fictional motifs from a narrated turn before the child's request.
const motifs =
  /小狐狸|小兔子|小猫咪|小熊|小龙|小企鹅|恐龙|小恐龙|机器人|小松鼠|小蜗牛|鲸鱼|飞船|海盗船|小船|城堡|星球|森林|月亮|彩虹|魔法门|花园|小岛|小屋|灯塔|火车|钥匙|地图|宝箱|泡泡|纸飞机|宝石|羽毛|翅膀|魔法书|星星|积木|气球|贝壳|小鱼|小鸟|小狗|小兔|小猫|勇士|公主|大树|山洞|大海|海底|小河/gu;

export function rememberStory(db: BuddyDB, source: Source, messages: Message[]) {
  if (!settings(db).continuation) return;
  const { childId, characterId, id } = source;
  const users = messages.filter((m) => m.role === 'user' && !m.suggested);
  const latest = users.at(-1);
  if (!latest) return;
  if (users.some((m) => decline.test(m.content))) {
    db.run(
      sql`DELETE FROM opening_threads WHERE child_id=${childId} AND character_id=${characterId} AND created_at<=${Date.parse(source.startedAt)}`,
    );
    return;
  }
  if (!consent.test(latest.content) || /不|别|算了|取消|忘了|秘密/.test(latest.content)) return;
  const before = messages.slice(0, messages.indexOf(latest));
  if (
    !before.some(
      (m) =>
        m.role === 'user' &&
        !m.suggested &&
        /编[^。！？]{0,48}故事|讲[^。！？]{0,48}故事|故事接龙|童话|续写|接着讲故事/.test(m.content),
    )
  )
    return;
  if (
    messages.some((m) =>
      /家长|同学|老师|爸爸|妈妈|学校|欺负|受伤|真实经历|害怕|难过|秘密|住址|电话|隐私|作业/.test(m.content),
    )
  )
    return;
  const story = before.filter((m) => m.role === 'assistant').at(-1);
  if (!story || /故事讲完|故事结束|全剧终|全文完/.test(story.content)) return;
  const anchors = [...new Set(story.content.match(motifs) ?? [])].slice(-4);
  if (anchors.length < 2) return;
  const created = Date.parse(source.startedAt);
  const rev = currentVersion(db, characterId);
  if (!rev) return;
  db.run(sql`INSERT OR IGNORE INTO opening_threads(id,source,evidence,child_id,character_id,version,anchors,created_at,expires_at)
   VALUES(${randomUUID()},${id},${latest.id},${childId},${characterId},${rev},${anchors.join('、')},${created},${created + 7 * DAY})`);
  db.run(sql`DELETE FROM opening_threads WHERE child_id=${childId} AND character_id=${characterId} AND id NOT IN
    (SELECT id FROM opening_threads WHERE child_id=${childId} AND character_id=${characterId} AND closed=0 ORDER BY created_at DESC LIMIT 2)`);
}

export function storyOffer(
  db: BuddyDB,
  child: string,
  character: string,
  exposure?: string,
): Offer | undefined {
  const thread = db.get<{
    id: string;
  }>(sql`SELECT t.id FROM opening_threads t JOIN sessions s ON s.id=t.source
    WHERE t.version=${currentVersion(db, character)} AND t.child_id=${child} AND t.character_id=${character} AND t.closed=0 AND t.expires_at>${Date.now()}
    AND (t.offered_to IS NULL OR t.offered_to=${exposure ?? null}) AND s.safety_level='normal' AND s.status='summarized'
    AND NOT EXISTS(SELECT 1 FROM safety_alerts WHERE session_id=s.id) ORDER BY t.created_at DESC LIMIT 1`);
  if (!thread) return;
  return {
    id: 'thread-' + thread.id,
    threadId: thread.id,
    scene: 'custom',
    topic: 'thread',
    angle: thread.id,
    activity: '接着讲',
    question: '有个故事可以接着讲',
    action: '一起看看',
    title: '故事小剧场',
    opening: '想接着编上次的故事，还是换个新的？',
    reply: '接着讲故事吧！',
    match: /(?!)/,
  };
}

export function storyContext(
  db: BuddyDB,
  child: string,
  character: string,
  exposure: string,
  threadId: string,
  text: string,
) {
  const flags = settings(db);
  if (
    !flags.rotation ||
    !flags.continuation ||
    decline.test(text) ||
    /不|别|换|新故事|算了/.test(text) ||
    !/^(?:好[的呀啊]?|我想|我们|请你|那)?[，, ]*(?:继续|接着|续写|接下去)(?:讲|编|说|听|写)?(?:上次的|这个|那个)?(?:故事|童话)?[了吧呀啊啦呢！。，？!? ]*$/u.test(
      text,
    )
  )
    return;
  const row = db.get<{ anchors: string }>(sql`SELECT t.anchors FROM opening_threads t
    JOIN sessions s ON s.id=t.source JOIN messages m ON m.id=t.evidence AND m.session_id=s.id
    WHERE t.version=${currentVersion(db, character)} AND t.id=${threadId} AND t.offered_to=${exposure} AND t.closed=0 AND t.expires_at>${Date.now()}
      AND t.child_id=${child} AND t.character_id=${character} AND s.child_id=t.child_id AND s.character_id=t.character_id
      AND m.role='user' AND m.suggested=0 AND s.status='summarized' AND s.safety_level='normal'
      AND NOT EXISTS(SELECT 1 FROM safety_alerts WHERE session_id=s.id)
      AND NOT EXISTS(SELECT 1 FROM messages WHERE session_id=s.id AND safety_state IS NOT NULL)`);
  if (row)
    return (
      '孩子选择续编。上次虚构故事中可确认的元素只有“' +
      row.anchors +
      '”。从这些元素接着编一小段新的情节，不复述旧对话，不杜撰曾经发生的事。'
    );
}

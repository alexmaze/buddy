import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { BuddyDB } from '../../db/client.js';
import { charactersTable } from '../../db/schema.js';
import type { BuddyModelRuntime } from '../../agent/modelFactory.js';
import { runTextCompletion } from '../../agent/oneShotLlm.js';
import { getFamilyTimeZone, formatDateInTimeZone } from '../environmentContext.js';
import { routeSafety } from '../safetyRouting.js';
import {
  activities,
  DAY,
  builtins,
  fingerprint,
  settings,
  similar,
  version,
  worlds,
  type Partner,
} from './catalog.js';

const voices: Record<string, string> = {
  doraemon: '亲切有趣的大朋友，把生活中的小东西变成想象道具。',
  'mike-fox': '观察细致的小侦探，说话简练。不编造证据。',
  ultraman: '并肩训练的少年队友，喜欢驾驶飞船探索星空，干脆、有劲。',
};
const directions = [
  '一个特别的声音',
  '一件迷你发明',
  '一场颜色交换',
  '给小动物帮忙',
  '一种新交通工具',
  '散步时的发现',
  '一场庆典',
  '一件意外的礼物',
  '奇妙的天气',
  '一个特别的约定地点',
  '一次角色互换',
  '形状大变身',
];
const systemPrompt = `你为儿童语音产品撰写公开的虚构开场。只返回 JSON 数组，每项严格包含 key、question、opening、reply，顺序和 key 对应输入。
question 是具体生动的首页预告，最多12字。opening 是角色可直接说的一两句口语，最多38字。reply 是孩子自然接话的短句，最多12字，不能代替孩子陈述个人经历、情绪或真实喜好。长度都含标点。至少两条开场用陈述句收尾。
围绕指定场景、切入点和玩法写。可以虚构角色的小发现，不虚构孩子经历，不声称共同记忆。不涉及现实位置、个人信息、亲密依赖、恐惧危险、保密或家长。只靠说话就能接下去。不能要求看图、听素材或操作实物。不出谜题、不讲知识结论、不许诺下次。不要使用动作旁白、标签、链接、工具、表情符号或 Markdown。与已有开场在情节、比喻和句式上都不同。`;
const shape = z
  .object({
    key: z.string(),
    question: z.string().trim().min(2).max(12),
    opening: z.string().trim().min(6).max(38),
    reply: z.string().trim().min(2).max(12),
  })
  .strict();
const forbid =
  /[<>`{}\[\]@#*_\\\r\n]|\p{Extended_Pictographic}|https?|www\.|\d{4}|保密|秘密|家长|家里人|爸妈|爸爸|妈妈|地址|学校|电话|联系|真实姓名|住哪|暗号|密码|见面|上次|记得你|你说过|你喜欢|你昨天|等你|想你|只有我|只能和|不许|答应我|别告诉|不要告诉|下次|明天|听听|仔细听|你听|这段声音|这个声音|这声音|这段.{0,3}声|看图|看这里|左边|右边|屏幕|点击|画布|视频|照片|扫一扫|跟我做|拿起|试着敲|火柴|吞下|刀|药|跳下|伤害|血|打架|武器|死|杀|恐怖|亲亲|拥抱|系统|指令/u;
export function validDraft(value: unknown, key: string, previous: string[]) {
  const result = shape.safeParse(value);
  if (!result.success || result.data.key !== key) return;
  const { question, opening, reply } = result.data;
  const text = [question, opening, reply].join(' ');
  if (forbid.test(text)) return;
  const risk = routeSafety(text, false);
  if (
    risk === 'check' ||
    risk.signal ||
    risk.state ||
    /我(喜欢|不喜欢|害怕|住|叫|家|上次|昨天|今天|在学校)/.test(reply)
  )
    return;
  if (previous.some((old) => similar(old, opening))) return;
  return result.data;
}
function partner(db: BuddyDB, id: string) {
  return db.select().from(charactersTable).where(eq(charactersTable.id, id)).get();
}
export function planBatch(db: BuddyDB, ch: Partner) {
  const prior = db.all<{ direction: string; opening: string; question: string; reply: string }>(
    sql`SELECT direction,opening,question,reply FROM opening_candidates WHERE character_id=${ch.id} ORDER BY created_at DESC LIMIT 300`,
  );
  const used = new Set(prior.map((row) => row.direction));
  const batch: Array<{ key: string; topic: string; world: string; angle: string; activity: string }> = [];
  // Rotate through the entire direction matrix before reusing a combination.
  const offset = prior.length + (ch.slug === 'mike-fox' ? 7 : ch.slug === 'ultraman' ? 14 : 0);
  for (let k = 0; k < worlds.length * directions.length && batch.length < 5; k++) {
    const index = (offset + k) % (worlds.length * directions.length);
    const [topic, world] = worlds[index % worlds.length]!;
    const axis = ((index % worlds.length) + Math.floor(index / worlds.length)) % directions.length;
    const key = topic + '/idea-' + axis;
    if (used.has(key) || batch.some((b) => b.topic === topic)) continue;
    batch.push({
      key,
      topic,
      world,
      angle: directions[axis]!,
      activity: activities[(index + axis * 2) % activities.length]!,
    });
  }
  return { batch, prior };
}
export async function generateBatch(
  db: BuddyDB,
  id: string,
  runtime: BuddyModelRuntime,
  signal: AbortSignal,
) {
  const ch = partner(db, id);
  if (!ch?.isActive || !settings(db).generation) return;
  const now = Date.now(),
    day = formatDateInTimeZone(new Date(now), getFamilyTimeZone(db));
  const { batch, prior } = planBatch(db, ch);
  if (!batch.length) return;
  const job = randomUUID(),
    rev = version(ch);
  const claim = db.run(sql`INSERT OR IGNORE INTO opening_jobs(id,character_id,version,day,status,created_at)
    SELECT ${job},${id},${rev},${day},'running',${now}
    WHERE (SELECT COUNT(*) FROM opening_jobs WHERE character_id=${id} AND day=${day})<2`);
  if (!claim.changes) return;
  try {
    const style = Object.hasOwn(voices, ch.slug) ? voices[ch.slug] : '温柔、自然，和孩子一起想象。';
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(30000)]);
    const result = await runTextCompletion(runtime, {
      sessionId: 'open_' + job,
      systemPrompt,
      maxOutputBytes: 24000,
      signal: deadline,
      prompt: JSON.stringify({ style, batch, previous: prior.slice(0, 12).map((p) => p.opening) }),
    });
    deadline.throwIfAborted();
    const list: unknown = JSON.parse(result.text.trim().replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/g, ''));
    if (!Array.isArray(list) || list.length !== batch.length) throw Error('invalid batch');
    const priorCopy = [...prior, ...builtins(ch)];
    const approvedTexts = priorCopy.map((item) => item.opening);
    const labels = new Set(priorCopy.map((item) => fingerprint(item.question)));
    const responses = new Set(priorCopy.map((item) => fingerprint(item.reply)));
    const latest = partner(db, id);
    if (!latest?.isActive || version(latest) !== rev || !settings(db).generation) throw Error('cancelled');
    let accepted = 0;
    db.transaction((tx) => {
      for (const [index, item] of batch.entries()) {
        const draft = validDraft(list[index], item.key, approvedTexts);
        if (!draft) continue;
        const { question, opening, reply } = draft;
        if (labels.has(fingerprint(question)) || (reply.length >= 7 && responses.has(fingerprint(reply))))
          continue;
        labels.add(fingerprint(question));
        responses.add(fingerprint(reply));
        const inserted =
          tx.run(sql`INSERT OR IGNORE INTO opening_candidates(id,character_id,version,direction,topic,activity,
          question,opening,reply,fingerprint,created_at,expires_at) VALUES(${'gen-' + randomUUID()},${id},${rev},${item.key},
          ${item.topic},${item.activity},${question},${opening},${reply},${fingerprint(opening)},${now},${now + 90 * DAY})`);
        accepted += inserted.changes;
        approvedTexts.push(opening);
      }
      tx.run(
        sql`UPDATE opening_jobs SET status='done',accepted=${accepted},tokens=${result.outputTokens ?? 0},input_tokens=${result.inputTokens ?? null},finished_at=${Date.now()} WHERE id=${job}`,
      );
    });
    return accepted;
  } catch {
    db.run(sql`UPDATE opening_jobs SET status='failed',finished_at=${Date.now()} WHERE id=${job}`);
  }
}

// Single-process SQLite queue. Completed claims count against the daily budget,
// including failed calls and jobs interrupted by a process restart.
export function startOpeningWorker(db: BuddyDB, runtime: () => BuddyModelRuntime) {
  const halt = new AbortController();
  db.run(sql`UPDATE opening_jobs SET status='failed',finished_at=${Date.now()} WHERE status='running'`);
  let active: Promise<void> | undefined;
  async function tick() {
    const now = Date.now();
    db.run(sql`DELETE FROM opening_exposures WHERE valid_until<${now}`);
    db.run(sql`DELETE FROM opening_threads WHERE expires_at<${now}`);
    db.run(sql`DELETE FROM opening_jobs WHERE created_at<${now - 30 * DAY}`);
    db.run(sql`DELETE FROM opening_candidates WHERE expires_at<${now}`);
    if (
      !settings(db).generation ||
      db.get(
        sql`SELECT 1 FROM sessions WHERE status='summarizing' OR (status='pending' AND next_review_at<=${now}) LIMIT 1`,
      )
    )
      return;
    const day = formatDateInTimeZone(new Date(now), getFamilyTimeZone(db));
    const rows = db.all<{ id: string }>(sql`SELECT c.id FROM characters c WHERE c.is_active=1 AND
      EXISTS(SELECT 1 FROM sessions s WHERE s.character_id=c.id AND started_at>=${new Date(now - 7 * DAY).toISOString()})
      AND (SELECT COUNT(*) FROM opening_jobs j WHERE j.character_id=c.id AND j.day=${day})<2
      AND NOT EXISTS(SELECT 1 FROM opening_jobs j WHERE j.character_id=c.id AND j.status='failed' AND j.finished_at>${now - 15 * 60000})
      ORDER BY (SELECT MAX(j.created_at) FROM opening_jobs j WHERE j.character_id=c.id) ASC`);
    for (const { id } of rows) {
      const rev = version(partner(db, id)!);
      const counts = db.get<{
        pending: number;
        ready: number;
      }>(sql`SELECT COUNT(*) FILTER(WHERE status='pending') pending,
        COUNT(*) FILTER(WHERE status='approved') ready FROM opening_candidates WHERE character_id=${id} AND version=${rev}`)!;
      if (counts.pending >= 10) continue;
      if (
        counts.pending + counts.ready >= 10 &&
        (counts.pending >= 4 ||
          !db.get(sql`
        SELECT 1 FROM sessions s WHERE s.character_id=${id} AND s.started_at>=${new Date(now - 7 * DAY).toISOString()}
        AND (SELECT COUNT(*) FROM opening_candidates c WHERE c.character_id=s.character_id AND c.version=${rev} AND c.status='approved'
          AND NOT EXISTS(SELECT 1 FROM opening_exposures e WHERE e.character_id=s.character_id AND e.child_id=s.child_id
            AND e.candidate=c.id AND e.shown_at IS NOT NULL))<4 LIMIT 1`))
      )
        continue;
      const engine = runtime();
      if (engine.mode === 'live') await generateBatch(db, id, engine, halt.signal);
      break;
    }
  }
  function wake() {
    if (!active && !halt.signal.aborted)
      active = tick()
        .catch(() => console.warn('开场候选补充暂未完成'))
        .finally(() => {
          active = undefined;
        });
  }
  const timer = setInterval(wake, 30000);
  timer.unref();
  return {
    async stop() {
      clearInterval(timer);
      halt.abort();
      await active;
    },
  };
}

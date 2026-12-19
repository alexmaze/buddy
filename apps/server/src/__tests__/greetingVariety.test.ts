import { afterEach, describe, expect, it } from 'vitest';
import type { WsServerEvent } from '@buddy/shared';
import { createApp, type BuddyAppContext } from '../app.js';
import type { AppConfig } from '../config.js';
import { eq } from 'drizzle-orm';
import { charactersTable, childCharacterRelationsTable } from '../db/schema.js';
import { VoiceSessionController } from '../services/voiceSessionController.js';
import {
  collectGreetingHints,
  getOrCreateRelation,
  pickGreetingHint,
  rotateTodayStatusForSession,
} from '../services/memoryService.js';
import { parseCharacterDraft } from '../services/characterGenerator.js';
import { seedDatabase } from '../db/seed.js';
import { buildCompanionSystemPrompt } from '../services/promptBuilder.js';
import { MockAsrProvider, MockTtsProvider } from '../voice/mock/mockVoiceProviders.js';

function makeTestConfig(): AppConfig {
  return {
    port: 0,
    host: '127.0.0.1',
    nodeEnv: 'test',
    databasePath: ':memory:',
    uploadsDir: '/tmp/buddy-test-uploads',
    familyAccessPassword: 'test-family-pass',
    parentPin: '4321',
    sessionSecret: 'test-session-secret-key',
    volcArkApiKey: '',
    volcArkBaseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    volcArkModelId: 'doubao-seed-test',
    volcSpeechApiKey: '',
    volcAsrResourceId: 'volc.seedasr.sauc.duration',
    volcTtsBaseUrl: 'https://voice.cn-beijing.volces.com/api/v3',
    volcTtsModelId: 'doubao-seed-tts-3.0',
  };
}

describe('greeting variety', () => {
  const contexts: BuddyAppContext[] = [];

  afterEach(async () => {
    while (contexts.length > 0) {
      const ctx = contexts.pop();
      if (ctx) await ctx.app.close();
    }
  });

  it('merges legacy greetingHint with the greetingHints pool and de-duplicates', () => {
    expect(
      collectGreetingHints({
        greetingHint: '状态A',
        greetingHints: ['状态B', '状态A', '  ', '状态C'],
      }),
    ).toEqual(['状态A', '状态B', '状态C']);
    expect(collectGreetingHints({ greetingHint: '只有一条' })).toEqual(['只有一条']);
  });

  it('picks different hints for different sessions on the same day, deterministically', () => {
    const pool = ['一', '二', '三', '四', '五', '六'];
    const first = pickGreetingHint(pool, 'char_doraemon', '2026-12-18', 'sess_a');
    const again = pickGreetingHint(pool, 'char_doraemon', '2026-12-18', 'sess_a');
    const other = pickGreetingHint(pool, 'char_doraemon', '2026-12-18', 'sess_b');
    expect(first).toBe(again);
    expect(pool).toContain(first);
    expect(pool).toContain(other);

    const picked = new Set(
      Array.from({ length: 40 }, (_, i) =>
        pickGreetingHint(pool, 'char_doraemon', '2026-12-18', `sess_${i}`),
      ),
    );
    expect(picked.size).toBeGreaterThan(1);
  });

  it('rotates todayStatus per session and drops it from the prompt after the first reply', async () => {
    const ctx = await createApp({ config: makeTestConfig(), forceMockAi: true });
    contexts.push(ctx);
    const db = ctx.dbHandle.db;

    const dora = db
      .select()
      .from(charactersTable)
      .where(eq(charactersTable.slug, 'doraemon'))
      .get()!;
    const pool = collectGreetingHints(JSON.parse(dora.loreJson));
    expect(pool.length).toBeGreaterThanOrEqual(6);

    const first = rotateTodayStatusForSession(db, 'child_dabao', 'char_doraemon', pool, 'sess_1');
    const second = rotateTodayStatusForSession(db, 'child_dabao', 'char_doraemon', pool, 'sess_2');
    const third = rotateTodayStatusForSession(db, 'child_dabao', 'char_doraemon', pool, 'sess_3');
    const picked = new Set([first, second, third]);
    expect(picked.size).toBeGreaterThan(1);
    expect(pool).toContain(first);

    const events: WsServerEvent[] = [];
    const controller = new VoiceSessionController({
      db,
      runtime: ctx.aiRuntime,
      voiceProviders: { asr: new MockAsrProvider(), tts: new MockTtsProvider() },
      sendEvent: (ev) => events.push(ev),
      logger: { info() {}, warn() {}, error() {} },
    });

    await controller.startSession('child_dabao', 'char_doraemon');
    const ready = events.find((e) => e.type === 'session.ready');
    expect(ready?.type === 'session.ready' && ready.greeting).not.toContain('四维口袋');
    const rel = db
      .select()
      .from(childCharacterRelationsTable)
      .where(
        eq(
          childCharacterRelationsTable.characterId,
          'char_doraemon',
        ),
      )
      .get()!;
    expect(rel.todayStatus).toBeTruthy();

    const promptBefore = controller.debugSystemPrompt;
    expect(promptBefore).toContain('今日小状态');
    expect(promptBefore).toContain(rel.todayStatus!);
    await controller.handleTextInput('你好呀');
    const promptAfter = controller.debugSystemPrompt;
    expect(promptAfter).not.toContain(rel.todayStatus!);
    expect(promptAfter).not.toContain('今日小状态（');
  });

  it('prompt only allows todayStatus in the first reply and adds anti-repetition rules', () => {
    const base = {
      characterName: '测试角色',
      lore: {
        identity: '测试身份',
        personality: [],
        hobbies: [],
        quirks: [],
        catchphrases: [],
        speakingStyle: '自然',
        favoriteTopics: [],
        themeColor: '#3B9EFF',
        accentColor: '#FFD166',
        greetingHint: '',
      },
      peerRelations: [],
      hasMet: true,
      relationshipStage: 'familiar' as const,
      childPreferredName: '乐乐',
      memory: {
        likes: [],
        dislikes: [],
        insideJokes: [],
        promises: [],
        exploredTopics: [],
        recentHighlights: [],
      },
      bedtimeWrapup: false,
      dailyLimitWrapup: false,
    };
    const withStatus = buildCompanionSystemPrompt({ ...base, todayStatus: '刚擦亮一块化石' });
    expect(withStatus).toContain('只能在本次会话的第一条回复里');
    expect(withStatus).toContain('反重复');
    expect(withStatus).toContain('同一句口头禅最多出现一次');
    const withoutStatus = buildCompanionSystemPrompt({ ...base, todayStatus: null });
    expect(withoutStatus).not.toContain('刚擦亮一块化石');
    expect(withoutStatus).not.toContain('今日小状态（');
  });

  it('keeps greetingHint populated when AI draft returns only greetingHints', () => {
    const parsed = parseCharacterDraft(
      JSON.stringify({
        name: '星际领航员',
        lore: {
          identity: '领航员',
          greetingHints: ['刚校准完量子罗盘', '正在看星图'],
        },
      }),
    );
    expect(parsed).not.toBeNull();
    expect(parsed!.draft.lore.greetingHint).toBe('刚校准完量子罗盘');
    expect(parsed!.draft.lore.greetingHints).toEqual(['刚校准完量子罗盘', '正在看星图']);
  });

  it('upgrades untouched and workshop-split defaults without changing custom fields on restart', async () => {
    const config = makeTestConfig();
    const ctx = await createApp({ config, forceMockAi: true });
    contexts.push(ctx);
    const db = ctx.dbHandle.db;
    const read = (slug: string) =>
      JSON.parse(db.select().from(charactersTable).where(eq(charactersTable.slug, slug)).get()!.loreJson);
    const save = (slug: string, lore: object) => db.update(charactersTable)
      .set({ loreJson: JSON.stringify(lore) }).where(eq(charactersTable.slug, slug)).run();
    const dora = read('doraemon');
    const mike = read('mike-fox');
    const zero = read('ultraman');
    save('doraemon', {
      ...dora,
      appearancePrompt: '哆啦A梦',
      catchphrases: ['交给我吧！', '呼呼', '让我想想口袋里有什么好点子~', '先吃块铜锣烧冷静一下嘛'],
      speakingStyle: '保留家庭自定义风格',
    });
    save('mike-fox', {
      ...mike,
      appearancePrompt: undefined,
      personality: ['机智冷静', '风度翩翩', '好奇心极强', '善于苏格拉底式启发追问'],
      catchphrases: ['真相只有一个', '科学会告诉我们答案！', '自定义的下一句'],
    });
    save('ultraman', {
      ...zero,
      appearancePrompt: '自定义的宇宙战士',
      quirks: ['收工后不把双刀擦到能照出星星反光', '绝不肯归鞘', '嘴上总说“这点事我一个人就行”',
        '其实每次都偷偷放慢脚步等同伴跟上', '想事情时会用指尖敲头镖', '敲出“叮叮”的节奏'],
      catchphrases: ['哼', '交给我吧！', '别低头', '抬头看星星！', '再来一次——这次一定行！'],
      favoriteTopics: ['宇宙与星空的秘密', '锻炼身体与格斗技巧', '勇气', '失败与再站起来的故事', '伙伴之间如何互相托底'],
    });
    for (let restart = 0; restart < 2; restart++) {
      seedDatabase(db, config);
      expect(read('doraemon')).toEqual({ ...dora, speakingStyle: '保留家庭自定义风格' });
      expect(read('mike-fox')).toEqual({
        ...mike, catchphrases: ['真相只有一个', '科学会告诉我们答案！', '自定义的下一句'],
      });
      expect(read('ultraman')).toEqual({ ...zero, appearancePrompt: '自定义的宇宙战士' });
    }
  });

  it('preserves an explicitly emptied greetingHints array during seed backfill and refreshes stale legacy status', async () => {
    const config = makeTestConfig();
    const ctx = await createApp({ config, forceMockAi: true });
    contexts.push(ctx);
    const db = ctx.dbHandle.db;

    const dora = db
      .select()
      .from(charactersTable)
      .where(eq(charactersTable.slug, 'doraemon'))
      .get()!;
    const clearedLore = { ...JSON.parse(dora.loreJson), greetingHints: [] };
    db.update(charactersTable)
      .set({ loreJson: JSON.stringify(clearedLore) })
      .where(eq(charactersTable.id, dora.id))
      .run();

    seedDatabase(db, config);

    const afterSeed = db
      .select()
      .from(charactersTable)
      .where(eq(charactersTable.id, dora.id))
      .get()!;
    expect(JSON.parse(afterSeed.loreJson).greetingHints).toEqual([]);

    // Legacy caller passing only defaultDailyStatus still refreshes on a new day.
    const rel = getOrCreateRelation(db, 'child_dabao', 'char_doraemon', '旧状态');
    db.update(childCharacterRelationsTable)
      .set({ todayStatus: '昨天的状态', todayStatusDate: '2020-01-01' })
      .where(eq(childCharacterRelationsTable.id, rel.id))
      .run();
    const refreshed = getOrCreateRelation(db, 'child_dabao', 'char_doraemon', '新的一天状态');
    expect(refreshed.todayStatus).toBe('新的一天状态');
  });
});

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  CHARACTER_VOICE_PRESETS,
  type ParentCharacterDTO,
} from '@buddy/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp, type BuddyAppContext } from '../app.js';
import type { AppConfig } from '../config.js';
import { parseCharacterDraft } from '../services/characterGenerator.js';

function makeTestConfig(uploadsDir: string): AppConfig {
  return {
    port: 0,
    host: '127.0.0.1',
    nodeEnv: 'test',
    databasePath: ':memory:',
    uploadsDir,
    familyAccessPassword: 'test-family-pass',
    parentPin: '4321',
    sessionSecret: 'test-session-secret-key',
    volcArkApiKey: '',
    volcArkBaseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    volcArkModelId: 'doubao-seed-1-6-250615',
    volcSpeechApiKey: '',
    volcAsrResourceId: 'volc.seedasr.sauc.duration',
    volcTtsBaseUrl: 'https://voice.cn-beijing.volces.com/api/v3',
    volcTtsModelId: 'doubao-seed-tts-3.0',
  };
}

describe('AI Character Generator & character_generator slot', () => {
  const contexts: BuddyAppContext[] = [];
  const tempDirs: string[] = [];

  afterEach(async () => {
    while (contexts.length > 0) {
      const ctx = contexts.pop();
      if (ctx) await ctx.app.close();
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  async function bootApp(): Promise<{
    ctx: BuddyAppContext;
    headers: { cookie: string; 'x-parent-pin-token': string };
  }> {
    const uploadsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'buddy-char-gen-test-'));
    tempDirs.push(uploadsDir);
    const cfg = makeTestConfig(uploadsDir);
    const ctx = await createApp({ config: cfg, forceMockAi: true });
    contexts.push(ctx);

    const loginRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { password: cfg.familyAccessPassword },
    });
    const cookie = loginRes.headers['set-cookie'] as string;

    const pinRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/parent-pin',
      headers: { cookie },
      payload: { pin: cfg.parentPin },
    });
    expect(pinRes.statusCode).toBe(200);
    const { pinToken } = pinRes.json<{ pinToken: string }>();
    return { ctx, headers: { cookie, 'x-parent-pin-token': pinToken } };
  }

  it('parses fenced JSON, validates voiceId & colors, and normalizes arrays', () => {
    const raw = `\`\`\`json
{
  "summary": "爱讲恐龙冷知识的小绿龙博士",
  "name": "恐龙博士阿绿",
  "voiceId": "multi_male_ruyayichen_v3_uranus_bigtts",
  "lore": {
    "identity": "恐龙博物馆馆长，最喜欢带孩子穿越回侏罗纪",
    "personality": ["博学温和", "幽默", "博学温和"],
    "hobbies": ["擦亮化石", "画恐龙足迹"],
    "quirks": ["一兴奋就会推推滑下来的圆眼镜"],
    "catchphrases": ["哇，这可是侏罗纪大发现！", "让我翻翻化石笔记～"],
    "speakingStyle": "温和有趣、善用生活类比把古生物讲活",
    "favoriteTopics": ["恐龙化石", "自然演变"],
    "themeColor": "#10b981",
    "accentColor": "not-a-hex",
    "greetingHint": "刚在展厅擦亮了一块三角龙化石",
    "appearancePrompt": "戴圆眼镜的小绿恐龙博士，系黄色小领结，温暖绘本风"
  }
}
\`\`\``;

    const parsed = parseCharacterDraft(raw);
    expect(parsed).not.toBeNull();
    expect(parsed!.summary).toBe('爱讲恐龙冷知识的小绿龙博士');
    expect(parsed!.draft.name).toBe('恐龙博士阿绿');
    expect(parsed!.draft.voiceId).toBe('multi_male_ruyayichen_v3_uranus_bigtts');
    expect(parsed!.draft.lore.personality).toEqual(['博学温和', '幽默']);
    expect(parsed!.draft.lore.quirks).toEqual(['一兴奋就会推推滑下来的圆眼镜']);
    expect(parsed!.draft.lore.themeColor).toBe('#10B981');
    expect(parsed!.draft.lore.accentColor).toBe('#FDE047');
    expect(parsed!.draft.lore.greetingHint).toBe('刚在展厅擦亮了一块三角龙化石');
    expect(parsed!.draft.lore.appearancePrompt).toContain('小绿恐龙博士');
  });

  it('falls back to valid default voiceId when model returns unknown voiceId, and rejects missing required fields', () => {
    const badVoice = JSON.stringify({
      name: '月亮猫头鹰',
      voiceId: 'unknown_voice_xyz',
      lore: {
        identity: '守护夜晚梦境的温柔猫头鹰',
      },
    });
    const parsed = parseCharacterDraft(badVoice);
    expect(parsed).not.toBeNull();
    expect(parsed!.draft.voiceId).toBe(CHARACTER_VOICE_PRESETS[0]!.id);

    expect(parseCharacterDraft('not json at all')).toBeNull();
    expect(parseCharacterDraft(JSON.stringify({ name: '', lore: { identity: '' } }))).toBeNull();
  });

  it('validates payload, returns clear 400 in mock mode, and persists full lore fields on create/update', async () => {
    const { ctx, headers } = await bootApp();

    // 1. Empty payload -> 400 INVALID_PAYLOAD
    const emptyRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/parent/characters/generate-draft',
      headers,
      payload: {},
    });
    expect(emptyRes.statusCode).toBe(400);
    expect(emptyRes.json<{ error: string }>().error).toBe('INVALID_PAYLOAD');

    // 2. Valid prompt in mock mode -> 400 CHARACTER_AI_UNAVAILABLE
    const mockRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/parent/characters/generate-draft',
      headers,
      payload: { prompt: '爱做科学实验的小松鼠' },
    });
    expect(mockRes.statusCode).toBe(400);
    expect(mockRes.json<{ error: string; message: string }>().error).toBe(
      'CHARACTER_AI_UNAVAILABLE',
    );
    expect(mockRes.json<{ message: string }>().message).toContain('模型配置');

    // 3. Create character with full lore fields (quirks, favoriteTopics, greetingHint, appearancePrompt)
    const createRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/parent/characters',
      headers,
      payload: {
        name: '松鼠科学家',
        voiceId: 'multi_male_shaonianzixin_v3_uranus_bigtts',
        lore: {
          identity: '住在橡树实验室里的小松鼠科学家',
          personality: ['好奇', '机灵'],
          hobbies: ['收集松果', '做小实验'],
          quirks: ['思考时会轻轻抖动大尾巴'],
          catchphrases: ['让我们来验证一下吧！'],
          speakingStyle: '轻快活泼，喜欢用生活小实验解释原理',
          favoriteTopics: ['厨房科学', '植物生长'],
          themeColor: '#D97706',
          accentColor: '#FEF08A',
          greetingHint: '刚在树洞实验室搭好一座纸杯小桥',
          appearancePrompt: '戴护目镜的棕色小松鼠，穿白色实验小褂，大蓬松尾巴，温暖绘本风格',
        },
      },
    });
    expect(createRes.statusCode).toBe(200);
    const { character } = createRes.json<{ character: ParentCharacterDTO }>();
    expect(character.lore.quirks).toEqual(['思考时会轻轻抖动大尾巴']);
    expect(character.lore.favoriteTopics).toEqual(['厨房科学', '植物生长']);
    expect(character.lore.greetingHint).toBe('刚在树洞实验室搭好一座纸杯小桥');
    expect(character.lore.appearancePrompt).toContain('棕色小松鼠');
  });
});

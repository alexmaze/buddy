import { Agent } from '@mariozechner/pi-agent-core';
import {
  CHARACTER_VOICE_PRESETS,
  type CharacterDraftDTO,
  type CharacterGenerationResultDTO,
  type CharacterLore,
} from '@buddy/shared';
import type { BuddyModelRuntime } from '../agent/modelFactory.js';

export interface PartialCharacterDraftInput {
  name?: string;
  voiceId?: string;
  lore?: Partial<CharacterLore>;
}

export interface AiCharacterGenerationInput {
  prompt?: string;
  currentDraft?: PartialCharacterDraftInput;
  revisionInstruction?: string;
}

export class CharacterGenerationError extends Error {
  readonly code: 'CHARACTER_AI_UNAVAILABLE' | 'CHARACTER_GENERATION_FAILED';
  constructor(
    code: 'CHARACTER_AI_UNAVAILABLE' | 'CHARACTER_GENERATION_FAILED',
    message: string,
  ) {
    super(message);
    this.name = 'CharacterGenerationError';
    this.code = code;
  }
}

const VALID_VOICE_IDS = new Set(CHARACTER_VOICE_PRESETS.map((v) => v.id));
const DEFAULT_VOICE_ID = CHARACTER_VOICE_PRESETS[0]!.id;
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

const VOICE_GUIDE_LINES = CHARACTER_VOICE_PRESETS.map(
  (v) => `- ${v.id}：${v.label}（${v.hint}）`,
).join('\n');

const CHARACTER_GENERATOR_SYSTEM_PROMPT = `CHARACTER_LORE_GENERATOR
你是面向 7 岁小学低年级儿童成长陪伴应用的「角色人设策划师」。
你的任务是根据家长的一句话想法（或基于已有角色草案的修改意见），设计一位立体、温暖、有活人感、适合语音陪伴互动的儿童成长伙伴。

核心原则：
1. 面向儿童、正向温暖、有童趣与辨识度，绝不出现暴力、恐怖、说教、负面价值观或成人化元素。
2. 角色性格要鲜活立体：有清晰身份、具体可爱的爱好、1~3 个让人会心一笑的小习惯或小弱点（quirks）、自然顺口的口头禅（catchphrases，适合语音朗读），以及明确的互动引导风格（speakingStyle）。
3. 必须从以下预置音色中选择最贴合角色气质的一个 voiceId（严格原样输出 id）：
${VOICE_GUIDE_LINES}
4. 主题色（themeColor）与点缀色（accentColor）必须为 6 位十六进制颜色（如 #10B981），色彩明快柔和、适配绘本卡片视觉。
5. appearancePrompt 用于后续直接交给「AI 头像工作台」生成 7 态卡通 SVG，请用 40~120 字具体描述该角色的卡通外形特征（物种/人物造型、头饰/眼镜/服装配饰、主色调、绘本画风），画面感清晰。
6. greetingHint 用于角色开场时的“今日小状态”，用 10~28 字写一句生动鲜活的日常小事（例如“刚给实验室里的小恐龙模型刷完亮晶晶的漆”）。
7. 必须只输出一个合法 JSON 对象（不要输出任何额外解释文字），格式如下：
{
  "summary": "20字以内概括角色亮点或本次修改点",
  "name": "角色名称（2~12字）",
  "voiceId": "上述预置音色 id 之一",
  "lore": {
    "identity": "一句话身份与背景故事（20~120字）",
    "personality": ["性格词1", "性格词2", "性格词3"],
    "hobbies": ["爱好1", "爱好2", "爱好3"],
    "quirks": ["小习惯或可爱小弱点1", "小习惯2"],
    "catchphrases": ["口头禅1", "口头禅2"],
    "speakingStyle": "说话语气与启发引导风格（20~120字）",
    "favoriteTopics": ["擅长话题1", "擅长话题2", "擅长话题3"],
    "themeColor": "#10B981",
    "accentColor": "#FDE047",
    "greetingHint": "今日开场小状态（10~28字）",
    "appearancePrompt": "外貌与风格说明（40~120字，用于生成卡通头像）"
  }
}`;

function extractJsonObject(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced?.[1]?.trim() ?? trimmed;
  try {
    const parsed = JSON.parse(candidate);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        const parsed = JSON.parse(candidate.slice(start, end + 1));
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return parsed as Record<string, unknown>;
        }
      } catch {
        return null;
      }
    }
  }
  return null;
}

function normalizeStringList(raw: unknown, maxItems = 6, maxLen = 40): string[] {
  if (Array.isArray(raw)) {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const item of raw) {
      if (typeof item !== 'string') continue;
      const cleaned = item.trim().slice(0, maxLen);
      if (cleaned && !seen.has(cleaned)) {
        seen.add(cleaned);
        out.push(cleaned);
        if (out.length >= maxItems) break;
      }
    }
    return out;
  }
  if (typeof raw === 'string') {
    return normalizeStringList(raw.split(/[、,，/；;\n]/), maxItems, maxLen);
  }
  return [];
}

function normalizeHexColor(raw: unknown, fallback: string): string {
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (HEX_COLOR_RE.test(trimmed)) return trimmed.toUpperCase();
  }
  return fallback;
}

export function parseCharacterDraft(
  raw: string,
  fallbackDraft?: PartialCharacterDraftInput,
): { draft: CharacterDraftDTO; summary?: string } | null {
  const obj = extractJsonObject(raw);
  if (!obj) return null;

  const rawLore =
    obj.lore && typeof obj.lore === 'object' && !Array.isArray(obj.lore)
      ? (obj.lore as Record<string, unknown>)
      : obj;

  const nameRaw = typeof obj.name === 'string' ? obj.name.trim() : '';
  const name = (nameRaw || fallbackDraft?.name?.trim() || '').slice(0, 30);
  if (name.length < 1) return null;

  const identityRaw = typeof rawLore.identity === 'string' ? rawLore.identity.trim() : '';
  const identity = (identityRaw || fallbackDraft?.lore?.identity?.trim() || '').slice(0, 300);
  if (identity.length < 2) return null;

  const speakingStyleRaw =
    typeof rawLore.speakingStyle === 'string' ? rawLore.speakingStyle.trim() : '';
  const speakingStyle = (
    speakingStyleRaw ||
    fallbackDraft?.lore?.speakingStyle?.trim() ||
    '亲切自然、口语化陪伴，善用比喻和提问启发孩子思考'
  ).slice(0, 300);

  const rawVoiceId = typeof obj.voiceId === 'string' ? obj.voiceId.trim() : '';
  const fallbackVoice =
    fallbackDraft?.voiceId && VALID_VOICE_IDS.has(fallbackDraft.voiceId)
      ? fallbackDraft.voiceId
      : DEFAULT_VOICE_ID;
  const voiceId = VALID_VOICE_IDS.has(rawVoiceId) ? rawVoiceId : fallbackVoice;

  const personality = normalizeStringList(rawLore.personality, 6, 30);
  const hobbies = normalizeStringList(rawLore.hobbies, 6, 35);
  const quirks = normalizeStringList(rawLore.quirks, 5, 60);
  const catchphrases = normalizeStringList(rawLore.catchphrases, 5, 50);
  const favoriteTopics = normalizeStringList(rawLore.favoriteTopics, 6, 30);

  const themeColor = normalizeHexColor(
    rawLore.themeColor,
    normalizeHexColor(fallbackDraft?.lore?.themeColor, '#10B981'),
  );
  const accentColor = normalizeHexColor(
    rawLore.accentColor,
    normalizeHexColor(fallbackDraft?.lore?.accentColor, '#FDE047'),
  );

  const greetingHint = (
    typeof rawLore.greetingHint === 'string'
      ? rawLore.greetingHint.trim()
      : fallbackDraft?.lore?.greetingHint?.trim() ?? ''
  ).slice(0, 100);

  const appearancePromptRaw =
    typeof rawLore.appearancePrompt === 'string'
      ? rawLore.appearancePrompt.trim()
      : fallbackDraft?.lore?.appearancePrompt?.trim() ?? '';
  const appearancePrompt = appearancePromptRaw ? appearancePromptRaw.slice(0, 600) : undefined;

  const summary =
    typeof obj.summary === 'string' && obj.summary.trim()
      ? obj.summary.trim().slice(0, 80)
      : undefined;

  return {
    summary,
    draft: {
      name,
      voiceId,
      lore: {
        identity,
        personality: personality.length > 0 ? personality : ['温暖友好', '充满好奇心'],
        hobbies: hobbies.length > 0 ? hobbies : ['探索世界', '讲故事'],
        quirks,
        catchphrases: catchphrases.length > 0 ? catchphrases : ['真有趣，让我来想想看！'],
        speakingStyle,
        favoriteTopics: favoriteTopics.length > 0 ? favoriteTopics : ['日常生活', '趣味科普'],
        themeColor,
        accentColor,
        greetingHint,
        appearancePrompt,
      },
    },
  };
}

/**
 * Calls the configured `character_generator` LLM runtime (inherits `companion` when disabled)
 * to generate a new character persona draft or refine an existing draft based on parent feedback.
 */
export async function generateAiCharacterDraft(
  runtime: BuddyModelRuntime,
  input: AiCharacterGenerationInput,
): Promise<CharacterGenerationResultDTO> {
  if (runtime.mode === 'mock') {
    throw new CharacterGenerationError(
      'CHARACTER_AI_UNAVAILABLE',
      '当前未配置可用的实时大模型（处于 Mock 模式）。请先在「模型配置 → 角色生成」或「陪伴对话」中配置 API Key。',
    );
  }

  const trimmedPrompt = (input.prompt ?? '').trim();
  const trimmedRevision = (input.revisionInstruction ?? '').trim();

  let userPrompt: string;
  if (input.currentDraft && trimmedRevision) {
    userPrompt = `请基于以下当前角色设定草案，按照家长的新修改意见进行精准微调（未提及的部分请尽量保持原样与连贯性）：

【当前角色草案 JSON】
${JSON.stringify(input.currentDraft)}

【家长的修改意见】
${trimmedRevision}

请严格按 JSON 格式输出修改后的完整角色设定（确保所有字段齐全、voiceId 合法、颜色为 6 位 Hex）。`;
  } else {
    const idea = trimmedPrompt || trimmedRevision;
    userPrompt = `请根据家长的以下想法，为 7 岁孩子设计一位立体可爱的成长伙伴角色：

【家长的角色想法】
${idea}

请严格按 JSON 格式输出完整的角色设定（含名称、最贴合的预置音色 voiceId、完整 lore 字段及适合绘制卡通头像的 appearancePrompt）。`;
  }

  let rawOutput = '';
  const charAgent = new Agent({
    sessionId: `char_gen_${Date.now()}`,
    initialState: {
      systemPrompt: CHARACTER_GENERATOR_SYSTEM_PROMPT,
      model: runtime.model,
      thinkingLevel: runtime.thinkingLevel,
      tools: [],
      messages: [],
    },
    streamFn: runtime.streamFn,
    getApiKey: runtime.getApiKey,
  });

  const unsub = charAgent.subscribe((ev) => {
    if (ev.type === 'message_update' && ev.assistantMessageEvent.type === 'text_delta') {
      rawOutput += ev.assistantMessageEvent.delta;
    }
  });

  try {
    await charAgent.prompt(userPrompt);
  } catch (err) {
    const reason = err instanceof Error ? err.message : '模型调用超时或中断';
    throw new CharacterGenerationError(
      'CHARACTER_GENERATION_FAILED',
      `AI 生成角色失败：${reason}`,
    );
  } finally {
    unsub();
  }

  const parsed = parseCharacterDraft(rawOutput, input.currentDraft);
  if (!parsed) {
    throw new CharacterGenerationError(
      'CHARACTER_GENERATION_FAILED',
      'AI 返回的角色人设 JSON 结构不完整或无法解析，请重试，或在「模型配置 → 角色生成」中更换更稳定的模型。',
    );
  }

  return {
    draft: parsed.draft,
    summary: parsed.summary,
    modelLabel: runtime.model.name,
  };
}

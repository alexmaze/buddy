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
你是儿童成长陪伴应用的「角色人设策划师」。
你的任务是根据家长的一句话想法（或基于已有角色草案的修改意见），设计一位立体、有活人感、风格高度忠实于家长描述、适合语音陪伴互动的成长伙伴。

核心原则：
1. 【风格严格服从描述，安全与风格解耦】：
   - 严守儿童正向安全底线（绝不出现暴力血腥、恐怖惊悚、成人化、负面价值观或居高临下的说教），但**绝不要为了“面向儿童”而强行幼龄化、降智或萌化角色**。
   - 完整保留家长描述的气质、年龄感、专业度、锋芒与画风倾向（无论是冷峻硬核的机甲战士、严谨毒舌的科学家、飒爽古风剑客、沉稳历史学者、幽默老船长，还是温暖治愈的绘本小动物，都应原汁原味呈现其魅力）。
   - 除非家长明确要求萌系或低龄风格，否则**不要随意给角色名加“小”字、不要强行塞入叠词或低龄口吻、不要把所有角色磨平成统一温柔幼师腔**；若家长未指定风格，按角色题材自然匹配最贴合的气质与配色。
2. 【立体鲜活、平等对话】：
   - 角色应有清晰背景身份、贴合人设的真实爱好、1~3 个让人印象深刻的标志性习惯或反差细节（quirks）、自然顺口且符合角色格调的口头禅（catchphrases，适合语音朗读），以及明确的说话与启发引导风格（speakingStyle——面向孩子时做到平等尊重、深入浅出，而非刻意装嫩）。
3. 【音色匹配】：必须从以下预置音色中选择最契合角色性别、年龄感与气质的一个 voiceId（严格原样输出 id）：
${VOICE_GUIDE_LINES}
4. 【配色贴合题材】：主题色（themeColor）与点缀色（accentColor）必须为 6 位十六进制颜色（如 #10B981），直接服务于角色自身气质与题材（可以是冷色调、机甲高对比、国风青墨、复古暖金或明快马卡龙等，不限制为柔和绘本色）。
5. 【忠实的外貌与画风说明（appearancePrompt）】：用于后续直接交给「AI 头像工作台」生成 7 态矢量 SVG。请用 40~120 字具体描述该角色的外形轮廓、关键服饰/头饰/配饰、核心配色与**最契合人设的视觉画风**（例如日漫赛璐璐、硬朗美漫、科幻机甲、国风水墨、写实插画、复古像素、极简矢量或绘本卡通等），严格忠实于家长描述，**切勿默认改写成绘本萌系**。
6. 【今日开场小状态（greetingHint）】：用 10~28 字写一句贴合该角色身份与格调的日常小事（例如“刚校准完星际导航仪的量子罗盘”或“刚整理完一卷古籍里的星象图”），避免强行低龄化。
7. 【严格 JSON 输出】：必须只输出一个合法 JSON 对象（不要输出任何额外解释文字），格式如下：
{
  "summary": "20字以内概括角色亮点或本次修改点",
  "name": "角色名称（2~12字）",
  "voiceId": "上述预置音色 id 之一",
  "lore": {
    "identity": "一句话身份与背景故事（20~120字）",
    "personality": ["性格词1", "性格词2", "性格词3"],
    "hobbies": ["爱好1", "爱好2", "爱好3"],
    "quirks": ["标志性习惯或性格反差细节1", "细节2"],
    "catchphrases": ["贴合角色格调的口头禅1", "口头禅2"],
    "speakingStyle": "说话语气、平等沟通方式与启发引导风格（20~120字）",
    "favoriteTopics": ["擅长话题1", "擅长话题2", "擅长话题3"],
    "themeColor": "#10B981",
    "accentColor": "#FDE047",
    "greetingHint": "贴合角色格调的今日开场小状态（10~28字）",
    "appearancePrompt": "外貌特征与视觉画风说明（40~120字，严格贴合角色风格，供生成 SVG 头像使用）"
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
    '自然口语化、平等交流，善于用清晰类比与提问启发思考'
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
        personality: personality.length > 0 ? personality : ['真诚友善', '充满好奇心'],
        hobbies: hobbies.length > 0 ? hobbies : ['探索世界', '交流想法'],
        quirks,
        catchphrases: catchphrases.length > 0 ? catchphrases : ['有意思，我们一起来看看！'],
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
    userPrompt = `请根据家长的以下想法，严格忠实于描述中的风格与气质，设计一位立体鲜活的成长伙伴角色（绝不强行萌化或幼龄化）：

【家长的角色想法】
${idea}

请严格按 JSON 格式输出完整的角色设定（含名称、最契合气质的预置音色 voiceId、完整 lore 字段及贴合该角色画风的 appearancePrompt）。`;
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

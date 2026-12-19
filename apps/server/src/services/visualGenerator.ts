import fs from 'node:fs';
import path from 'node:path';
import type {
  AvatarGenerationPreviewDTO,
  AvatarSvgDraft,
  CharacterExpression,
  CharacterLore,
} from '@buddy/shared';
import { estimateTextTokens } from '../agent/contextManager.js';
import type { BuddyModelRuntime } from '../agent/modelFactory.js';
import { parseJsonObject, runTextCompletion } from '../agent/oneShotLlm.js';

export interface CanvasConversationTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface CanvasGenerationInput {
  title: string;
  /** One-line creative intent from the companion (may be empty). */
  intent?: string;
  /** Recent raw conversation turns so the model can decide what and how to draw. */
  conversation: CanvasConversationTurn[];
}

export interface CanvasProgress {
  phase: 'thinking' | 'drawing';
  /** Cumulative output tokens so far (reasoning + visible code), estimated while streaming. */
  outputTokens: number;
}

export interface CanvasGenerationOptions {
  signal?: AbortSignal;
  onPartialHtml?: (htmlContent: string) => void;
  onProgress?: (progress: CanvasProgress) => void;
}

export interface CanvasGenerationResult {
  htmlContent: string;
  /** Final cumulative output token count (provider-reported when available). */
  outputTokens: number;
  tokensExact: boolean;
}

const EXPLICIT_DRAW_REQUEST_RE =
  /(帮我|给我|替我|请你?|麻烦你?|想让你|想看你)?画(给我|出来|一下|一[个只张条幅朵颗台辆艘座顶间片把份群]|个|张|只|条|幅)|做个图|做张图|(?:帮我|给我|请|顺便|再|也|并|故事)配(?:一?张|个)?图/;

/**
 * Conservative detector for "the child explicitly asked for a drawing". Only used to nudge
 * the companion model; it still makes the final call on whether to open the canvas.
 */
export function isExplicitDrawRequest(text: string): boolean {
  return EXPLICIT_DRAW_REQUEST_RE.test(text);
}

/** Turns an utterance like "帮我画一只小猫咪" into a short canvas title ("小猫咪"). */
export function deriveCanvasTitle(utterance: string): string {
  const cleaned = utterance
    .replace(/[\s，。！？,.!?~～]/g, '')
    .replace(/^(我想让你|我想看|想让你|想看|请你|麻烦你|帮我|给我|替我|你|再|快)+/, '')
    .replace(/^(画给我看|画出来|画一[下个只张条幅朵颗台辆艘座顶间片把份群]|画个|画张|画只|画条|画幅|画)/, '')
    .replace(/(给我看看|给我看|看看吧|看看|好不好|好吗|吧|呗|呀|啊|哦|呢)+$/, '');
  // Pure "draw it" requests carry no subject; the conversation tells the model what to draw.
  if (!cleaned || /^[画做图来]/.test(cleaned)) return '画布';
  return (cleaned || utterance).slice(0, 14) || '画布';
}

const STRICT_SANDBOX_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; font-src 'none'; connect-src 'none'; form-action 'none'; base-uri 'none';";

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Wraps an inner HTML fragment inside a self-contained HTML5 document with a strict
 * zero-network CSP and only the bare minimum base styles (reset, system font, theme-aware
 * neutral palette). Layout, colors and components are entirely up to the model.
 */
export function wrapSandboxedHtml(innerHtml: string, title: string): string {
  // Strip external resource tags & external URLs while preserving standard SVG xmlns
  const cleaned = innerHtml
    .replace(/<(iframe|object|embed|base|link|meta)\b[^>]*>/gi, '')
    .replace(/<\/(iframe|object|embed)>/gi, '')
    .replace(/(src|href)\s*=\s*["']https?:\/\/[^"']*["']/gi, '$1=""')
    .replace(/url\(\s*['"]?https?:\/\/[^)'"]*['"]?\s*\)/gi, 'none');

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
<meta http-equiv="Content-Security-Policy" content="${STRICT_SANDBOX_CSP}" />
<title>${escapeHtml(title)}</title>
<style>
  :root {
    --bg: #FFFFFF;
    --ink: #18181B;
    --muted: #71717A;
    color-scheme: light;
  }
  @media (prefers-color-scheme: dark) {
    :root:not([data-theme="light"]) {
      --bg: #111318;
      --ink: #F4F4F5;
      --muted: #A1A1AA;
      color-scheme: dark;
    }
  }
  :root[data-theme="dark"] {
    --bg: #111318;
    --ink: #F4F4F5;
    --muted: #A1A1AA;
    color-scheme: dark;
  }
  *, *::before, *::after { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    width: 100%;
    min-height: 100%;
    font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
    font-size: 15px;
    line-height: 1.6;
    background: var(--bg);
    color: var(--ink);
    -webkit-font-smoothing: antialiased;
    -webkit-text-size-adjust: 100%;
    overflow-x: hidden;
  }
  .canvas-root {
    width: 100%;
    max-width: 820px;
    margin: 0 auto;
    padding: 8px 10px 12px;
  }
  @media (min-width: 640px) {
    .canvas-root { padding: 14px 18px 18px; }
  }
  svg, canvas { max-width: 100%; height: auto; display: block; margin: 0 auto; }
</style>
</head>
<body>
<div class="canvas-root">
${cleaned}
</div>
</body>
</html>`;
}

/**
 * Deterministic local fallback used in mock mode or when the model output is unusable.
 * Deliberately plain: the real canvas is whatever the model designs.
 */
function buildFallbackCanvas(input: CanvasGenerationInput): string {
  const lastUser = [...input.conversation].reverse().find((t) => t.role === 'user')?.content;
  const lead = input.intent?.trim() || lastUser?.trim() || input.title;
  const inner = `
  <div style="display:flex;flex-direction:column;gap:12px;min-height:60vh;justify-content:center;">
    <p style="margin:0;font-size:13px;color:var(--muted);">画布模型当前未启用或暂时不可用，先用文字占位。</p>
    <h2 style="margin:0;font-size:20px;font-weight:650;letter-spacing:-0.01em;">${escapeHtml(input.title)}</h2>
    <p style="margin:0;font-size:15px;line-height:1.7;">${escapeHtml(lead)}</p>
  </div>`;
  return wrapSandboxedHtml(inner, input.title);
}

const VISUAL_SYSTEM_PROMPT = `CANVAS_DESIGNER
你是一位顶尖的网页设计师与创意程序员。下面是一段对话记录，请在画布上为这段对话创作一个网页作品。
作品面向 6~12 岁的小朋友：可以想象，但不要幼稚；用词浅显，句子短。

创作自由度（默认全部交给你决定，不要自我设限）：
- 画什么、怎么画、用什么形式，完全由你根据对话内容自行判断；不要套用任何固定模板，也不要为了"像一张图"而画简陋的几何拼接。
- 可以自由使用原生前端技术：HTML + CSS Grid/Flex 排版、CSS 动画与过渡、HTML5 <canvas> 实时模拟、SVG、交互控件（滑块、开关、分段切换、点击热点、拖拽）、小型游戏或可把玩的小装置——只要它最贴合对话里的内容与情绪。
- 可以是一幅有呼吸感的画面、一个可以拨弄的小实验、一张对比表、一段分镜、一个小故事场景……形式服从内容。
- 不必刻意"教"什么，不必写知识点、总结或思考题；它是这段对话的延伸，而不是一张课件。

审美底线（这是唯一需要遵守的审美要求）：
- 追求让人一眼觉得好看、舒服、有设计感：克制而有层次的配色、清晰的字级、恰当的留白、圆润或利落的圆角与细边框、顺滑的微动效。
- 配色由你根据题材自行决定，但必须同时在浅色与深色背景下都好看：页面底色默认用宿主提供的 CSS 变量 var(--bg)，正文用 var(--ink)，辅助文字用 var(--muted)；深色题材（如夜空、深海）可自定深色底。
- 避免堆砌花哨渐变、廉价感阴影和系统 Emoji 图标；图标用纯 CSS 几何或简洁的矢量图形。

必须遵守的硬约束：
1. 只输出一个 HTML 片段：不要 <!DOCTYPE html>、<html>、<head>、<body> 标签；内容会被直接放进页面里的 <div class="canvas-root">。
2. 严禁引用任何外部 URL、CDN、字体或图片；所有资源内联，图片只用 data: URL。
3. 手机竖屏优先（360px 宽也要好看）：单列紧凑排布，不出现横向滚动；正文不小于 14px，可点击控件高度不小于 36px。
   宿主已留好页面外边距：你的根容器不要再加左右内边距，卡片之间的上下间距控制在 8~12px，把屏幕宽度留给内容。
4. 不要在开头重复画布标题（外框已显示），直接进入作品。
5. 输出顺序固定为：先 <style>（自定义样式），再主体 HTML，最后 <script>（这样可以边生成边渲染）。
6. <script> 用立即执行函数 (function(){ ... })() 包裹，保证语法完整、运行无报错；所有交互必须真实可用。
7. 内容适龄、安全：不出现暴力血腥、恐怖、成人、危险动作诱导等内容。
8. 只输出代码片段本身，不要任何解释文字或 markdown 代码围栏。`;

function extractHtmlFragment(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:html|svg)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) return fenced[1].trim();
  return trimmed;
}

/**
 * Extracts a safe, renderable partial HTML+CSS fragment from a streaming LLM output.
 * Returns null until at least one visible HTML element has started (after any leading <style>),
 * and strips incomplete <script> blocks or dangling unclosed tags to avoid flicker/errors.
 */
export function extractPartialHtmlFragment(raw: string): string | null {
  let text = raw.trim();
  if (!text) return null;

  // Strip opening markdown code fence if present
  text = text.replace(/^```(?:html|svg)?\s*/i, '');
  // Strip closing fence if already arrived
  text = text.replace(/\s*```\s*$/, '');

  // If a <style> tag is still open (no </style> yet), wait until styles finish streaming
  const styleOpenIdx = text.search(/<style\b/i);
  if (styleOpenIdx !== -1 && !/<\/style>/i.test(text.slice(styleOpenIdx))) {
    return null;
  }

  // Strip <script ...> and everything after it during live streaming preview
  const scriptIdx = text.search(/<script\b/i);
  if (scriptIdx !== -1) {
    text = text.slice(0, scriptIdx);
  }

  // Strip any dangling incomplete tag at the end (e.g. `<div class="foo`)
  text = text.replace(/<[^>]*$/, '').trim();
  if (text.length < 40) return null;

  // Ensure there is at least one visible non-style HTML element
  const withoutStyle = text.replace(/<style\b[\s\S]*?<\/style>/gi, '').trim();
  if (!/<(div|section|main|article|header|canvas|svg|table|ul|ol|p|details|figure)\b/i.test(withoutStyle)) {
    return null;
  }

  return text;
}

function buildCanvasPrompt(input: CanvasGenerationInput): string {
  const transcript = input.conversation
    .map((t) => `${t.role === 'user' ? '孩子' : '伙伴'}：${t.content.trim()}`)
    .filter((line) => line.length > 3)
    .join('\n');

  const parts = [
    `画布标题（仅用于理解主题，正文勿重复）：${input.title}`,
    input.intent?.trim() ? `伙伴的创作意图（可参考，也可按对话自行判断）：${input.intent.trim()}` : '',
    transcript ? `最近的对话：\n${transcript}` : '（暂无对话记录，请围绕标题自由创作）',
    '请直接输出 HTML 片段。',
  ];
  return parts.filter(Boolean).join('\n\n');
}

/**
 * Generates a sandboxed HTML/CSS/JS canvas asynchronously so real-time voice playback is
 * never stalled, optionally emitting throttled partial HTML snapshots and phase/token
 * progress for live progressive rendering.
 */
export async function generateInteractiveCanvas(
  runtime: BuddyModelRuntime,
  input: CanvasGenerationInput,
  options?: CanvasGenerationOptions,
): Promise<CanvasGenerationResult> {
  options?.signal?.throwIfAborted();
  if (runtime.mode === 'mock') {
    options?.onProgress?.({ phase: 'thinking', outputTokens: 0 });
    const htmlContent = buildFallbackCanvas(input);
    const outputTokens = estimateTextTokens(htmlContent);
    options?.onProgress?.({ phase: 'drawing', outputTokens });
    return { htmlContent, outputTokens, tokensExact: false };
  }

  let thinkingSoFar = '';
  let outputSoFar = '';
  let phase: CanvasProgress['phase'] = 'thinking';
  let lastProgressAt = 0;
  let lastProgressTokens = -1;
  let lastPhaseSent: CanvasProgress['phase'] | null = null;

  const emitProgress = (now: number, force = false) => {
    if (!options?.onProgress) return;
    const outputTokens = estimateTextTokens(thinkingSoFar) + estimateTextTokens(outputSoFar);
    const phaseChanged = phase !== lastPhaseSent;
    if (!force && !phaseChanged) {
      if (now - lastProgressAt < 200) return;
      if (outputTokens === lastProgressTokens) return;
    }
    lastProgressAt = now;
    lastProgressTokens = outputTokens;
    lastPhaseSent = phase;
    options.onProgress({ phase, outputTokens });
  };

  let lastEmitAt = 0;
  let lastEmitLen = 0;
  const emitPartial = options?.onPartialHtml
    ? (accumulated: string) => {
        const now = Date.now();
        if (now - lastEmitAt < 350 || accumulated.length > 96_000) {
          return;
        }
        const partial = extractPartialHtmlFragment(accumulated);
        if (!partial || partial.length <= lastEmitLen + 40) {
          return;
        }
        lastEmitAt = now;
        lastEmitLen = partial.length;
        options.onPartialHtml!(wrapSandboxedHtml(partial, input.title));
      }
    : undefined;

  let rawOutput = '';
  let thinkingOutput = '';
  let exactTokens: number | null = null;
  emitProgress(Date.now(), true);
  try {
    const completion = await runTextCompletion(runtime, {
      sessionId: `visual_${Date.now()}`,
      signal: options?.signal,
      maxOutputBytes: 512 * 1024,
      systemPrompt: VISUAL_SYSTEM_PROMPT,
      prompt: buildCanvasPrompt(input),
      onThinkingDelta: (delta) => {
        thinkingSoFar += delta;
        emitProgress(Date.now());
      },
      onDelta: (_delta, accumulated) => {
        outputSoFar = accumulated;
        if (phase === 'thinking') {
          phase = 'drawing';
        }
        emitProgress(Date.now());
        emitPartial?.(accumulated);
      },
    });
    rawOutput = completion.text;
    thinkingOutput = completion.thinking;
    exactTokens = completion.outputTokens;
  } catch {
    options?.signal?.throwIfAborted();
    // Stream aborted or the provider errored: keep whatever the user already saw and
    // fall back to a plain text card without reporting provider usage.
    return {
      htmlContent: buildFallbackCanvas(input),
      outputTokens: estimateTextTokens(thinkingSoFar) + estimateTextTokens(outputSoFar),
      tokensExact: false,
    };
  }

  const outputTokens =
    exactTokens && exactTokens > 0
      ? exactTokens
      : estimateTextTokens(thinkingOutput) + estimateTextTokens(rawOutput);

  const fragment = extractHtmlFragment(rawOutput);
  const hasBrokenSvg = fragment.includes('<svg') && !fragment.includes('</svg>');
  const hasBrokenScript = fragment.includes('<script') && !fragment.includes('</script>');
  const hasHtmlStructure = /<(div|section|main|article|canvas|svg|table|details|figure)\b/i.test(
    fragment,
  );
  if (fragment.length < 60 || !hasHtmlStructure || hasBrokenSvg || hasBrokenScript) {
    return {
      htmlContent: buildFallbackCanvas(input),
      outputTokens,
      tokensExact: Boolean(exactTokens),
    };
  }

  return {
    htmlContent: wrapSandboxedHtml(fragment, input.title),
    outputTokens,
    tokensExact: Boolean(exactTokens),
  };
}

const EXPRESSION_META: Record<
  CharacterExpression,
  { eyeL: string; eyeR: string; mouth: string; badge: string; blush: number }
> = {
  idle: {
    eyeL: '<circle cx="88" cy="108" r="9" fill="#1F2937"/><circle cx="91" cy="105" r="3" fill="#fff"/>',
    eyeR: '<circle cx="152" cy="108" r="9" fill="#1F2937"/><circle cx="155" cy="105" r="3" fill="#fff"/>',
    mouth: '<path d="M104 138 Q120 150 136 138" stroke="#1F2937" stroke-width="4.5" fill="none" stroke-linecap="round"/>',
    badge: '',
    blush: 0.35,
  },
  listening: {
    eyeL: '<circle cx="88" cy="106" r="10" fill="#1F2937"/><circle cx="92" cy="102" r="3.5" fill="#fff"/>',
    eyeR: '<circle cx="152" cy="106" r="10" fill="#1F2937"/><circle cx="156" cy="102" r="3.5" fill="#fff"/>',
    mouth: '<ellipse cx="120" cy="140" rx="8" ry="6" fill="#F97316"/>',
    badge: '<text x="190" y="54" font-size="26">👂</text>',
    blush: 0.4,
  },
  thinking: {
    eyeL: '<circle cx="88" cy="104" r="8" fill="#1F2937"/><circle cx="91" cy="101" r="2.5" fill="#fff"/>',
    eyeR: '<circle cx="152" cy="104" r="8" fill="#1F2937"/><circle cx="155" cy="101" r="2.5" fill="#fff"/>',
    mouth: '<path d="M108 142 Q120 138 132 142" stroke="#1F2937" stroke-width="4" fill="none" stroke-linecap="round"/>',
    badge: '<text x="186" y="52" font-size="28">💭</text>',
    blush: 0.25,
  },
  happy: {
    eyeL: '<path d="M76 110 Q88 96 100 110" stroke="#1F2937" stroke-width="5" fill="none" stroke-linecap="round"/>',
    eyeR: '<path d="M140 110 Q152 96 164 110" stroke="#1F2937" stroke-width="5" fill="none" stroke-linecap="round"/>',
    mouth: '<path d="M98 134 Q120 158 142 134 Z" fill="#F97316" stroke="#1F2937" stroke-width="3.5" stroke-linejoin="round"/>',
    badge: '<text x="186" y="54" font-size="26">✨</text>',
    blush: 0.55,
  },
  surprised: {
    eyeL: '<circle cx="88" cy="106" r="12" fill="#1F2937"/><circle cx="92" cy="102" r="4" fill="#fff"/>',
    eyeR: '<circle cx="152" cy="106" r="12" fill="#1F2937"/><circle cx="156" cy="102" r="4" fill="#fff"/>',
    mouth: '<circle cx="120" cy="142" r="11" fill="#F97316" stroke="#1F2937" stroke-width="3.5"/>',
    badge: '<text x="188" y="52" font-size="26">❗</text>',
    blush: 0.45,
  },
  comforting: {
    eyeL: '<path d="M78 108 Q88 116 98 108" stroke="#1F2937" stroke-width="4.5" fill="none" stroke-linecap="round"/>',
    eyeR: '<path d="M142 108 Q152 116 162 108" stroke="#1F2937" stroke-width="4.5" fill="none" stroke-linecap="round"/>',
    mouth: '<path d="M104 138 Q120 148 136 138" stroke="#1F2937" stroke-width="4" fill="none" stroke-linecap="round"/>',
    badge: '<text x="184" y="54" font-size="26">💛</text>',
    blush: 0.5,
  },
  sleepy: {
    eyeL: '<path d="M76 112 L100 112" stroke="#1F2937" stroke-width="4.5" stroke-linecap="round"/>',
    eyeR: '<path d="M140 112 L164 112" stroke="#1F2937" stroke-width="4.5" stroke-linecap="round"/>',
    mouth: '<ellipse cx="120" cy="142" rx="7" ry="9" fill="#F97316" stroke="#1F2937" stroke-width="3"/>',
    badge: '<text x="182" y="54" font-size="24" fill="#6366F1" font-weight="700">Zzz</text>',
    blush: 0.3,
  },
};

/**
 * Generates a cohesive set of 7 expressive cartoon SVG avatars for a custom character
 * and saves them under data/uploads/avatars/<slug>/.
 */
export function generateCharacterSvgExpressions(
  uploadsDir: string,
  slug: string,
  name: string,
  themeColor: string,
  accentColor: string,
): Record<CharacterExpression, string> {
  const safeSlug = slug.replace(/[^a-z0-9_-]/gi, '-').toLowerCase();
  const dir = path.join(uploadsDir, 'avatars', safeSlug);
  fs.mkdirSync(dir, { recursive: true });

  const initial = escapeHtml(name.slice(0, 1) || '★');
  const result = {} as Record<CharacterExpression, string>;
  const version = Date.now();

  (Object.keys(EXPRESSION_META) as CharacterExpression[]).forEach((expr) => {
    const m = EXPRESSION_META[expr];
    const svg = `<svg viewBox="0 0 240 240" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <radialGradient id="bg_${expr}" cx="40%" cy="30%" r="70%">
      <stop offset="0%" stop-color="#FFFFFF"/>
      <stop offset="100%" stop-color="${themeColor}22"/>
    </radialGradient>
  </defs>
  <rect width="240" height="240" rx="56" fill="url(#bg_${expr})"/>
  <circle cx="62" cy="64" r="24" fill="${themeColor}"/>
  <circle cx="178" cy="64" r="24" fill="${themeColor}"/>
  <circle cx="62" cy="64" r="12" fill="${accentColor}"/>
  <circle cx="178" cy="64" r="12" fill="${accentColor}"/>
  <circle cx="120" cy="126" r="76" fill="${themeColor}"/>
  <ellipse cx="120" cy="134" rx="60" ry="54" fill="#FFFDF9"/>
  <ellipse cx="74" cy="128" rx="12" ry="7" fill="#FB7185" opacity="${m.blush}"/>
  <ellipse cx="166" cy="128" rx="12" ry="7" fill="#FB7185" opacity="${m.blush}"/>
  ${m.eyeL}
  ${m.eyeR}
  ${m.mouth}
  <circle cx="120" cy="66" r="14" fill="${accentColor}"/>
  <text x="120" y="71" text-anchor="middle" font-size="14" font-weight="800" fill="#1F2937">${initial}</text>
  ${m.badge}
</svg>`;
    const filePath = path.join(dir, `${expr}.svg`);
    fs.writeFileSync(filePath, svg, 'utf-8');
    result[expr] = `/uploads/avatars/${safeSlug}/${expr}.svg?v=${version}`;
  });

  return result;
}

const ALL_EXPRESSIONS: CharacterExpression[] = [
  'idle',
  'listening',
  'thinking',
  'happy',
  'surprised',
  'comforting',
  'sleepy',
];

/**
 * Strips potentially unsafe tags, inline event handlers, and external URLs
 * from an SVG inner fragment while preserving vector drawing primitives.
 */
export function sanitizeSvgFragment(raw: string): string {
  if (!raw || typeof raw !== 'string') return '';
  return raw
    .replace(/<script\b[\s\S]*?<\/script>/gi, '')
    .replace(/<(script|iframe|object|embed|foreignObject|base|link|meta|audio|video)\b[^>]*\/?>/gi, '')
    .replace(/<\/(script|iframe|object|embed|foreignObject|audio|video)>/gi, '')
    .replace(/<image\b[^>]*\/?>/gi, '')
    .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(?:xlink:)?href\s*=\s*["']\s*(?:https?:|javascript:|data:(?!image\/))[^"']*["']/gi, '')
    .replace(/src\s*=\s*["']\s*(?:https?:|javascript:)[^"']*["']/gi, '')
    .replace(/url\(\s*['"]?\s*https?:\/\/[^)'"]*['"]?\s*\)/gi, 'none')
    .trim();
}

function stripOuterSvgWrapper(fragment: string): string {
  const trimmed = fragment.trim();
  const match = trimmed.match(/^<svg\b[^>]*>([\s\S]*)<\/svg>$/i);
  return match?.[1]?.trim() ?? trimmed;
}

function stripOuterDefsWrapper(defs: string): string {
  const trimmed = defs.trim();
  const match = trimmed.match(/^<defs\b[^>]*>([\s\S]*)<\/defs>$/i);
  return match?.[1]?.trim() ?? trimmed;
}

/**
 * Composes a shared-base + 7-expression-layer draft into 7 standalone,
 * sanitized 240x240 SVG documents.
 */
export function composeAvatarSvgs(draft: AvatarSvgDraft): Record<CharacterExpression, string> {
  const safeDefs = sanitizeSvgFragment(stripOuterDefsWrapper(draft.defs ?? ''));
  const safeBehind = sanitizeSvgFragment(stripOuterSvgWrapper(draft.baseBehind));
  const safeFront = sanitizeSvgFragment(stripOuterSvgWrapper(draft.baseFront ?? ''));

  const svgs = {} as Record<CharacterExpression, string>;
  for (const expr of ALL_EXPRESSIONS) {
    const safeExpr = sanitizeSvgFragment(stripOuterSvgWrapper(draft.expressions[expr] ?? ''));
    const defsBlock = safeDefs ? `\n  <defs>\n    ${safeDefs}\n  </defs>` : '';
    const frontBlock = safeFront ? `\n  <g id="layer-front">\n    ${safeFront}\n  </g>` : '';
    svgs[expr] = `<svg viewBox="0 0 240 240" xmlns="http://www.w3.org/2000/svg">${defsBlock}
  <g id="layer-base">
    ${safeBehind}
  </g>
  <g id="layer-expression-${expr}">
    ${safeExpr}
  </g>${frontBlock}
</svg>`;
  }
  return svgs;
}

/**
 * Builds the local cartoon fallback template as an editable AvatarSvgDraft.
 */
export function buildFallbackAvatarDraft(
  name: string,
  themeColor: string,
  accentColor: string,
): AvatarSvgDraft {
  const initial = escapeHtml(name.slice(0, 1) || '★');
  const expressions = {} as Record<CharacterExpression, string>;
  for (const expr of ALL_EXPRESSIONS) {
    const m = EXPRESSION_META[expr];
    expressions[expr] = `<ellipse cx="74" cy="128" rx="12" ry="7" fill="#FB7185" opacity="${m.blush}"/>
<ellipse cx="166" cy="128" rx="12" ry="7" fill="#FB7185" opacity="${m.blush}"/>
${m.eyeL}
${m.eyeR}
${m.mouth}
${m.badge}`;
  }

  return {
    summary: '本地默认卡通头像模板',
    defs: `<radialGradient id="avatar_bg" cx="40%" cy="30%" r="70%">
  <stop offset="0%" stop-color="#FFFFFF"/>
  <stop offset="100%" stop-color="${themeColor}22"/>
</radialGradient>`,
    baseBehind: `<rect width="240" height="240" rx="56" fill="url(#avatar_bg)"/>
<circle cx="62" cy="64" r="24" fill="${themeColor}"/>
<circle cx="178" cy="64" r="24" fill="${themeColor}"/>
<circle cx="62" cy="64" r="12" fill="${accentColor}"/>
<circle cx="178" cy="64" r="12" fill="${accentColor}"/>
<circle cx="120" cy="126" r="76" fill="${themeColor}"/>
<ellipse cx="120" cy="134" rx="60" ry="54" fill="#FFFDF9"/>`,
    baseFront: `<circle cx="120" cy="66" r="14" fill="${accentColor}"/>
<text x="120" y="71" text-anchor="middle" font-size="14" font-weight="800" fill="#1F2937">${initial}</text>`,
    expressions,
  };
}

/**
 * Persists a set of 7 SVG strings to data/uploads/avatars/<slug>/<expr>.svg
 * and returns versioned public URLs.
 */
export function saveCharacterAvatarSvgs(
  uploadsDir: string,
  slug: string,
  svgs: Record<CharacterExpression, string>,
): Record<CharacterExpression, string> {
  const safeSlug = slug.replace(/[^a-z0-9_-]/gi, '-').toLowerCase();
  const dir = path.join(uploadsDir, 'avatars', safeSlug);
  fs.mkdirSync(dir, { recursive: true });

  const version = Date.now();
  const result = {} as Record<CharacterExpression, string>;
  for (const expr of ALL_EXPRESSIONS) {
    const rawSvg = svgs[expr] ?? '';
    const safeInner = sanitizeSvgFragment(stripOuterSvgWrapper(rawSvg));
    const finalSvg = `<svg viewBox="0 0 240 240" xmlns="http://www.w3.org/2000/svg">\n${safeInner}\n</svg>`;
    const filePath = path.join(dir, `${expr}.svg`);
    fs.writeFileSync(filePath, finalSvg, 'utf-8');
    result[expr] = `/uploads/avatars/${safeSlug}/${expr}.svg?v=${version}`;
  }
  return result;
}

export interface AiAvatarGenerationInput {
  name: string;
  lore: CharacterLore;
  appearancePrompt?: string;
  styleTags?: string[];
  currentDraft?: AvatarSvgDraft;
  revisionInstruction?: string;
  targetExpression?: CharacterExpression | 'all';
}

export class AvatarGenerationError extends Error {
  readonly code: 'AVATAR_AI_UNAVAILABLE' | 'AVATAR_GENERATION_FAILED';
  constructor(code: 'AVATAR_AI_UNAVAILABLE' | 'AVATAR_GENERATION_FAILED', message: string) {
    super(message);
    this.name = 'AvatarGenerationError';
    this.code = code;
  }
}

const AVATAR_SVG_SYSTEM_PROMPT = `AVATAR_SVG_GENERATOR
你是专业的「角色多风格矢量 SVG 头像设计师」。
你的任务是根据角色人设和家长提供的外貌/风格说明，严格忠实于指定画风与气质，设计一套辨识度高、结构完全一致的 7 态矢量 SVG 头像。

核心原则与技术规范（必须严格遵守）：
1. 【画风严格服从描述，禁止默认萌化】：
   - 彻底依据「外貌说明、风格标签与角色人设」决定整体画风、脸型与五官比例、线条风格及色彩对比度。
2. 【画布与圆形裁剪安全区】：
   - 画布尺寸为 viewBox="0 0 240 240"，头像最终以圆形裁剪展示，因此所有主体关键元素（头/面罩、耳朵/头盔、发型/帽饰、五官、肩领）必须完整落在以 (120, 120) 为圆心、半径约 96 的安全区域内。
3. 【共用基底 + 7 态表情层架构】（保证 7 个表情外形、配色、配饰 100% 一致）：
   - defs：可选的渐变/裁剪/滤镜等 <defs> 内部元素（不要写 <defs> 外壳标签，id 简洁唯一）
   - baseBehind：符合画风的背景、肩颈服饰、耳朵/头盔、后发、头部轮廓、脸部底色或面罩底壳等共用底层
   - baseFront：可选的覆盖在表情之上的共用前景（例如眼镜框、刘海、帽檐、半透明护目镜反光、额饰等）
   - expressions：7 个表情键（idle, listening, thinking, happy, surprised, comforting, sleepy），每个键只放该状态专属的表情元素与同画风微细节。
4. 【7 态高辨识度表达（完全贴合角色画风）】：
   - 7 个状态在圆形缩略图（48px~140px）中必须一眼可辨，且表达方式严格服从角色画风：
     * 拟人 / 动漫 / 写实 / 古风角色：主要通过眉形角度、眼睑开合、眼神方向与高光、嘴角弧度及微阴影变化来区分 7 态（例如冷峻/沉稳角色的 happy 可表现为自信挑眉与轻勾嘴角，comforting 为目光柔和与克制微笑，而非强行卖萌或加粉色腮红）。
     * 机甲 / 盔甲面罩 / 非拟人 / 抽象角色：通过护目镜或光学眼条形态、发光色温、能量纹路或几何光环变化区分 7 态。
     * 如需辅助情绪标识（如声波纹、思考弧点、星芒、Zzz），必须用**与角色同画风的纯矢量图形**绘制，**严禁使用系统 Emoji 字符**（如 👂/💭/✨/❗/💛），避免破坏画风一致性。
   - 根据角色实际造型自主规划五官/光效坐标，并确保 7 个表情层的坐标与 baseBehind 的面部/面罩结构精准对齐、绝不错位。
5. 【矢量品质与安全红线】：
   - 造型有清晰辨识度与视觉层次（合理使用渐变、明暗面、高光和标志性配饰），避免粗糙的纯圆拼接。
   - 严禁包含 <script>、<iframe>、<foreignObject>、<image>、on* 事件属性或任何外部 URL。
6. 【严格 JSON 输出】：必须只输出一个合法 JSON 对象（不要输出任何额外解释文字），格式如下：
{
  "summary": "20字以内概括造型风格或本次修改点",
  "defs": "...",
  "baseBehind": "...",
  "baseFront": "...",
  "expressions": {
    "idle": "...",
    "listening": "...",
    "thinking": "...",
    "happy": "...",
    "surprised": "...",
    "comforting": "...",
    "sleepy": "..."
  }
}`;

function parseAvatarDraft(raw: string): AvatarSvgDraft | null {
  const obj = parseJsonObject(raw);
  if (!obj) return null;

  const baseBehind = typeof obj.baseBehind === 'string' ? obj.baseBehind.trim() : '';
  if (baseBehind.length < 20) return null;

  const rawExpr = obj.expressions;
  if (!rawExpr || typeof rawExpr !== 'object' || Array.isArray(rawExpr)) return null;
  const exprRecord = rawExpr as Record<string, unknown>;

  const expressions = {} as Record<CharacterExpression, string>;
  for (const key of ALL_EXPRESSIONS) {
    const val = exprRecord[key];
    if (typeof val !== 'string' || val.trim().length < 5) {
      return null;
    }
    expressions[key] = val.trim();
  }

  return {
    summary: typeof obj.summary === 'string' ? obj.summary.trim().slice(0, 80) : undefined,
    defs: typeof obj.defs === 'string' ? obj.defs.trim() : '',
    baseBehind,
    baseFront: typeof obj.baseFront === 'string' ? obj.baseFront.trim() : '',
    expressions,
  };
}

/**
 * Calls the configured avatar_generator LLM runtime to generate or refine
 * a cohesive 7-expression cartoon SVG avatar set.
 */
export async function generateAiCharacterAvatarDraft(
  runtime: BuddyModelRuntime,
  input: AiAvatarGenerationInput,
): Promise<AvatarGenerationPreviewDTO> {
  if (runtime.mode === 'mock') {
    throw new AvatarGenerationError(
      'AVATAR_AI_UNAVAILABLE',
      '当前未配置可用的实时大模型（处于 Mock 模式）。请先在「模型配置」中配置 API Key，或点击下方「使用本地默认模板」。',
    );
  }

  const trimmedAppearance = (input.appearancePrompt ?? '').trim();
  const styleLine =
    input.styleTags && input.styleTags.length > 0
      ? input.styleTags.join('、')
      : '（未额外指定风格标签，请完全依据外貌说明与角色气质自动匹配最合适的画风，切勿默认绘本萌系）';

  let userPrompt: string;
  if (input.currentDraft && input.revisionInstruction?.trim()) {
    const targetHint =
      input.targetExpression && input.targetExpression !== 'all'
        ? `本次重点微调表情：「${input.targetExpression}」（除非修改意见涉及整体造型，否则请保持其他表情与共用底图尽量不变）。`
        : '本次修改可按需要调整共用底图（defs/baseBehind/baseFront）和/或 7 个表情层。';

    userPrompt = `请基于当前已生成的 SVG 头像草稿，按照家长的新修改意见进行精准微调：

【角色信息】
- 名称：${input.name}
- 身份背景：${input.lore.identity}
- 主题色：${input.lore.themeColor}，点缀色：${input.lore.accentColor}
- 原始外貌与画风说明：${trimmedAppearance || '（未单独填写，严格按角色人设与气质设计）'}
- 风格标签：${styleLine}

【本次修改意见】
${input.revisionInstruction.trim()}
${targetHint}

【当前草稿 JSON】
${JSON.stringify(input.currentDraft)}

请输出修改后的完整 JSON（保留未改动部分的一致性，确保所有 7 个表情齐全且合法）。`;
  } else {
    userPrompt = `请为以下角色设计一套风格高度忠实于描述的 7 态矢量 SVG 头像：

【角色信息】
- 名称：${input.name}
- 身份与背景：${input.lore.identity}
- 性格特质：${input.lore.personality.join('、') || '真诚鲜明'}
- 爱好特点：${input.lore.hobbies.join('、') || '探索世界'}
- 主题色：${input.lore.themeColor}，点缀色：${input.lore.accentColor}

【外貌与风格说明（最高优先级）】
- 风格标签：${styleLine}
- 详细说明：${trimmedAppearance || '（未单独填写，请严格根据角色名称、身份背景、性格与配色，创作最贴合其气质与题材的原创形象，切勿默认画成幼龄萌系）'}

请严格按照 JSON 格式输出共用基底与 7 态表情层。`;
  }

  let rawOutput = '';
  try {
    const completion = await runTextCompletion(runtime, {
      sessionId: `avatar_${Date.now()}`,
      systemPrompt: AVATAR_SVG_SYSTEM_PROMPT,
      prompt: userPrompt,
    });
    rawOutput = completion.text;
  } catch (err) {
    const reason = err instanceof Error ? err.message : '模型调用超时或中断';
    throw new AvatarGenerationError(
      'AVATAR_GENERATION_FAILED',
      `AI 生成头像失败：${reason}`,
    );
  }

  const draft = parseAvatarDraft(rawOutput);
  if (!draft) {
    throw new AvatarGenerationError(
      'AVATAR_GENERATION_FAILED',
      'AI 返回的 SVG 结构不完整或无法解析，请重试，或换一个更擅长代码的模型（可在「模型配置 → AI 头像生成」中指定）。',
    );
  }

  const svgs = composeAvatarSvgs(draft);
  return {
    draft,
    svgs,
    promptUsed: trimmedAppearance,
    mode: 'live',
    modelLabel: runtime.model.name,
  };
}

import fs from 'node:fs';
import path from 'node:path';
import { Agent } from '@mariozechner/pi-agent-core';
import type {
  AgeGroup,
  AvatarGenerationPreviewDTO,
  AvatarSvgDraft,
  CanvasVisualType,
  CharacterExpression,
  CharacterLore,
} from '@buddy/shared';
import type { BuddyModelRuntime } from '../agent/modelFactory.js';

export interface CanvasGenerationInput {
  title: string;
  visualType: CanvasVisualType;
  summary: string;
  keyPoints: string[];
  quizQuestion?: string;
  themeColor: string;
  accentColor: string;
  ageGroup?: AgeGroup;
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
 * Wraps an inner HTML/SVG fragment inside a self-contained HTML5 document with a strict
 * zero-network CSP so it can safely render inside <iframe sandbox="allow-scripts">.
 */
export function wrapSandboxedHtml(
  innerHtml: string,
  title: string,
  themeColor = '#3B9EFF',
): string {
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
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<meta http-equiv="Content-Security-Policy" content="${STRICT_SANDBOX_CSP}" />
<title>${escapeHtml(title)}</title>
<style>
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    width: 100%;
    min-height: 100%;
    font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
    background: linear-gradient(145deg, #FFFDF7 0%, #FFF7E8 100%);
    color: #2D3748;
    overflow-x: hidden;
  }
  .canvas-root {
    padding: 16px 20px 20px;
    max-width: 820px;
    margin: 0 auto;
  }
  .canvas-badge {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 4px 12px;
    border-radius: 999px;
    background: ${themeColor}1A;
    color: ${themeColor};
    font-size: 13px;
    font-weight: 700;
    margin-bottom: 10px;
  }
  svg { max-width: 100%; height: auto; display: block; margin: 0 auto; }
  @media print {
    body { background: #ffffff !important; }
    button { display: none !important; }
  }
</style>
</head>
<body>
<div class="canvas-root">
${cleaned}
</div>
</body>
</html>`;
}

function buildFallbackInteractiveCard(input: CanvasGenerationInput): string {
  const pointsHtml = input.keyPoints
    .slice(0, 4)
    .map(
      (pt, idx) => `
      <div class="kp-card" onclick="selectPoint(${idx})" id="kp-${idx}" style="cursor:pointer;padding:12px 14px;border-radius:16px;background:#fff;border:2px solid ${idx === 0 ? input.themeColor : '#F1E8D8'};transition:all .2s ease;box-shadow:0 3px 10px rgba(0,0,0,0.04);">
        <div style="display:flex;align-items:center;gap:8px;font-weight:700;font-size:15px;color:#1F2937;">
          <span style="width:24px;height:24px;border-radius:999px;background:${input.themeColor};color:#fff;display:inline-flex;align-items:center;justify-content:center;font-size:13px;">${idx + 1}</span>
          <span>${escapeHtml(pt)}</span>
        </div>
      </div>`,
    )
    .join('\n');

  const quizHtml = input.quizQuestion
    ? `<div style="margin-top:16px;padding:14px 16px;border-radius:18px;background:#FEF9E7;border:2px dashed #F5C451;">
        <div style="font-weight:700;color:#9A6700;font-size:15px;">🌟 小小思考题</div>
        <div style="margin-top:6px;font-size:15px;color:#374151;">${escapeHtml(input.quizQuestion)}</div>
      </div>`
    : '';

  const inner = `
  <div class="canvas-badge">✨ 科学探索图鉴</div>
  <h2 style="margin:0 0 8px;font-size:22px;color:#1F2937;">${escapeHtml(input.title)}</h2>
  <p style="margin:0 0 14px;font-size:15px;line-height:1.6;color:#4B5563;">${escapeHtml(input.summary)}</p>
  <svg viewBox="0 0 640 210" xmlns="http://www.w3.org/2000/svg" style="border-radius:20px;background:linear-gradient(180deg,#EBF5FF 0%,#FFFDF7 100%);border:2px solid #E5EEF9;margin-bottom:14px;">
    <defs>
      <radialGradient id="sunGlow" cx="50%" cy="50%" r="50%">
        <stop offset="0%" stop-color="${input.accentColor}" stop-opacity="0.95"/>
        <stop offset="100%" stop-color="${input.accentColor}" stop-opacity="0"/>
      </radialGradient>
    </defs>
    <circle cx="550" cy="52" r="46" fill="url(#sunGlow)">
      <animate attributeName="r" values="42;50;42" dur="3.5s" repeatCount="indefinite"/>
    </circle>
    <circle cx="550" cy="52" r="22" fill="${input.accentColor}"/>
    <rect x="36" y="42" width="160" height="122" rx="22" fill="#FFFFFF" stroke="${input.themeColor}" stroke-width="3"/>
    <text x="116" y="92" text-anchor="middle" font-size="34">🔍</text>
    <text x="116" y="132" text-anchor="middle" font-size="16" font-weight="700" fill="#1F2937">观察现象</text>
    <path d="M206 103 L246 103" stroke="${input.themeColor}" stroke-width="4" stroke-linecap="round" stroke-dasharray="6 6">
      <animate attributeName="stroke-dashoffset" values="12;0" dur="1.2s" repeatCount="indefinite"/>
    </path>
    <rect x="256" y="42" width="160" height="122" rx="22" fill="#FFFFFF" stroke="${input.themeColor}" stroke-width="3"/>
    <text x="336" y="92" text-anchor="middle" font-size="34">💡</text>
    <text x="336" y="132" text-anchor="middle" font-size="16" font-weight="700" fill="#1F2937">科学原理</text>
    <path d="M426 103 L466 103" stroke="${input.themeColor}" stroke-width="4" stroke-linecap="round" stroke-dasharray="6 6">
      <animate attributeName="stroke-dashoffset" values="12;0" dur="1.2s" repeatCount="indefinite"/>
    </path>
    <rect x="476" y="42" width="128" height="122" rx="22" fill="#FFFFFF" stroke="${input.accentColor}" stroke-width="3"/>
    <text x="540" y="92" text-anchor="middle" font-size="34">🎉</text>
    <text x="540" y="132" text-anchor="middle" font-size="16" font-weight="700" fill="#1F2937">发现秘密</text>
  </svg>
  <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:10px;">
    ${pointsHtml}
  </div>
  ${quizHtml}
  <script>
    function selectPoint(idx) {
      document.querySelectorAll('.kp-card').forEach(function(el, i) {
        el.style.borderColor = i === idx ? '${input.themeColor}' : '#F1E8D8';
        el.style.transform = i === idx ? 'translateY(-2px)' : 'none';
      });
    }
  </script>`;

  return wrapSandboxedHtml(inner, input.title, input.themeColor);
}

const VISUAL_SYSTEM_PROMPT = `VISUAL_CANVAS_GENERATOR
你是面向青少儿的「互动科普可视化设计师」。
请根据给定的科普主题、目标年龄段、视觉类型和要点，直接输出一段【自包含的 HTML + SVG + 轻量内联 CSS/JS 片段】（不需要 <!DOCTYPE html> 或 <html>/<head>/<body> 标签，只输出内部 <div>/<svg>/<style>/<script>）。

设计规范：
1. 【按主题自动匹配视觉风格，拒绝千篇一律】：
   - 根据题材灵活选择最契合的视觉美学，并结合传入的主题色与点缀色：
     * 太空 / 物理 / 机械 / 科技：深邃星空或工程蓝图卡片风格、精准结构标注与硬朗科技感；
     * 生物 / 地质 / 地理 / 自然：自然博物图鉴风格、剖面结构或清晰生态分层；
     * 历史 / 人文 / 叙事：时间轴或分幕插画风格、脉络清晰；
     * 低龄启蒙 / 童话生活：温暖明快绘本风格。
   - 保证文字与背景高对比度、清晰易读（正文 >= 15px），整体代码精炼完整（建议控制在 150~220 行以内，完整闭合所有标签，绝不截断）。
2. 【按 visualType 差异化版式】：
   - diagram（原理图解）：大尺寸核心原理/结构 SVG（含清晰箭头与中文标注、1~2 个精准表现原理的轻量 CSS/SVG 动画）+ 可点击的分步原理解说卡。
   - comparison（对比卡片）：左右对照式 SVG 视觉图 + 可点击切换的维度对比项，直观突出差异。
   - story（演进/故事）：分阶段时间线或步骤演进卡片，点击不同节点切换对应画面说明或展开细节。
   - interactive（互动实验）：提供可点击/切换档位的迷你互动演示（如改变条件观察 SVG 部件状态与结论同步变化）。
3. 【SVG 排版稳健性】：
   - SVG 必须包含明确 viewBox（建议 0 0 640 240 左右），四周留足安全边距，**严禁文字相互重叠、遮挡图形或超出 viewBox 被裁切**；图内标签简短精准（每条 <= 8 字，字号 >= 13px）。
4. 【可靠交互与视觉反馈】：
   - 必须包含清晰可点的互动元素（例如点击知识点/步骤切换上方解说区、点击实验按钮切换状态、点击“查看小问题思路”展开提示），且当前选中项有明确高亮边框/底色反馈。
   - 内联 <script> 必须写完整，优先使用内联 onclick="..." 或立即执行函数 (function(){ ... })() 绑定事件（不要只依赖 DOMContentLoaded），避免语法错误。
5. 【安全与纯输出】：严禁引用任何外部 URL、CDN、字体或图片，所有样式、SVG 和脚本必须完全内联；直接输出 HTML 片段，不要输出多余解释文字。`;

function extractHtmlFragment(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:html|svg)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) return fenced[1].trim();
  return trimmed;
}

/**
 * Generates an interactive sandboxed HTML+SVG science canvas asynchronously
 * so real-time voice playback is never stalled.
 */
export async function generateInteractiveCanvas(
  runtime: BuddyModelRuntime,
  input: CanvasGenerationInput,
): Promise<string> {
  if (runtime.mode === 'mock') {
    return buildFallbackInteractiveCard(input);
  }

  let rawOutput = '';
  const visualAgent = new Agent({
    sessionId: `visual_${Date.now()}`,
    initialState: {
      systemPrompt: VISUAL_SYSTEM_PROMPT,
      model: runtime.model,
      thinkingLevel: runtime.thinkingLevel,
      tools: [],
      messages: [],
    },
    streamFn: runtime.streamFn,
    getApiKey: runtime.getApiKey,
  });

  const unsub = visualAgent.subscribe((ev) => {
    if (ev.type === 'message_update' && ev.assistantMessageEvent.type === 'text_delta') {
      rawOutput += ev.assistantMessageEvent.delta;
    }
  });

  const ageGuidance =
    input.ageGroup === '2yo'
      ? '2 岁学龄前宝宝（图形极大清晰、高对比色彩、每处文字不超过 6 个字、超大点击按钮）'
      : '7 岁小学低年级孩子（结构清晰、逻辑直观、有探索感与专业趣味，避免低幼化）';

  try {
    await visualAgent.prompt(
      `请为以下主题制作一张互动科普画布（根据主题自动匹配最合适的视觉画风，按类型设计对应版式）：
- 目标对象：${ageGuidance}
- 标题：${input.title}
- 视觉类型（visualType）：${input.visualType}
- 核心摘要：${input.summary}
- 关键知识点：${input.keyPoints.join('；')}
- 趣味小问题：${input.quizQuestion ?? '无'}
- 参考主题色：${input.themeColor}，点缀色：${input.accentColor}`,
    );
  } catch {
    return buildFallbackInteractiveCard(input);
  } finally {
    unsub();
  }

  const fragment = extractHtmlFragment(rawOutput);
  const hasBrokenSvg = fragment.includes('<svg') && !fragment.includes('</svg>');
  const hasBrokenScript = fragment.includes('<script') && !fragment.includes('</script>');
  if (
    fragment.length < 60 ||
    (!fragment.includes('<svg') && !fragment.includes('<div')) ||
    hasBrokenSvg ||
    hasBrokenScript
  ) {
    return buildFallbackInteractiveCard(input);
  }

  return wrapSandboxedHtml(fragment, input.title, input.themeColor);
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
   - 彻底依据「外貌说明、风格标签与角色人设」决定整体画风、脸型与五官比例、线条风格（锐利硬朗、动漫精致、科幻机甲几何、国风水墨笔触、复古像素、写实插画或圆润绘本）及色彩对比度。
   - **严禁将未要求萌系的角色自动画成“大圆脸 + 豆豆眼 + 粉色腮红 + 可爱角标”的幼龄 Q 版模板**！
   - 仅当外貌说明或风格标签明确要求萌系/Q版/可爱绘本时，才使用圆润 Q 版比例与腮红；若描述偏向酷炫、冷峻、写实、科幻、古风、极简或成熟专业，必须坚决保留其棱角、比例与气场。
2. 【画布与圆形裁剪安全区】：
   - 画布尺寸为 viewBox="0 0 240 240"，头像最终以圆形裁剪展示，因此所有主体关键元素（头/面罩、耳朵/头盔、发型/帽饰、五官、肩领）必须完整落在以 (120, 120) 为圆心、半径约 96 的安全区域内。
3. 【共用基底 + 7 态表情层架构】（保证 7 个表情外形、配色、配饰 100% 一致）：
   - defs：可选的渐变/裁剪/滤镜等 <defs> 内部元素（不要写 <defs> 外壳标签，id 简洁唯一）
   - baseBehind：符合画风的背景、肩颈服饰、耳朵/头盔、后发、头部轮廓、脸部底色或面罩底壳等共用底层（不要画随表情变化的眼睛、眉毛、嘴巴或面罩光效）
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
    // Try extracting the outermost { ... } block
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

function parseAvatarDraft(raw: string): AvatarSvgDraft | null {
  const obj = extractJsonObject(raw);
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
  const avatarAgent = new Agent({
    sessionId: `avatar_${Date.now()}`,
    initialState: {
      systemPrompt: AVATAR_SVG_SYSTEM_PROMPT,
      model: runtime.model,
      thinkingLevel: runtime.thinkingLevel,
      tools: [],
      messages: [],
    },
    streamFn: runtime.streamFn,
    getApiKey: runtime.getApiKey,
  });

  const unsub = avatarAgent.subscribe((ev) => {
    if (ev.type === 'message_update' && ev.assistantMessageEvent.type === 'text_delta') {
      rawOutput += ev.assistantMessageEvent.delta;
    }
  });

  try {
    await avatarAgent.prompt(userPrompt);
  } catch (err) {
    const reason = err instanceof Error ? err.message : '模型调用超时或中断';
    throw new AvatarGenerationError(
      'AVATAR_GENERATION_FAILED',
      `AI 生成头像失败：${reason}`,
    );
  } finally {
    unsub();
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

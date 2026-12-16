import fs from 'node:fs';
import path from 'node:path';
import { Agent } from '@mariozechner/pi-agent-core';
import type { CanvasVisualType, CharacterExpression } from '@buddy/shared';
import type { BuddyModelRuntime } from '../agent/modelFactory.js';

export interface CanvasGenerationInput {
  title: string;
  visualType: CanvasVisualType;
  summary: string;
  keyPoints: string[];
  quizQuestion?: string;
  themeColor: string;
  accentColor: string;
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
你是面向 7 岁小学低年级儿童的「互动科普绘本视觉设计师」。
请根据给定的科普主题和要点，直接输出一段【自包含的 HTML + SVG + 轻量内联 CSS/JS 片段】（不需要 <!DOCTYPE html> 或 <html>/<head>/<body> 标签，只输出内部 <div>/<svg>/<style>/<script>）。

设计规范：
1. 绘本般温暖柔和的大圆角视觉，中文大字号（>= 15px），清晰好读，代码紧凑精炼（总代码控制在 160 行以内，保证 3 秒内完整输出绝不截断）。
2. 核心区域包含一张结构清晰、色彩柔和的 SVG 矢量示意图（含 viewBox、清晰中文标注、1~2 个轻量 CSS/SVG 动画）。
3. 必须包含清晰可点的互动元素（例如：点击下方 3 个知识点卡片切换上方趣味原理解说框，以及点击“查看小问题提示”展开答案），并在末尾完整写出内联 <script>...</script> 绑定点击事件（优先使用内联 onclick="..." 或直接立即执行的 <script>，不要只依赖 DOMContentLoaded）。
4. 严禁引用任何外部 URL、CDN、字体或图片，所有样式、SVG 和脚本必须完全内联。
5. 直接输出 HTML 片段，不要输出多余解释文字。`;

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

  try {
    await visualAgent.prompt(
      `请为以下主题制作一张适合 7 岁孩子的互动科普画布：
- 标题：${input.title}
- 类型：${input.visualType}
- 核心摘要：${input.summary}
- 关键知识点：${input.keyPoints.join('；')}
- 趣味小问题：${input.quizQuestion ?? '无'}
- 主题色：${input.themeColor}，点缀色：${input.accentColor}`,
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

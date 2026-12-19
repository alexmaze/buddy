import type { Scene } from '@buddy/shared';
import { wrapSandboxedHtml } from './visualGenerator.js';

const cloud = `<rect width="480" height="210" fill="#dff4ff"/>
  <circle cx="365" cy="62" r="37" fill="#ffce61"/>
  <path fill="white" transform="translate(199 105) scale(1.95)" d="M-48 20C-72 20-73-10-48-9C-43-32-12-34-4-21C16-43 42-26 43-10C75-17 82 20 56 20Z"/>
  <g class="detail"><circle cx="280" cy="100" r="83" fill="#f4fcff" stroke="#4178b1" stroke-width="8"/>
  <path d="M340 160L380 200" stroke="#4178b1" stroke-width="15" stroke-linecap="round"/>
  ${Array.from({ length: 26 }, (_, k) => `<circle cx="${280 + Math.cos(k * 2.4) * 13 * Math.sqrt(k)}" cy="${100 + Math.sin(k * 2.4) * 13 * Math.sqrt(k)}" fill="#8dccf9" r="8"/>`).join('')}</g>`;

const tracks = `<rect width="480" height="210" fill="#ffebcd"/>
  <g transform="translate(120 109) rotate(-8)" fill="#966044">
    <ellipse cx="-38" cy="-21" rx="14" ry="19" transform="rotate(-20 -38 -21)"/>
    <ellipse cx="38" cy="-21" rx="14" ry="19" transform="rotate(20 38 -21)"/>
    <ellipse cx="-14" cy="-44" rx="13" ry="19"/><ellipse cx="14" cy="-44" rx="13" ry="19"/>
    <path d="M-38 22Q0-37 38 22Q52 58 10 46Q0 42-10 46Q-52 58-38 22"/>
  </g>
  <path transform="translate(365 110) rotate(9)" stroke="#916043" stroke-linecap="round" fill="none" stroke-width="13" d="M0 43V-61M-46-40L0 5L46-40"/>
  <g stroke-width="5" fill="none" stroke-dasharray="10 5">
    <circle class="first" cx="120" cy="105" r="85" stroke="#329c68"/>
    <circle class="detail" cx="365" cy="105" r="85" stroke="#d58221"/>
  </g>`;

const space = `<rect width="480" height="210" fill="#343164"/>
  ${Array.from({ length: 45 }, (_, k) => `<circle cx="${(k * 71) % 476}" cy="${(k * 41) % 208}" r="1.6" fill="white"/>`).join('')}
  <g class="planet" transform="translate(240 107) scale(1.52) rotate(-18)">
    <circle r="54" fill="#ffd784"/>
    <path d="M-52-12Q0 4 52-12M-48 21Q0 36 48 21" fill="none" stroke="#ec9a5a" stroke-width="10"/>
    <path d="M-51-12C-166 1-69 34 66 14Q149-1 51-12" stroke="#fff5d7" stroke-width="12" fill="none"/>
  </g>
  <g class="detail">${Array.from({ length: 24 }, (_, k) => `<path transform="translate(${140 + ((k * 73) % 326)} ${28 + ((k * 37) % 165)}) rotate(${k * 25}) scale(${((k % 3) + 1) * 0.45})" d="M-9 0L0-13L14-9L11 6L0 12Z" fill="#e2f4ff" stroke="#94c3ef" stroke-width="3"/>`).join('')}</g>`;

const scenes = {
  cloud: {
    art: cloud,
    fact: '云里有微小的水滴或冰晶。外形像棉花糖，走进去像进了雾，手抓不住一团云。',
    question: '看看谁藏在云里？',
    labels: ['一朵云', '放大看'],
    responses: ['你觉得云摸起来像什么？', '有些云里藏着许许多多的小水滴，也有的云里有小冰晶。'],
  },
  tracks: {
    art: tracks,
    fact: '只知道脚印小，不能断定是谁的。可以提示找一找有没有小肉垫的印子，不要假装已经看到了。',
    question: '哪一个是小猫的脚印？',
    labels: ['左边', '右边'],
    responses: ['左边有小肉垫！右边细细的趾印是小鸟留下的。', '右边是小鸟的脚印，再看看左边的小肉垫！'],
  },
  space: {
    art: space,
    fact: '土星环主要由许多绕土星运行的冰粒和冰块组成，反射阳光才显得亮。不是一圈星星。',
    question: '从飞船的窗户往外看！',
    labels: ['远远看', '靠近看'],
    responses: ['远远看去，土星像戴着一顶宽边帽。', '靠近才看见，光环里有好多绕着土星转的小冰块。'],
  },
};

export function invitationFact(scene: Scene) {
  return scene === 'custom' ? undefined : scenes[scene].fact;
}

// Only static scene content is interpolated here. The title is escaped by the sandbox wrapper.
export function invitationCanvas(scene: Exclude<Scene, 'custom'>, title: string) {
  const { art, question, labels, responses } = scenes[scene];
  return wrapSandboxedHtml(
    `
    <style>
      .canvas-root{text-align:center;display:grid;gap:12px;align-content:center;min-height:100vh}
      svg{width:100%;height:min(54vh,340px);border-radius:20px;cursor:pointer}
      p{margin:0;font-size:clamp(15px,3vw,19px)}
      button{font:inherit;font-weight:600;border:2px solid #f1dbae;border-radius:24px;padding:8px 20px;background:var(--bg);color:var(--ink);min-height:44px}
      button[aria-pressed=true]{background:#ffedb3;color:#673813;border-color:#f3b030}
      .detail,.first{display:none}
      [data-pick="0"] .first,[data-pick="1"] .detail{display:inline}
      [data-pick="1"] .planet{transform:translate(25px,100px) scale(2) rotate(-18deg)}
    </style>
    <svg viewBox="0 0 480 210" aria-label="${question}">${art}</svg>
    <p aria-live="polite">${question}</p>
    <div>${labels.map((label) => `<button aria-pressed="false">${label}</button>`).join(' ')}</div>
    <script>
      const root=document.querySelector('.canvas-root'), choices=root.querySelectorAll('button');
      function choose(i){
        root.dataset.pick=i;
        root.querySelector('p').textContent=${JSON.stringify(responses)}[i];
        choices.forEach((el,j)=>el.setAttribute('aria-pressed',String(j===i)));
      }
      choices.forEach((el,i)=>el.onclick=()=>choose(i));
      root.querySelector('svg').onclick=e=>{
        const rect=e.currentTarget.getBoundingClientRect();
        choose(${scene === 'tracks' ? 'Number(e.clientX>rect.left+rect.width/2)' : "Number(root.dataset.pick!=='1')"});
      };
    </script>`,
    title,
  );
}

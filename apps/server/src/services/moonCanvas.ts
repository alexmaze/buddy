import { wrapSandboxedHtml } from './visualGenerator.js';

// Only route basic phase comparisons here. Other requests, such as eclipses,
// eight-phase diagrams or orbital models, still use the general canvas.
export function isBasicMoonDiagram(text: string): boolean {
  if (/月食|日食|轨道|八种|八个|八大|8种|眉月|凸月|故事|绘本|海报|诗歌|月相日历/u.test(text))
    return false;
  return /月相(?:变化|图|对比|示意|演示|周期)|新月.{0,24}满月|上弦月.{0,24}下弦月/u.test(text);
}

const phases = [
  { name: '新月', lit: 0, note: '亮的一面背向我们，几乎看不到月亮。' },
  { name: '上弦月', lit: 50, note: '亮的部分越来越多，已经能看到半个圆。' },
  { name: '满月', lit: 100, note: '朝向我们的这一面几乎全被太阳照亮了。' },
  { name: '下弦月', lit: 50, note: '亮的部分越来越少，又只看到半个圆了。' },
] as const;

export function moonPhaseCanvas(): string {
  const cards = phases
    .map(
      ({ name, lit, note }, i) =>
        `<button class="moon-card" data-phase="${i}" aria-pressed="${i === 0}" data-note="${note}" data-lit="${lit}">
       <span class="moon" aria-hidden="true"></span>${name}</button>`,
    )
    .join('');
  return wrapSandboxedHtml(
    `<style>
    .night{background:radial-gradient(ellipse at top,#334773,#141e37);color:#fff;border-radius:22px;text-align:center;padding:18px 10px}
    h2{font-size:20px;margin:0 0 12px} .moon{display:block;width:36px;aspect-ratio:1;border-radius:50%;margin:0 auto 6px;
      background:linear-gradient(90deg,var(--left) 50%,var(--right) 50%);box-shadow:0 0 0 1px #8292af}
    [data-phase]{--left:#1a2540;--right:#1a2540}
    [data-phase="1"],[data-phase="2"]{--right:#ffedb2}
    [data-phase="2"],[data-phase="3"]{--left:#ffedb2}
    #stage .moon{width:min(33vw,148px);margin:14px auto;box-shadow:0 0 0 1px #91a7ce,0 0 30px #fff3bd33}
    #note{min-height:3.2em;margin:6px auto 0;max-width:23em}
    .choices{display:grid;grid-template-columns:repeat(4,1fr);gap:5px;margin:14px 0 8px}
    button{font:inherit;font-weight:600;border-radius:16px;border:2px solid #94a3b844;padding:12px 0 8px;cursor:pointer;color:var(--ink);background:var(--bg)}
    button[aria-pressed=true]{background:#fff2cc;border-color:#e4ad3d;color:#643900}
    small{display:block;color:var(--ink);text-align:center}
  </style>
  <section class="night" id="stage" aria-live="polite" data-phase="0">
    <h2>新月</h2><span class="moon" aria-hidden="true"></span>
    <strong>看见的月面有 <span id="lit">0</span>% 是亮的</strong>
    <p id="note">${phases[0].note}</p>
  </section>
  <div class="choices">${cards}</div>
  <small>点一点，看看四种月相。图中朝向以北半球常见视角为例。</small>
  <script>
    const stage=document.getElementById('stage');
    const buttons=document.querySelectorAll('.moon-card');
    for(const button of buttons)button.onclick=()=>{
      stage.dataset.phase=button.dataset.phase;
      stage.querySelector('h2').textContent=button.textContent.trim();
      document.getElementById('lit').textContent=button.dataset.lit;
      document.getElementById('note').textContent=button.dataset.note;
      for(const other of buttons)other.setAttribute('aria-pressed',String(other===button));
    };
  </script>`,
    '四种月相',
  );
}

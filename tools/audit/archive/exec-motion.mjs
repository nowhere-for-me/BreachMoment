import puppeteer from 'puppeteer-core';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const W = Number(process.env.W || 412), H = Number(process.env.H || 915);
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: true,
  args: ['--no-sandbox','--disable-dev-shm-usage','--disable-gpu','--autoplay-policy=no-user-gesture-required'] });
const ctx = await browser.createBrowserContext();
const page = await ctx.newPage();
await page.setViewport({ width: W, height: H, deviceScaleFactor: 2 });
await page.goto('http://127.0.0.1:8131/index.html', { waitUntil: 'load' });
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: 'load' });
await sleep(700);
await page.evaluate(() => document.querySelector('#btn-start-action').click());
await sleep(500);
for (let i=0;i<120;i++){
  const st = await page.evaluate(() => ({ diff: document.querySelectorAll('[data-difficulty]').length, cand: document.querySelectorAll('[data-recruit-candidate]').length, modal: !!document.querySelector('.modal'), active: [...document.querySelectorAll('.screen')].find(el=>el.classList.contains('active'))?.id }));
  if (st.active === 'screen-home' && !st.modal) break;
  if (st.diff>0){ await page.evaluate(()=>document.querySelectorAll('[data-difficulty]')[0].click()); await sleep(600); continue; }
  if (st.cand>0){ await page.evaluate(()=>document.querySelectorAll('[data-recruit-candidate]')[0].click()); await sleep(420); continue; }
  await sleep(250);
}
await sleep(600);
await page.evaluate(() => { const n=[...document.querySelectorAll('[data-node]')].find(el=>el.getBoundingClientRect().width>0); if(n) n.click(); });
await sleep(900);
await page.evaluate(() => { const b=document.querySelector('#btn-execute'); if(b) b.click(); });
await sleep(500);
const t0 = Date.now();
await page.evaluate(() => { const b=document.querySelector('[data-go]'); if(b) b.click(); });

/* 安装采样器：记录单位位置写入间隔、朝向变化、core 位移、svg 抖动 */
await page.evaluate(() => {
  window.__M = { pos: [], arrow: [], recoil: 0, shake: 0, start: performance.now() };
  const seen = new WeakMap();
  const mo = new MutationObserver((recs) => {
    for (const r of recs) {
      const el = r.target;
      if (!(el instanceof Element)) continue;
      if (el.classList.contains('tac-unit')) {
        const tr = el.style.transform || '';
        if (tr && seen.get(el) !== tr) { seen.set(el, tr); window.__M.pos.push(performance.now()); }
      } else if (el.classList.contains('tac-facing')) {
        window.__M.arrow.push(performance.now());
      } else if (el.classList.contains('tac-core') && el.style.transform) {
        window.__M.recoil++;
      } else if (el.id === 'tac-view' && el.style.transform) {
        window.__M.shake++;
      }
    }
  });
  mo.observe(document.querySelector('#tac-view').parentNode, { subtree: true, attributes: true, attributeFilter: ['style', 'transform'] });
});

await sleep(16000);
const m = await page.evaluate(() => window.__M);
/* 同帧多单位会写入多条记录：按毫秒去重后再算帧间隔 */
const frames = [...new Set(m.pos.map((t) => Math.round(t)))];
const gaps = [];
for (let i = 1; i < frames.length; i++) gaps.push(frames[i] - frames[i-1]);
gaps.sort((a,b)=>a-b);
const q = (p) => gaps.length ? +gaps[Math.floor(gaps.length*p)].toFixed(0) : 0;
console.log('位置更新帧数', frames.length, '| 帧间隔 P10/P50/P90', q(0.1), q(0.5), q(0.9), 'ms');
console.log('朝向更新', m.arrow.length, '次 | 后坐', m.recoil, '次 | 抖屏', m.shake, '次');
const finite = gaps.filter(g => g > 0 && g < 1000);
const fast = finite.filter(g => g < 40).length;
console.log('短于 40ms 的连写比例', (fast / Math.max(1, finite.length) * 100).toFixed(1) + '%');
await browser.close();

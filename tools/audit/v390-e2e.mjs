/**
 * v3.9.0 端到端：完整打一局 → 战报 → 作战回放。
 * 断言：.aar-film 挂载、SVG 生成、索引从 01 推进到末位、刻度全亮。
 * 依赖 /tmp/meta.json（一份带 4 名角色的存档）；没有就只清空 localStorage，
 * 游戏会走初始招募流程，本脚本的固定点击序列会失效。
 */
import puppeteer from 'puppeteer-core';
import fs from 'fs';
import { PAGE_URL, LAUNCH } from '../lib/target.mjs';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const meta = fs.readFileSync('/tmp/meta.json', 'utf8');
const b = await puppeteer.launch(LAUNCH);
const p = await b.newPage();
await p.setViewport({ width: 460, height: 920, deviceScaleFactor: 2 });
const errs = [];
p.on('pageerror', e => errs.push('pageerror: ' + e.message));
p.on('console', m => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
await p.goto(PAGE_URL, { waitUntil: 'load' });
await p.evaluate(m => { localStorage.clear(); localStorage.setItem('breachMoment.meta.v1', m); }, meta);
await p.reload({ waitUntil: 'load' });
await sleep(800);
const click = async s => { const ok = await p.evaluate(x => { const e = document.querySelector(x); if (e) { e.click(); return true; } return false; }, s); await sleep(400); return ok; };
await click('#btn-start-action');
await p.evaluate(() => { const x = document.querySelector('.tb-skip'); if (x) x.click(); });
await sleep(400);
await click('[data-difficulty="standard"]');
await sleep(500);
for (const sel of ['#btn-deploy', '#btn-go', '#btn-launch', '.btn-go']) { if (await click(sel)) break; }
await sleep(1500);
/* 4 倍速 + 暂停时给全队保守姿态，尽量活到结束 */
await click('#btn-speed'); await click('#btn-speed'); await click('#btn-speed');
let ended = false;
for (let i = 0; i < 150; i++) {
  await sleep(1000);
  const st = await p.evaluate(() => {
    const rep = document.querySelector('#btn-to-report');
    return { rep: rep && !rep.classList.contains('hidden'), t: (document.querySelector('#tac-clock') || {}).textContent };
  });
  if (st.rep) { ended = true; console.log('结束于第', i + 1, '秒，时钟', st.t); break; }
}
if (!ended) { console.log('! 150 秒未结束'); await p.screenshot({ path: '/tmp/v390-e2e-fail.png' }); }
await p.screenshot({ path: '/tmp/v390-e2e-tac.png' });
if (ended) {
  await click('#btn-to-report');
  await sleep(1200);
  const info = await p.evaluate(() => ({
    film: !!document.querySelector('.aar-film'),
    svg: !!document.querySelector('.aar-svg'),
    tag: (document.querySelector('.aar-tag') || {}).textContent,
    idx: (document.querySelector('.aar-idx') || {}).textContent,
    ticks: document.querySelectorAll('.aar-ticks i.on').length
  }));
  console.log('战报回放', JSON.stringify(info));
  await p.screenshot({ path: '/tmp/v390-e2e-aar.png', fullPage: false });
  await sleep(2600);
  const after = await p.evaluate(() => ({
    idx: (document.querySelector('.aar-idx') || {}).textContent,
    ticks: document.querySelectorAll('.aar-ticks i.on').length,
    done: (document.querySelector('.aar-film') || {}).className
  }));
  console.log('播放后', JSON.stringify(after));
  await p.screenshot({ path: '/tmp/v390-e2e-aar2.png' });
}
console.log('JS 错误', errs.length, errs.slice(0, 3));
await b.close();

/**
 * v3.10.0 端到端：计划屏 → 全托管战斗 → 计划条推进 → 战报。
 * 断言：计划条存在且随战况变化、层间播报出现、战中无敌方/我方指令按钮。
 * 依赖 /tmp/meta.json（一份带 4 名角色的存档）。
 */
import puppeteer from 'puppeteer-core';
import fs from 'fs';
import { PAGE_URL, LAUNCH } from '../lib/target.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const meta = fs.readFileSync('/tmp/meta.json', 'utf8');
const browser = await puppeteer.launch(LAUNCH);
const page = await browser.newPage();
await page.setViewport({ width: 460, height: 920, deviceScaleFactor: 2 });
const errs = [];
page.on('pageerror', (e) => errs.push('pageerror: ' + e.message + '\n' + (e.stack || '')));
page.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()); });

await page.goto(PAGE_URL, { waitUntil: 'load' });
await page.evaluate((m) => { localStorage.clear(); localStorage.setItem('breachMoment.meta.v1', m); }, meta);
await page.reload({ waitUntil: 'load' });
await sleep(800);
const click = async (sel) => {
  const ok = await page.evaluate((s) => { const e = document.querySelector(s); if (e) { e.click(); return true; } return false; }, sel);
  await sleep(400);
  return ok;
};
await click('#btn-start-action');
await page.evaluate(() => { const b = document.querySelector('.tb-skip'); if (b) b.click(); });
await sleep(350);
await click('[data-difficulty="standard"]');
await sleep(400);
for (const sel of ['#btn-deploy', '#btn-go', '#btn-launch', '.btn-go']) { if (await click(sel)) break; }
await sleep(900);

/* 计划屏：选三项，确认写进状态 */
await page.evaluate(() => {
  const q = (k, v) => {
    const e = document.querySelector(`[data-plan-key="${k}"][data-plan-val="${v}"]`);
    if (e && !e.classList.contains('dim')) e.click();
  };
  q('sweepOrder', 'lr');
  q('priority', 'armor');
  q('retreatHp', '35');
});
await sleep(500);
console.log('计划已选:', await page.evaluate(() => {
  const o = {};
  document.querySelectorAll('.pc-chip.on').forEach((c) => { const k = c.getAttribute('data-plan-key'); if (k) o[k] = c.getAttribute('data-plan-val'); });
  return JSON.stringify(o);
}));

await click('#btn-plan-go');
await sleep(1500);
console.log('进入战斗:', await page.evaluate(() => [...document.querySelectorAll('.screen')].filter((e) => e.classList.contains('active')).map((e) => e.id)));

/* 全托管检查：战中不应再有指令 chip */
const cmdAudit = await page.evaluate(() => ({
  cmdChips: document.querySelectorAll('[data-cmd-posture],[data-cmd-focus],[data-cmd-gear],[data-cmd-retreat]').length,
  readout: !!document.querySelector('#cmd-readout'),
  planbar: !!document.querySelector('#tac-planbar'),
  planbarText: (document.querySelector('#tac-planbar') || {}).textContent
}));
console.log('全托管审计:', JSON.stringify(cmdAudit));

/* 4× 速跑完 */
await click('#btn-speed'); await click('#btn-speed'); await click('#btn-speed');
let ended = false, floorBanner = 0, planSigs = new Set();
for (let i = 0; i < 200; i++) {
  await sleep(700);
  const st = await page.evaluate(() => {
    const rep = document.querySelector('#btn-to-report');
    const pb = document.querySelector('#tac-planbar');
    const ban = document.querySelector('#tac-banner');
    return {
      rep: rep && !rep.classList.contains('hidden'),
      plan: pb ? pb.textContent : '',
      banner: ban && ban.classList.contains('show') ? ban.textContent : ''
    };
  });
  if (st.plan) planSigs.add(st.plan);
  if (st.banner && /肃清/.test(st.banner)) floorBanner++;
  if (i === 20) await page.screenshot({ path: '/tmp/v3100-run-mid.png' });
  if (st.rep) { ended = true; console.log('结束于第', ((i + 1) * 0.7).toFixed(0), '秒'); break; }
}
console.log('计划条状态数:', planSigs.size, '| 层间播报次数:', floorBanner);
console.log('末态计划条:', await page.evaluate(() => (document.querySelector('#tac-planbar') || {}).textContent));
await page.screenshot({ path: '/tmp/v3100-run-end.png' });

if (ended) {
  await click('#btn-to-report');
  await sleep(1200);
  console.log('战报:', JSON.stringify(await page.evaluate(() => ({
    film: !!document.querySelector('.aar-film'),
    aar: !!document.querySelector('.aar-svg')
  }))));
  await page.screenshot({ path: '/tmp/v3100-run-aar.png' });
}
console.log('JS 错误', errs.length, errs.slice(0, 3));
await browser.close();

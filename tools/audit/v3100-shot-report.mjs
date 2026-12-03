/**
 * v3.10.0 战报截图：只跑「进战斗 → 等到 debrief → 拍图」这一条路径。
 * 与 v3100-shots.mjs 分开，是因为战报要等一整局打完（3~5 分钟），
 * 混在流程脚本里会把前面的截图也拖长。
 */
import puppeteer from 'puppeteer-core';
import fs from 'fs';
import { PAGE_URL, LAUNCH } from '../lib/target.mjs';

const OUT = '/workspace/当前版本-v3.10.0/截图/';
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const meta = fs.readFileSync('/tmp/meta.json', 'utf8');

const browser = await puppeteer.launch(LAUNCH);
const page = await browser.newPage();
await page.setViewport({ width: 460, height: 920, deviceScaleFactor: 2 });
const errs = [];
page.on('pageerror', (e) => errs.push('pageerror: ' + e.message));

const click = async (sel, wait = 350) => {
  const ok = await page.evaluate((s) => {
    const e = document.querySelector(s);
    if (e) { e.click(); return true; }
    return false;
  }, sel);
  await sleep(wait);
  return ok;
};

await page.goto(PAGE_URL, { waitUntil: 'load' });
await page.evaluate((m) => { localStorage.clear(); localStorage.setItem('breachMoment.meta.v1', m); }, meta);
await page.reload({ waitUntil: 'load' });
await sleep(900);
await page.evaluate(() => { const b = document.querySelector('.tb-skip'); if (b) b.click(); });
await sleep(350);
await click('#btn-start-action', 600);
await click('[data-difficulty="standard"]', 600);
for (const sel of ['#btn-deploy', '#btn-go', '#btn-launch', '.btn-go']) {
  if (await click(sel, 900)) break;
}
/* 计划用默认（不点任何 chip），战报里能看到「计划回执」那一段 */
await click('#btn-plan-go', 1500);
/* 倍速是 toggle，不是累加——点两次等于回到 1×。点一次并确认。 */
await click('#btn-speed', 300);
console.log('倍速:', await page.evaluate(() => (document.querySelector('#btn-speed') || {}).textContent));

const t0 = Date.now();
let got = false;
for (let i = 0; i < 3200; i++) {
  const st = await page.evaluate(() => {
    const b = document.querySelector('#btn-to-report');
    return {
      sc: [...document.querySelectorAll('.screen')].filter((e) => e.classList.contains('active')).map((e) => e.id).join(','),
      /* 战斗结束不会自动跳转，只亮出「查看战报」按钮——不点它就永远停在战场 */
      ready: !!b && !b.classList.contains('hidden'),
      bar: (document.querySelector('#tac-planbar') || {}).textContent || ''
    };
  });
  if (st.ready) { await click('#btn-to-report', 1200); }
  const sc = st.sc;
  if (sc.indexOf('debrief') >= 0 || st.ready) {
    console.log('结算用时 ' + Math.round((Date.now() - t0) / 1000) + 's');
    await sleep(1600);            /* 等战报的数字滚动与回放卡落位 */
    await page.screenshot({ path: OUT + '06-战报.png' });
    console.log('  ✓ 06-战报.png');
    /* 往下滚一屏，拍回放与明细 */
    await page.evaluate(() => {
      const s = document.querySelector('#screen-debrief .screen-body') || document.querySelector('#screen-debrief');
      if (s) s.scrollTop = s.scrollHeight;
    });
    await sleep(700);
    await page.screenshot({ path: OUT + '07-战报回放.png' });
    console.log('  ✓ 07-战报回放.png');
    got = true;
    break;
  }
  await sleep(150);
}
if (!got) console.log('  ✗ 未等到结算，用时 ' + Math.round((Date.now() - t0) / 1000) + 's');
console.log('JS 错误 ' + errs.length + (errs.length ? '\n' + errs.slice(0, 3).join('\n') : ''));
await browser.close();

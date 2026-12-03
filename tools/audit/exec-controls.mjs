/**
 * 战术屏控制对账（v3.5 口径）
 * 验证：暂停 / 时钟停住 / 倍速 / 日志折叠 / 撤离结算
 * 用法：node tools/audit/exec-controls.mjs [url]
 *      先起服务：node tools/lib/serve.mjs（默认 8131）
 */
import puppeteer from 'puppeteer-core';
import { PAGE_URL, LAUNCH } from '../lib/target.mjs';

const URL = process.argv[2] || PAGE_URL;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await puppeteer.launch(LAUNCH);
const page = await browser.newPage();
await page.setViewport({ width: 915, height: 412 });
const errs = [];
page.on('pageerror', (e) => errs.push(e.message));
await page.evaluateOnNewDocument(() => { try { localStorage.clear(); } catch (e) { /* ignore */ } });
await page.goto(URL, { waitUntil: 'load' });
await sleep(500);

/* 开新局：难度与招募的顺序随版本变，统一轮询 */
await page.evaluate(() => document.querySelector('#btn-start-action').click());
await sleep(400);
for (let i = 0; i < 240; i++) {
  const st = await page.evaluate(() => ({
    diff: document.querySelectorAll('[data-difficulty]').length,
    cand: document.querySelectorAll('[data-recruit-candidate]').length,
    active: [...document.querySelectorAll('.screen')].find((el) => el.classList.contains('active'))?.id,
    modal: !!document.querySelector('.modal')
  }));
  if (st.active === 'screen-home' && !st.modal) break;
  if (st.diff > 0) { await page.evaluate(() => document.querySelectorAll('[data-difficulty]')[0].click()); await sleep(600); continue; }
  if (st.cand > 0) { await page.evaluate(() => document.querySelectorAll('[data-recruit-candidate]')[0].click()); await sleep(420); continue; }
  await sleep(220);
}
await sleep(600);

/* v3.4.0：简报与播放层已移除，点出击直接进实时战术屏 */
await page.evaluate(() => { const b = document.querySelector('#btn-deploy'); if (b) b.click(); });
await page.waitForFunction(() => document.querySelector('#screen-tac')?.classList.contains('active'),
  { timeout: 15000, polling: 'raf' });
await sleep(1600);

const log = (k, v, extra) => console.log((v ? 'OK  ' : 'FAIL') + '  ' + k + (extra ? '  ' + extra : ''));
log('进入战术屏', await page.evaluate(() => document.querySelector('#screen-tac').classList.contains('active')));
log('战术屏有单位', await page.evaluate(() => document.querySelectorAll('.tac-unit').length >= 4),
  await page.evaluate(() => document.querySelectorAll('.tac-unit').length + ' 个'));

/* 暂停 / 继续 */
await page.evaluate(() => document.querySelector('#btn-pause').click());
await sleep(300);
const paused = await page.evaluate(() => document.querySelector('#btn-pause').textContent);
log('暂停生效', paused === '继续', '按钮=' + paused);
const t1 = await page.evaluate(() => document.querySelector('#tac-clock').textContent);
await sleep(1000);
const t2 = await page.evaluate(() => document.querySelector('#tac-clock').textContent);
log('暂停时时钟停住', t1 === t2, t1 + ' / ' + t2);

/* 暂停态指令可用 */
const cmdReady = await page.evaluate(() => {
  const lock = document.querySelector('#ts-lock');
  const chip = document.querySelector('[data-cmd-posture]');
  return { lock: lock ? lock.textContent : null, chip: !!chip };
});
log('暂停态指令就绪', cmdReady.lock === '指令就绪', '锁=' + cmdReady.lock);

/* 倍速 */
await page.evaluate(() => document.querySelector('#btn-speed').click());
await sleep(250);
const sp = await page.evaluate(() => document.querySelector('#btn-speed').textContent);
log('倍速切换', sp !== '1×', '当前=' + sp);
await page.evaluate(() => document.querySelector('#btn-speed').click());
await sleep(150);

/* v3.5.3：战斗日志与字幕条已移除，改为核对「队员意图标签」接管了这份信息 */
const intentSeen = new Set();
for (let i = 0; i < 60; i++) {
  const txt = await page.evaluate(() => [...document.querySelectorAll('.tac-intent')].map((t) => t.textContent));
  txt.forEach((t) => intentSeen.add(t));
  await sleep(100);
}
log('意图标签出现', intentSeen.size > 0, [...intentSeen].slice(0, 5).join('/'));
const gone = await page.evaluate(() => ({
  log: !!document.querySelector('#log'),
  tsLog: !!document.querySelector('#ts-log'),
  sub: !!document.querySelector('#tac-subtitle')
}));
log('日志与字幕条已移除', !gone.log && !gone.tsLog && !gone.sub, JSON.stringify(gone));

/* 恢复 → 撤离 → 报告 */
await page.evaluate(() => document.querySelector('#btn-pause').click());
await sleep(250);
await page.evaluate(() => document.querySelector('#btn-pause').click());
await sleep(200);
await page.evaluate(() => { const b = document.querySelector('[data-cmd-retreat]'); if (b) b.click(); });
await page.evaluate(() => document.querySelector('#btn-pause').click());
let reached = false;
for (let i = 0; i < 180; i++) {
  await sleep(300);
  reached = await page.evaluate(() => {
    const b = document.querySelector('#btn-to-report');
    return !!(b && !b.classList.contains('hidden'));
  });
  if (reached) break;
}
log('撤离能在 54 秒内结算', reached);
if (reached) {
  await page.evaluate(() => document.querySelector('#btn-to-report').click());
  await page.waitForFunction(() => document.querySelector('#screen-debrief')?.classList.contains('active'), { timeout: 15000 });
  log('进入战后报告', true);
  const over = await page.evaluate(() => {
    const b = document.querySelector('#debrief-body');
    return b ? { scrollH: b.scrollHeight, clientH: b.clientHeight } : null;
  });
  log('报告页面不溢出', !over || over.scrollH <= over.clientH + 6, JSON.stringify(over));
}

console.log(errs.length ? '错误：\n' + errs.slice(0, 6).join('\n') : '无 JS 错误');
await browser.close();

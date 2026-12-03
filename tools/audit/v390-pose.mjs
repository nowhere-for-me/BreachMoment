/**
 * v3.9.0 战术动作层探针。
 * 断言的是「节点真的被画出来了」，不是「代码里写了」：
 * 逐秒统计 .tac-pose-hug / .tac-pose-hug-tick / .tac-pose-wave / .tac-pose-shield 的在场数，
 * 取峰值 + 首次出现时刻。任何一项全程为 0 就说明该动作从未触发。
 */
import puppeteer from 'puppeteer-core';
import fs from 'fs';
import { PAGE_URL, LAUNCH } from '../lib/target.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const meta = fs.readFileSync('/tmp/meta.json', 'utf8');

const diff = process.argv[2] || 'high';
const browser = await puppeteer.launch(LAUNCH);
const page = await browser.newPage();
await page.setViewport({ width: 915, height: 412, deviceScaleFactor: 2 });
const errors = [];
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });

await page.goto(PAGE_URL, { waitUntil: 'load' });
await page.evaluate((m) => {
  localStorage.clear();
  localStorage.setItem('breachMoment.meta.v1', m);
}, meta);
await page.reload({ waitUntil: 'load' });
await sleep(750);

const click = async (sel) => {
  const ok = await page.evaluate((s) => {
    const el = document.querySelector(s);
    if (!el) return false;
    el.click();
    return true;
  }, sel);
  await sleep(400);
  return ok;
};

await click('#btn-start-action');
await page.evaluate(() => { const b = document.querySelector('.tb-skip'); if (b) b.click(); });
await sleep(350);
await click(`[data-difficulty="${diff}"]`);
await sleep(500);
for (const sel of ['#btn-deploy', '#btn-go', '#btn-launch', '.btn-go']) {
  if (await page.evaluate((s) => !!document.querySelector(s), sel)) { await click(sel); break; }
}

const peak = { hug: 0, tick: 0, wave: 0, shield: 0, reloading: 0, guard: 0 };
const first = { hug: -1, tick: -1, wave: -1, shield: -1, reloading: -1, guard: -1 };
let shots = 0;
const snapAt = [8, 16, 24, 32, 40, 52];

for (let i = 0; i < 70; i++) {
  await sleep(1000);
  const m = await page.evaluate(() => ({
    hug: document.querySelectorAll('.tac-pose-hug').length,
    tick: document.querySelectorAll('.tac-pose-hug-tick').length,
    wave: document.querySelectorAll('.tac-pose-wave').length,
    shield: document.querySelectorAll('.tac-pose-shield').length,
    reloading: document.querySelectorAll('.tac-unit.reloading').length,
    guard: document.querySelectorAll('.tac-pose-guard').length,
    ops: document.querySelectorAll('.tac-unit.op').length,
    state: (() => {
      const s = window.__cqbState;
      return s ? 'ok' : 'n/a';
    })()
  }));
  for (const k of Object.keys(peak)) {
    if (m[k] > 0 && first[k] < 0) first[k] = i + 1;
    if (m[k] > peak[k]) peak[k] = m[k];
  }
  if (snapAt.indexOf(i + 1) >= 0) {
    await page.screenshot({ path: `/tmp/v390-pose-${diff}-${i + 1}s.png` });
    console.log(`  第 ${i + 1}s 截图：警戒 ${m.guard} / 贴墙 ${m.hug} / 手势 ${m.wave} / 掩护 ${m.shield} / 人 ${m.ops}`);
  }
}

console.log(`\n[${diff}] 峰值  警戒 ${peak.guard} (首个 ${first.guard}s) | 贴墙 ${peak.hug} (首个 ${first.hug}s) | 手势 ${peak.wave} (首个 ${first.wave}s) | 掩护 ${peak.shield} (首个 ${first.shield}s) | 换弹 ${peak.reloading} (首个 ${first.reloading}s)`);
console.log(`  JS 错误 ${errors.length}${errors.length ? ' :: ' + errors.slice(0, 3).join(' | ') : ''}`);
await browser.close();

/**
 * v3.12.0 观战性能探针。
 * 目的：把「镜头切得太勤」和「每帧太贵」分开量化。
 *   - 帧间隔：P50 / P95 / 最大，长帧（>33ms）占比
 *   - 镜头：运镜请求数 / 被锁挡掉 / 同区跳过 / 实际采纳，采纳间隔分布
 *   - 渲染：viewBox 写入、受击重播、强制同步布局、震屏
 * 判定口径：活跃战斗中（第 2 层以后、敌人已接火）。
 */
import puppeteer from 'puppeteer-core';
import fs from 'fs';
import { PAGE_URL, LAUNCH } from '../lib/target.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/* 用 CPU 降速模拟低端机：headless 跑满 60fps 不能说明真机不卡 */
const THROTTLE = Number(process.argv.find((a) => a.startsWith('--cpu='))?.slice(6) || 1);
const meta = fs.readFileSync('/tmp/meta.json', 'utf8');
const browser = await puppeteer.launch(LAUNCH);

const page = await browser.newPage();
await page.setViewport({ width: 460, height: 920, deviceScaleFactor: 2 });
/* CPU 降速必须挂在 page 的 CDP 会话上，browser target 没有这个域 */
const cdp = await page.createCDPSession();
const errs = [];
page.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()); });

if (THROTTLE > 1) {
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: THROTTLE });
  console.log('CPU 降速 ' + THROTTLE + '×');
}
await page.goto(PAGE_URL, { waitUntil: 'load' });
await page.evaluate((m) => { localStorage.clear(); localStorage.setItem('breachMoment.meta.v1', m); }, meta);
await page.reload({ waitUntil: 'load' });
await sleep(800);

const click = async (sel) => {
  const hit = await page.evaluate((s) => { const e = document.querySelector(s); if (e) { e.click(); return true; } return false; }, sel);
  await sleep(360);
  return hit;
};
await click('#btn-start-action');
await page.evaluate(() => { const b = document.querySelector('.tb-skip'); if (b) b.click(); });
await sleep(300);
await click('[data-difficulty="standard"]');
await sleep(300);
for (const sel of ['#btn-deploy', '#btn-go', '#btn-launch', '.btn-go']) { if (await click(sel)) break; }
await sleep(700);
await click('#btn-plan-go');
await sleep(1600);

/* 2× 速度，让 40 秒真实时间覆盖约 80 秒战斗 */
await click('#btn-speed');

/* 注入采样器：帧间隔 + 长任务 */
await page.evaluate(() => {
  window.__PERF = { frames: [], long: 0, longMax: 0, t0: performance.now() };
  let last = performance.now();
  function loop(ts) {
    window.__PERF.frames.push(ts - last);
    last = ts;
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);
  try {
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) { window.__PERF.long++; window.__PERF.longMax = Math.max(window.__PERF.longMax, e.duration); }
    }).observe({ entryTypes: ['longtask'] });
  } catch (e) { /* 旧内核没有 longtask，忽略 */ }
});

/* 跑 42 秒真实时间 */
await sleep(42000);

const out = await page.evaluate(() => {
  const f = window.__PERF.frames.slice(2).sort((a, b) => a - b);
  const n = f.length;
  const q = (p) => n ? +f[Math.min(n - 1, Math.floor(n * p))].toFixed(1) : 0;
  const d = window.__CQBTAC_DBG || {};
  const at = (d.focusAt || []).slice();
  const gaps = [];
  for (let i = 1; i < at.length; i++) gaps.push(at[i] - at[i - 1]);
  gaps.sort((a, b) => a - b);
  const gq = (p) => gaps.length ? gaps[Math.min(gaps.length - 1, Math.floor(gaps.length * p))] : 0;
  return {
    frames: n,
    p50: q(0.5), p95: q(0.95), max: n ? +f[n - 1].toFixed(1) : 0,
    long33: f.filter((x) => x > 33).length,
    long50: f.filter((x) => x > 50).length,
    longtask: window.__PERF.long, longtaskMax: +window.__PERF.longMax.toFixed(0),
    focusTry: d.focusTry, focusLock: d.focusLock, focusDup: d.focusDup, focusOK: d.focusOK,
    gapMedian: gq(0.5), gapP10: gq(0.1), gapMin: gaps.length ? gaps[0] : 0,
    gapUnder800: gaps.filter((x) => x < 800).length, gaps: gaps.length,
    view: d.view, kick: d.kick, reflow: d.reflow, shake: d.shake,
    nodes: document.querySelectorAll('*').length,
    anims: (document.getAnimations ? document.getAnimations().length : -1)
  };
});

const sec = 42;
console.log('\n=== 帧时间（42 秒，2× 速度） ===');
console.log(`采样帧数 ${out.frames}  P50 ${out.p50}ms  P95 ${out.p95}ms  最大 ${out.max}ms`);
console.log(`>33ms ${out.long33} 帧（${(out.long33 / out.frames * 100).toFixed(1)}%）  >50ms ${out.long50} 帧`);
console.log(`长任务 ${out.longtask} 次  最长 ${out.longtaskMax}ms`);

console.log('\n=== 镜头 ===');
console.log(`请求 ${out.focusTry}  采纳 ${out.focusOK}  锁挡 ${out.focusLock}  同区跳过 ${out.focusDup}`);
console.log(`采纳间隔 中位 ${out.gapMedian}ms  P10 ${out.gapP10}ms  最短 ${out.gapMin}ms`);
console.log(`间隔 <800ms 的切镜 ${out.gapUnder800} / ${out.gaps} 次`);
console.log(`切镜频率 ${(out.focusOK / sec).toFixed(2)} 次/秒`);

console.log('\n=== 渲染 ===');
console.log(`viewBox 写入 ${out.view}  受击重播 ${out.kick}  强制布局 ${out.reflow}  震屏 ${out.shake}`);
console.log(`viewBox 写入频率 ${(out.view / sec).toFixed(1)} 次/秒  强制布局 ${(out.reflow / sec).toFixed(1)} 次/秒`);
console.log(`DOM 节点 ${out.nodes}  进行中动画 ${out.anims}`);
console.log('JS 错误:', errs.length ? errs.slice(0, 3) : '无');

await browser.close();

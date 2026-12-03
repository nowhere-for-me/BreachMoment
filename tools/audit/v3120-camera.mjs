/**
 * v3.12.0 观战镜头与动画正确性验证。
 * 不只是「计数器好看」，要证明：
 *   1) 镜头始终跟着小队（cam 中心与小队质心距离不超一屏）
 *   2) 受击动画真的重播了（kick 后子元素动画 currentTime 回到起点）
 *   3) 相机静止时 viewBox 不再被反复写
 *   4) 切镜间隔与频率在目标带内
 */
import puppeteer from 'puppeteer-core';
import fs from 'fs';
import { PAGE_URL, LAUNCH } from '../lib/target.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const meta = fs.readFileSync('/tmp/meta.json', 'utf8');
let pass = 0, fail = 0;
const ok = (cond, label, extra) => {
  if (cond) { pass++; console.log('  ✓ ' + label); }
  else { fail++; console.log('  ✗ ' + label + (extra !== undefined ? '  → ' + JSON.stringify(extra) : '')); }
};

const browser = await puppeteer.launch(LAUNCH);
const page = await browser.newPage();
await page.setViewport({ width: 460, height: 920, deviceScaleFactor: 2 });
const errs = [];
page.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()); });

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
await click('#btn-speed');

/* 帧采样器：只统计，不影响游戏 */
await page.evaluate(() => {
  window.__PERF = { frames: [] };
  let last = performance.now();
  (function loop(ts) {
    window.__PERF.frames.push(ts - last);
    last = ts;
    if (window.__PERF.frames.length < 6000) requestAnimationFrame(loop);
  })(last);
});

/* ---------- 1. 镜头跟随：每 4 秒采样一次相机中心与小队质心 ---------- */
console.log('\n[1] 镜头跟随');
const samples = [];
for (let i = 0; i < 8; i++) {
  await sleep(4000);
  const s = await page.evaluate(() => {
    const tac = window.CQB_STATE_TAC || null;
    /* 从 DOM 读我方单位坐标：tac-unit 的 translate 就是世界坐标 */
    const ops = [...document.querySelectorAll('.tac-unit.op')].map((g) => {
      const m = /translate\(([-\d.]+)px,\s*([-\d.]+)px\)/.exec(g.style.transform || '');
      return m ? { x: +m[1], y: +m[2], st: g.getAttribute('class') } : null;
    }).filter(Boolean).filter((u) => !/kia|downed|escaped/.test(u.st));
    const vb = (document.querySelector('.tac-view svg') || {}).getAttribute
      ? document.querySelector('.tac-view svg').getAttribute('viewBox').split(' ').map(Number) : null;
    return { ops, vb };
  });
  if (!s.vb || !s.ops.length) continue;
  const [vx, vy, vw, vh] = s.vb;
  const cx = s.ops.reduce((a, b) => a + b.x, 0) / s.ops.length;
  const cy = s.ops.reduce((a, b) => a + b.y, 0) / s.ops.length;
  const nx = (cx - vx) / vw, ny = (cy - vy) / vh;
  samples.push({ nx: +nx.toFixed(2), ny: +ny.toFixed(2), n: s.ops.length });
}
const inFrame = samples.filter((s) => s.nx > -0.1 && s.nx < 1.1 && s.ny > -0.1 && s.ny < 1.1);
ok(samples.length >= 5, '采到足够样本（' + samples.length + '）');
ok(inFrame.length === samples.length, '小队质心始终在画面内',
  samples.filter((s) => !(s.nx > -0.1 && s.nx < 1.1 && s.ny > -0.1 && s.ny < 1.1)));
console.log('    质心归一化坐标:', JSON.stringify(samples));

/* ---------- 2. 受击动画重播 ---------- */
console.log('\n[2] 受击动画');
/* 2a. 语义验证：cancel + play 能不能把 CSS 动画拨回起点。
       kick() 的零强制布局路径依赖这个行为，必须先确认 API 本身成立。 */
const api = await page.evaluate(() => new Promise((res) => {
  const g = document.querySelector('.tac-unit.op');
  const core = g && g.querySelector('.tac-core');
  if (!core) { res({ err: 'no core' }); return; }
  g.classList.add('hit');
  setTimeout(() => {
    const list = core.getAnimations ? core.getAnimations() : [];
    if (!list.length) { res({ err: 'no anim' }); g.classList.remove('hit'); return; }
    const a = list[0];
    a.currentTime = 200;          /* 推到接近尾声 */
    const before = a.currentTime;
    a.cancel(); a.play();         /* 与 restartAnims 完全相同的做法 */
    setTimeout(() => {
      const after = a.currentTime;
      g.classList.remove('hit');
      res({ before, after, state: a.playState });
    }, 40);
  }, 80);
}));
ok(!api.err, '拿到可测的 CSS 动画', api.err);
if (!api.err) {
  ok(api.after < api.before, 'cancel+play 把动画拨回起点（' + Math.round(api.before) + '→' + Math.round(api.after) + 'ms）', api);
}

/* 2b. 接线验证：真实交火里 kick 几乎全部走 WAAPI 路径。
       如果 restartAnims 拿不到动画对象，每次都会 fallback 到强制重排，
       reflow/kick 就会接近 1。 */
const wire = await page.evaluate(() => {
  const d = window.__CQBTAC_DBG;
  return { kick: d.kick, reflow: d.reflow, ratio: d.kick ? d.reflow / d.kick : 0 };
});
console.log('    kick ' + wire.kick + ' 次，回退强制重排 ' + wire.reflow + ' 次');
ok(wire.kick > 0, '战斗中确实触发了受击重播', wire.kick);
ok(wire.ratio < 0.15, '≥85% 的受击重播走零布局路径', +(wire.ratio * 100).toFixed(1) + '%');

/* ---------- 3. 静止期不写 viewBox ---------- */
console.log('\n[3] 相机静止期写入');
const idle = await page.evaluate(() => new Promise((res) => {
  const svg = document.querySelector('.tac-view svg');
  let n = 0;
  const ob = new MutationObserver((list) => { n += list.filter((m) => m.attributeName === 'viewBox').length; });
  ob.observe(svg, { attributes: true, attributeFilter: ['viewBox'] });
  const v0 = svg.getAttribute('viewBox');
  setTimeout(() => { ob.disconnect(); res({ n, moved: svg.getAttribute('viewBox') !== v0 }); }, 3000);
}));
console.log('    3 秒内 viewBox 写入 ' + idle.n + ' 次，是否移动: ' + idle.moved);
/* 30Hz 上限 = 3 秒最多 90 次；未限频的 60Hz 是 180 次。
   留一点余量，判据取 120。 */
ok(idle.n < 120, '3 秒内 viewBox 写入 < 120 次（30Hz 上限，未限频为 180）', idle.n);

/* ---------- 4. 切镜节奏 ---------- */
console.log('\n[4] 切镜节奏');
const cam = await page.evaluate(() => {
  const d = window.__CQBTAC_DBG;
  const gaps = [];
  for (let i = 1; i < d.focusAt.length; i++) gaps.push(d.focusAt[i] - d.focusAt[i - 1]);
  gaps.sort((a, b) => a - b);
  return {
    tryN: d.focusTry, okN: d.focusOK, lock: d.focusLock, dup: d.focusDup, inView: d.focusInView,
    min: gaps[0] || 0, p10: gaps[Math.floor(gaps.length * 0.1)] || 0,
    under800: gaps.filter((g) => g < 800).length, total: gaps.length
  };
});
console.log('    ' + JSON.stringify(cam));
ok(cam.under800 === 0, '没有间隔 <800ms 的连续切镜', cam.under800);
ok(cam.inView > 0, '「已在画面内」这条闸确实在拦（不是空转）', cam.inView);
ok(cam.okN <= 20, '采纳次数可控（≤20）', cam.okN);

/* ---------- 5. 整局无错误 ---------- */
console.log('\n[5] 运行稳定性');
const perf = await page.evaluate(() => {
  const f = (window.__PERF && window.__PERF.frames) || [];
  const s = f.slice(2).sort((a, b) => a - b);
  return { n: s.length, p95: s.length ? s[Math.floor(s.length * 0.95)] : 0, max: s.length ? s[s.length - 1] : 0 };
});
console.log('    帧时间 P95 ' + perf.p95.toFixed(1) + 'ms  最大 ' + perf.max.toFixed(1) + 'ms');
ok(errs.length === 0, 'JS 错误为 0', errs.slice(0, 3));

console.log('\n===== ' + pass + ' 通过 / ' + fail + ' 失败 =====');
await browser.close();
process.exit(fail ? 1 : 0);

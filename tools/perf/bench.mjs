/**
 * 性能基准采集：加载路径 + 首屏可交互 + 长任务 + 帧间隔
 * 用法：node tools/perf/bench.mjs [输出json路径]
 */
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import path from 'node:path';
import { PAGE_URL, LAUNCH } from '../lib/target.mjs';

const URL = PAGE_URL;
const ROUNDS = Number(process.env.BENCH_ROUNDS || 5);
const CPU_RATE = Number(process.env.BENCH_CPU || 4);
const OUT = process.argv[2] || 'tools/perf/baseline.json';

function pct(arr, p) {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  const i = Math.min(s.length - 1, Math.floor((p / 100) * s.length));
  return +s[i].toFixed(1);
}
function median(arr) {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return +(s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2).toFixed(1);
}

async function measureOnce(browser) {
  const page = await browser.newPage();
  const client = await page.createCDPSession();
  await client.send('Emulation.setCPUThrottlingRate', { rate: CPU_RATE });
  await page.setCacheEnabled(false);
  await page.setViewport({ width: 1280, height: 720, deviceScaleFactor: 1 });

  await page.evaluateOnNewDocument(() => {
    window.__frames = [];
    window.__long = [];
    let last = 0;
    const tick = (t) => {
      if (last) window.__frames.push(t - last);
      last = t;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    try {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) window.__long.push(e.duration);
      }).observe({ entryTypes: ['longtask'] });
    } catch (e) { /* 老内核不支持 */ }
  });

  const t0 = Date.now();
  await page.goto(URL, { waitUntil: 'load', timeout: 60000 });
  const wallLoadMs = Date.now() - t0;

  const fontMs = await page.evaluate(async () => {
    const s = performance.now();
    try { await document.fonts.ready; } catch (e) { /* ignore */ }
    return +(performance.now() - s).toFixed(1);
  });

  // 首屏可交互：CTA 可点击并完成一次布局
  const ctaMs = await page.evaluate(() => {
    const nav = performance.getEntriesByType('navigation')[0];
    const el = document.querySelector('#btn-start-action');
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && nav ? +(nav.domContentLoadedEventEnd).toFixed(1) : null;
  });

  // 停留 1.5s 采稳态帧
  await new Promise((r) => setTimeout(r, 1500));

  const data = await page.evaluate(() => {
    const nav = performance.getEntriesByType('navigation')[0] || {};
    const res = performance.getEntriesByType('resource').map((r) => ({
      name: r.name.split('/').pop().split('?')[0],
      dur: Math.round(r.duration),
      size: r.transferSize || 0
    }));
    return {
      domNodes: document.getElementsByTagName('*').length,
      heapMB: performance.memory ? +(performance.memory.usedJSHeapSize / 1048576).toFixed(1) : null,
      dcl: Math.round(nav.domContentLoadedEventEnd || 0),
      loadEvent: Math.round(nav.loadEventEnd || 0),
      resources: res,
      jsDur: res.filter((r) => r.name.endsWith('.js')).reduce((a, b) => a + b.dur, 0),
      cssDur: res.filter((r) => r.name.endsWith('.css')).reduce((a, b) => a + b.dur, 0),
      imgBytes: res.filter((r) => /\.(jpg|png|webp)$/.test(r.name)).reduce((a, b) => a + b.size, 0),
      fontBytes: res.filter((r) => /\.(woff2?|ttf)$/.test(r.name)).reduce((a, b) => a + b.size, 0),
      frames: window.__frames.slice(0, 400),
      longTasks: window.__long.slice()
    };
  });

  await page.close();

  return {
    loadMs: wallLoadMs,
    fontMs,
    ctaMs,
    ...data,
    frameP50: pct(data.frames, 50),
    frameP95: pct(data.frames, 95),
    frameMax: pct(data.frames, 100),
    longTaskCount: data.longTasks.length,
    longTaskMax: pct(data.longTasks, 100),
    longTaskSum: +data.longTasks.reduce((a, b) => a + b, 0).toFixed(1)
  };
}

const browser = await puppeteer.launch({
  ...LAUNCH,
  args: [...LAUNCH.args, '--force-device-scale-factor=1']
});

const runs = [];
for (let i = 0; i < ROUNDS; i++) {
  try {
    runs.push(await measureOnce(browser));
  } catch (e) {
    console.error(`round ${i} failed: ${e.message}`);
  }
}
await browser.close();

if (!runs.length) {
  console.error('全部轮次失败');
  process.exit(1);
}

const pick = (k) => runs.map((r) => r[k]).filter((v) => typeof v === 'number');
const summary = {
  meta: {
    url: URL,
    rounds: runs.length,
    cpuThrottle: CPU_RATE,
    chrome: LAUNCH.executablePath,
    capturedAt: new Date().toISOString()
  },
  loadMs: median(pick('loadMs')),
  dcl: median(pick('dcl')),
  loadEvent: median(pick('loadEvent')),
  fontMs: median(pick('fontMs')),
  ctaMs: median(pick('ctaMs')),
  domNodes: median(pick('domNodes')),
  heapMB: median(pick('heapMB')),
  jsDur: median(pick('jsDur')),
  cssDur: median(pick('cssDur')),
  imgBytes: median(pick('imgBytes')),
  fontBytes: median(pick('fontBytes')),
  frameP50: median(pick('frameP50')),
  frameP95: median(pick('frameP95')),
  frameMax: median(pick('frameMax')),
  longTaskCount: median(pick('longTaskCount')),
  longTaskMax: median(pick('longTaskMax')),
  longTaskSum: median(pick('longTaskSum')),
  slowestResources: (() => {
    const agg = {};
    for (const r of runs) {
      for (const res of r.resources) {
        if (!agg[res.name]) agg[res.name] = [];
        agg[res.name].push(res.dur);
      }
    }
    return Object.entries(agg)
      .map(([name, d]) => ({ name, dur: median(d) }))
      .sort((a, b) => b.dur - a.dur)
      .slice(0, 12);
  })(),
  perRun: runs.map((r) => ({ loadMs: r.loadMs, fontMs: r.fontMs, frameP95: r.frameP95, longTaskCount: r.longTaskCount }))
};

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(summary, null, 2));

console.log('===== 基准（中位数 / %d 轮 / CPU %dx 降速）=====', summary.meta.rounds, CPU_RATE);
const row = (k, v, u = 'ms') => console.log(`  ${k.padEnd(14)} ${String(v).padStart(9)} ${u}`);
row('loadMs', summary.loadMs);
row('DOMContentLoaded', summary.dcl);
row('loadEvent', summary.loadEvent);
row('fontReady', summary.fontMs);
row('ctaReady', summary.ctaMs);
row('jsExecSum', summary.jsDur);
row('cssParse', summary.cssDur);
row('frameP50', summary.frameP50);
row('frameP95', summary.frameP95);
row('longTaskMax', summary.longTaskMax);
row('longTaskSum', summary.longTaskSum);
row('domNodes', summary.domNodes, '个');
row('heapMB', summary.heapMB, 'MB');
console.log('  --- 最慢资源 ---');
for (const r of summary.slowestResources) console.log(`  ${String(r.dur).padStart(6)}ms  ${r.name}`);
console.log(`\n已写入 ${OUT}`);

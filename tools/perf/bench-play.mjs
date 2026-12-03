/**
 * 实时战斗负载基准（v3.4 口径）：大厅 → 出击 → 战术屏就绪 → 采样 6s 帧时间 / DOM / 堆 / 长任务
 * 用法：node tools/perf/bench-play.mjs [输出json]
 * 前置：node tools/lib/serve.mjs（默认 8131）
 */
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import path from 'node:path';
import { PAGE_URL, LAUNCH } from '../lib/target.mjs';

const URL = PAGE_URL;
const ROUNDS = Number(process.env.BENCH_ROUNDS || 3);
const CPU_RATE = Number(process.env.BENCH_CPU || 4);
const SAMPLE_MS = Number(process.env.BENCH_SAMPLE || 6000);
const OUT = process.argv[2] || 'tools/perf/baseline-play.json';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function pct(arr, p) {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  return +s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))].toFixed(1);
}
function median(arr) {
  const s = arr.filter((v) => typeof v === 'number').sort((a, b) => a - b);
  if (!s.length) return null;
  const m = Math.floor(s.length / 2);
  return +(s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2).toFixed(1);
}

async function playOnce(browser) {
  const page = await browser.newPage();
  const client = await page.createCDPSession();
  if (CPU_RATE > 1) await client.send('Emulation.setCPUThrottlingRate', { rate: CPU_RATE });
  await page.setCacheEnabled(false);
  await page.setViewport({ width: 1280, height: 720, deviceScaleFactor: 1 });

  await page.evaluateOnNewDocument(() => {
    /* 只在首帧清一次：注入阵容后会 reload，再清就把 meta 抹掉了 */
    try {
      if (!sessionStorage.getItem('__benchInit')) {
        localStorage.clear();
        sessionStorage.setItem('__benchInit', '1');
      }
    } catch (e) { /* ignore */ }
    window.__frames = [];
    window.__long = [];
    window.__dom = [];
    window.__heap = [];
    window.__mark = {};
    let last = 0;
    const tick = (t) => {
      if (window.__mark.exec && last) window.__frames.push(t - last);
      last = t;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    try {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) {
          if (window.__mark.exec) window.__long.push(e.duration);
        }
      }).observe({ entryTypes: ['longtask'] });
    } catch (e) { /* ignore */ }
    setInterval(() => {
      if (!window.__mark.exec) return;
      window.__dom.push(document.getElementsByTagName('*').length);
      if (performance.memory) window.__heap.push(performance.memory.usedJSHeapSize / 1048576);
    }, 200);
  });

  const t0 = Date.now();
  await page.goto(URL, { waitUntil: 'load', timeout: 60000 });
  const loadMs = Date.now() - t0;

  /* 0) 直接注入成型阵容，跳过首次招募（只测战斗负载） */
  await page.evaluate(() => {
    const CH = window.CQBChars;
    const meta = {
      intel: 0, blueprints: ['quietBell', 'coldPlate'], runs: 0, wins: 0, bestLayer: 0,
      characters: [], squadIds: [], sniperId: null, recruitOffers: [],
      initialRecruitDone: true, emergencyUsed: false,
      nextCharId: 1, nextBatchId: 1, recruitedElites: [], armory: ['quietBell', 'coldPlate']
    };
    ['scout', 'breacher', 'assaulter', 'gunner'].forEach((cls) => {
      const c = CH.generateCharacter(meta, { cls });
      c.status = 'ok'; c.injury = 0; c.pollution = 0;
      meta.characters.push(c);
      meta.squadIds.push(c.id);
    });
    const sn = CH.generateCharacter(meta, { cls: 'sniper' });
    sn.status = 'ok';
    meta.characters.push(sn);
    meta.sniperId = sn.id;
    localStorage.setItem('breachMoment.meta.v1', JSON.stringify(meta));
  });
  await page.reload({ waitUntil: 'load' });
  await sleep(400);

  /* 1) 开始行动 → （可能的难度选择）→ 大厅 */
  await page.evaluate(() => { const b = document.querySelector('#btn-start-action'); if (b) b.click(); });
  await sleep(700);
  if (await page.evaluate(() => document.querySelectorAll('[data-difficulty]').length)) {
    await page.evaluate(() => document.querySelectorAll('[data-difficulty]')[0].click());
    await sleep(900);
  }
  let lobbyReady = false;
  try {
    await page.waitForFunction(() => document.querySelector('#screen-home.active') &&
      document.querySelectorAll('#lobby-cards .lobby-card').length > 0, { timeout: 20000, polling: 'raf' });
    lobbyReady = true;
  } catch (e) { /* 记录失败 */ }
  const tLobby = Date.now();

  /* 2) 大厅 → 战术屏（v3.4.0 起简报整屏移除，点出击同帧进战斗） */
  await page.evaluate(() => document.querySelector('#btn-deploy').click());
  await page.waitForFunction(() => document.querySelector('#screen-tac.active'), { timeout: 20000, polling: 'raf' });
  const briefMs = Date.now() - tLobby;
  const briefDom = await page.evaluate(() => document.getElementsByTagName('*').length);

  /* 3) 战术屏就绪：4 张队员卡渲染完才算入场 */
  const tExec = Date.now();
  let entered = false;
  try {
    /* 以「4 张队员卡渲染完成」为入场信号：它只在 startRealtime 之后出现 */
    await page.waitForFunction(() =>
      document.querySelectorAll('#tac-ops .op-mini').length >= 4, { timeout: 20000, polling: 'raf' });
    entered = true;
  } catch (e) { /* 记录失败 */ }
  const enterExecMs = Date.now() - tExec;

  await page.evaluate(() => { window.__mark.exec = performance.now(); });
  await sleep(SAMPLE_MS);

  const data = await page.evaluate(() => {
    const tac = document.querySelector('#tac-view');
    /* v3.5.3：日志已移除，改统计战场意图标签节点（同为动态增删的 DOM） */
    const intent = [...document.querySelectorAll('.tac-intent')];
    return {
      frames: window.__frames.slice(),
      longTasks: window.__long.slice(),
      dom: window.__dom.slice(),
      heap: window.__heap.slice(),
      tacNodes: tac ? tac.getElementsByTagName('*').length : 0,
      intentNodes: intent.length,
      activeScreen: document.querySelector('.screen.active')?.id || null,
      floorLabel: document.querySelector('#tac-floor')?.textContent || '',
      clock: document.querySelector('#tac-clock')?.textContent || '',
      opCards: document.querySelectorAll('#tac-ops .op-mini').length
    };
  });
  await page.close();

  return {
    loadMs, lobbyReady, briefMs, enterExecMs, entered, briefDom, ...data,
    frameP50: pct(data.frames, 50),
    frameP95: pct(data.frames, 95),
    frameMax: pct(data.frames, 100),
    domPeak: data.dom.length ? Math.max(...data.dom) : null,
    heapPeak: data.heap.length ? +Math.max(...data.heap).toFixed(1) : null,
    longTaskCount: data.longTasks.length,
    longTaskMax: pct(data.longTasks, 100),
    longTaskSum: +data.longTasks.reduce((a, b) => a + b, 0).toFixed(1)
  };
}

const browser = await puppeteer.launch(LAUNCH);

const runs = [];
for (let i = 0; i < ROUNDS; i++) {
  try {
    const r = await playOnce(browser);
    console.log(`round${i}: enter=${r.enterExecMs}ms p50=${r.frameP50} p95=${r.frameP95} fps=${r.frameP50 ? (1000 / r.frameP50).toFixed(0) : '?'} dom=${r.domPeak} heap=${r.heapPeak}MB long=${r.longTaskCount}/${r.longTaskMax}ms floor=${r.floorLabel}`);
    runs.push(r);
  } catch (e) {
    console.log(`round${i} failed: ${e.message}`);
  }
}
await browser.close();

if (!runs.length) { console.error('全部失败'); process.exit(1); }

const pick = (k) => runs.map((r) => r[k]).filter((v) => typeof v === 'number');
const fpsOf = (r) => (r.frameP50 ? +(1000 / r.frameP50).toFixed(1) : null);
const summary = {
  meta: { url: URL, rounds: runs.length, cpuThrottle: CPU_RATE, sampleMs: SAMPLE_MS, capturedAt: new Date().toISOString() },
  loadMs: median(pick('loadMs')),
  briefMs: median(pick('briefMs')),
  briefDom: median(pick('briefDom')),
  enterExecMs: median(pick('enterExecMs')),
  enterRate: `${runs.filter((r) => r.entered).length}/${runs.length}`,
  fpsP50: median(runs.map(fpsOf)),
  frameP50: median(pick('frameP50')),
  frameP95: median(pick('frameP95')),
  frameMax: median(pick('frameMax')),
  domPeak: median(pick('domPeak')),
  heapPeak: median(pick('heapPeak')),
  longTaskCount: median(pick('longTaskCount')),
  longTaskMax: median(pick('longTaskMax')),
  longTaskSum: median(pick('longTaskSum')),
  tacNodes: median(pick('tacNodes')),
  floorLabel: runs.map((r) => r.floorLabel)[0] || '',
  intentNodes: median(pick('intentNodes')),
  floors: median(pick('floors')),
  perRun: runs.map((r) => ({ enter: r.enterExecMs, p95: r.frameP95, max: r.frameMax, dom: r.domPeak, heap: r.heapPeak, long: r.longTaskCount, floor: r.floorLabel }))
};

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(summary, null, 2));

console.log('\n===== 实时战斗基准（中位数）=====');
console.log(`  进入战斗      ${summary.enterExecMs} ms  (成功 ${summary.enterRate})`);
console.log(`  出击到战术屏  ${summary.briefMs} ms / DOM ${summary.briefDom}`);
console.log(`  战斗帧率      ${summary.fpsP50} fps (P50 帧间隔 ${summary.frameP50} ms)`);
console.log(`  帧间隔 P95    ${summary.frameP95} ms`);
console.log(`  帧间隔 MAX    ${summary.frameMax} ms`);
console.log(`  楼层标签      ${summary.floorLabel}`);
console.log(`  DOM 峰值      ${summary.domPeak} 个`);
console.log(`  堆峰值        ${summary.heapPeak} MB`);
console.log(`  长任务        ${summary.longTaskCount} 次 / 最大 ${summary.longTaskMax} ms / 合计 ${summary.longTaskSum} ms`);
console.log(`  tac-view 节点 ${summary.tacNodes} 个`);
console.log(`  日志节点      ${summary.intentNodes} 个`);
console.log(`\n已写入 ${OUT}`);

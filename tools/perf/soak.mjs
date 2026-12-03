/**
 * 长局内存巡检：连续多场，每场 GC 后测堆，判断是否存在累积泄漏
 * 用法：node tools/perf/soak.mjs [场次]
 */
import puppeteer from 'puppeteer-core';
import { PAGE_URL, LAUNCH } from '../lib/target.mjs';

const URL = PAGE_URL;
const MATCHES = Number(process.argv[2] || 6);
const CPU_RATE = Number(process.env.BENCH_CPU || 4);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await puppeteer.launch({
  ...LAUNCH,
  args: [...LAUNCH.args, '--js-flags=--expose-gc']
});
const page = await browser.newPage();
const client = await page.createCDPSession();
await client.send('Emulation.setCPUThrottlingRate', { rate: CPU_RATE });
await client.send('Performance.enable');
await page.setViewport({ width: 1280, height: 720 });
page.on('pageerror', (e) => console.log('[pageerror]', e.message));

await page.evaluateOnNewDocument(() => { try { localStorage.clear(); } catch (e) { /* ignore */ } });
await page.goto(URL, { waitUntil: 'load', timeout: 60000 });

const heap = async () => {
  await client.send('HeapProfiler.collectGarbage').catch(() => {});
  await sleep(120);
  const { usedSize } = await client.send('Runtime.getHeapUsage');
  const dom = await page.evaluate(() => document.getElementsByTagName('*').length);
  return { heapMB: +(usedSize / 1048576).toFixed(2), dom };
};

const clickIf = async (sel) => {
  const ok = await page.evaluate((s) => {
    const el = document.querySelector(s);
    if (!el) return false;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0 || el.disabled) return false;
    el.click();
    return true;
  }, sel);
  return ok;
};

// 初始化：开始 → 难度 → 招募（顺序与弹窗批次数都随版本变，统一轮询到位）
await page.click('#btn-start-action');
for (let i = 0; i < 240; i++) {
  const x = await page.evaluate(() => ({
    d: document.querySelectorAll('[data-difficulty]').length,
    c: document.querySelectorAll('[data-recruit-candidate]').length,
    a: [...document.querySelectorAll('.screen')].find((el) => el.classList.contains('active'))?.id,
    m: !!document.querySelector('.modal')
  }));
  if (x.a === 'screen-home' && !x.m) break;
  if (x.d) { await page.evaluate(() => document.querySelectorAll('[data-difficulty]')[0].click()); await sleep(500); continue; }
  if (x.c) { await page.evaluate(() => document.querySelectorAll('[data-recruit-candidate]')[0].click()); await sleep(380); continue; }
  await sleep(180);
}

const base = await heap();
console.log(`基线: heap=${base.heapMB}MB dom=${base.dom}`);

const rows = [base];
for (let m = 0; m < MATCHES; m++) {
  try {
    /* v3.4.0 起没有简报与节点路线：大厅点「出击」直接进战术屏 */
    await page.waitForFunction(() => {
      const b = document.querySelector('#btn-deploy');
      return b && b.getBoundingClientRect().width > 0;
    }, { timeout: 15000 });
    await page.evaluate(() => document.querySelector('#btn-deploy').click());
    await page.waitForFunction(() => document.querySelector('#screen-tac')?.classList.contains('active'),
      { timeout: 15000, polling: 'raf' });
    await sleep(900);

    /* 暂停 → 全员撤离：不必打完，长局巡检要的是「一整场」的内存生命周期 */
    await clickIf('#btn-pause');
    await sleep(280);
    await clickIf('[data-cmd-retreat]');
    await sleep(280);
    await clickIf('#btn-pause');
    await page.waitForFunction(() => {
      const b = document.querySelector('#btn-to-report');
      return b && !b.classList.contains('hidden');
    }, { timeout: 90000 });
    await page.evaluate(() => document.querySelector('#btn-to-report').click());

    await page.waitForFunction(() => document.querySelector('#screen-debrief')?.classList.contains('active'), { timeout: 15000 });
    await sleep(300);

    // 结算：可能有战利品/招募弹窗，先点返回
    await clickIf('#btn-return');
    await sleep(500);
    // 清掉残留弹窗（战利品、招募）
    for (let k = 0; k < 4; k++) {
      const modalOpen = await page.evaluate(() => !!document.querySelector('.modal-root.open'));
      if (!modalOpen) break;
      const closed = await page.evaluate(() => {
        const btn = document.querySelector('[data-close], [data-close-recruit], [data-skip-loot]');
        if (btn) { btn.click(); return true; }
        return false;
      });
      if (!closed) break;
      await sleep(300);
    }
    await sleep(400);

    const h = await heap();
    rows.push(h);
    console.log(`第 ${m + 1} 场: heap=${h.heapMB}MB (Δ${(h.heapMB - rows[rows.length - 2].heapMB).toFixed(2)}) dom=${h.dom}`);
  } catch (e) {
    console.log(`第 ${m + 1} 场失败: ${e.message}`);
    console.log('  当前屏幕:', await page.evaluate(() => document.querySelector('.screen.active')?.id));
    break;
  }
}

await browser.close();

const heaps = rows.map((r) => r.heapMB);
const first = heaps[0];
const last = heaps[heaps.length - 1];
const growth = +(last - first).toFixed(2);
const perMatch = rows.length > 1 ? +(growth / (rows.length - 1)).toFixed(2) : 0;

console.log('\n===== 长局巡检 =====');
console.log('  堆序列:', heaps.join(' → '), 'MB');
console.log(`  总增长: ${growth} MB，场均 ${perMatch} MB`);
console.log(`  判断: ${perMatch > 2 ? '疑似泄漏，需排查' : perMatch > 0.8 ? '有缓慢增长，需观察' : '正常波动'}`);
process.exit(0);

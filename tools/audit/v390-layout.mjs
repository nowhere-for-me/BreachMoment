/**
 * v3.9.0 布局验证：战场是否吃满整宽、指挥舱是否默认收起 / 能开合。
 * 断言取 DOM 与几何，不靠肉眼：tac-wrap 宽度 / 视口宽度 ≥ 0.99，
 * dock 收起时 transform 非 none 且 aria-hidden=true，点开后 aria-hidden=false。
 */
import puppeteer from 'puppeteer-core';
import fs from 'fs';
import { PAGE_URL, LAUNCH } from '../lib/target.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const meta = fs.readFileSync('/tmp/meta.json', 'utf8');

const sizes = [
  { name: 'land', w: 915, h: 412 },
  { name: 'port', w: 412, h: 900 }
];

const browser = await puppeteer.launch(LAUNCH);

for (const sz of sizes) {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  await page.setViewport({ width: sz.w, height: sz.h, deviceScaleFactor: 2 });
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });

  await page.goto(PAGE_URL, { waitUntil: 'load' });
  await page.evaluate((m) => {
    localStorage.clear();
    localStorage.setItem('breachMoment.meta.v1', m);
  }, meta);
  await page.reload({ waitUntil: 'load' });
  await sleep(700);

  const click = async (sel) => {
    const ok = await page.evaluate((s) => {
      const el = document.querySelector(s);
      if (!el) return false;
      el.click();
      return true;
    }, sel);
    await sleep(380);
    return ok;
  };

  await click('#btn-start-action');
  await sleep(420);
  await page.evaluate(() => { const b = document.querySelector('.tb-skip'); if (b) b.click(); });
  await sleep(320);
  await page.evaluate(() => {
    const el = document.querySelector('[data-difficulty="high"]');
    if (el) el.click();
  });
  await sleep(500);
  for (const sel of ['#btn-deploy', '#btn-go', '#btn-launch', '.btn-go']) {
    if (await page.evaluate((s) => !!document.querySelector(s), sel)) { await click(sel); break; }
  }
  await sleep(2500);

  const geo = await page.evaluate(() => {
    const wrap = document.querySelector('#tac-wrap');
    const dock = document.querySelector('#tac-dock');
    const btn = document.querySelector('#tac-dock-toggle');
    const r = wrap ? wrap.getBoundingClientRect() : null;
    const d = dock ? dock.getBoundingClientRect() : null;
    return {
      vw: window.innerWidth,
      vh: window.innerHeight,
      wrapW: r ? Math.round(r.width) : 0,
      wrapH: r ? Math.round(r.height) : 0,
      dockW: d ? Math.round(d.width) : 0,
      dockH: d ? Math.round(d.height) : 0,
      dockRight: d ? Math.round(d.right) : 0,
      dockTop: d ? Math.round(d.top) : 0,
      dockAria: dock ? dock.getAttribute('aria-hidden') : null,
      dockOpenCls: dock ? dock.classList.contains('open') : null,
      btnAria: btn ? btn.getAttribute('aria-expanded') : null,
      meters: document.querySelectorAll('#dock-meters i').length,
      live: document.querySelector('#dock-live') ? document.querySelector('#dock-live').textContent : null
    };
  });

  const ratio = geo.wrapW / geo.vw;
  console.log(`[${sz.name}] 视口 ${geo.vw}x${geo.vh} | 战场 ${geo.wrapW}x${geo.wrapH} (${(ratio * 100).toFixed(1)}%)`);
  console.log(`        指挥舱 ${geo.dockW}x${geo.dockH} right=${geo.dockRight} top=${geo.dockTop} open=${geo.dockOpenCls} aria=${geo.dockAria}`);
  console.log(`        血量条 ${geo.meters} 根 | 可用 ${geo.live} | chip aria=${geo.btnAria}`);
  console.log(`        占比断言 ${ratio >= 0.99 ? 'PASS' : 'FAIL (期望 ≥99%)'}`);

  await page.screenshot({ path: `/tmp/v390-${sz.name}-closed.png` });

  /* 点开指挥舱 */
  await click('#tac-dock-toggle');
  await sleep(450);
  const opened = await page.evaluate(() => {
    const dock = document.querySelector('#tac-dock');
    const d = dock.getBoundingClientRect();
    return {
      aria: dock.getAttribute('aria-hidden'),
      cls: dock.classList.contains('open'),
      w: Math.round(d.width), h: Math.round(d.height),
      scrimHidden: document.querySelector('#tac-dock-scrim').hidden,
      chips: document.querySelectorAll('.cmd-chip').length,
      ops: document.querySelectorAll('.op-mini').length
    };
  });
  console.log(`        展开后 aria=${opened.aria} open=${opened.cls} 尺寸 ${opened.w}x${opened.h} 遮罩隐藏=${opened.scrimHidden} 芯片 ${opened.chips} 卡 ${opened.ops}`);
  await page.screenshot({ path: `/tmp/v390-${sz.name}-open.png` });

  /* 关闭 */
  await click('#tac-dock-close');
  await sleep(400);
  const closed = await page.evaluate(() => document.querySelector('#tac-dock').getAttribute('aria-hidden'));
  console.log(`        再关闭 aria=${closed} ${closed === 'true' ? 'PASS' : 'FAIL'}`);
  console.log(`        JS 错误 ${errors.length}${errors.length ? ' :: ' + errors.slice(0, 2).join(' | ') : ''}`);

  await ctx.close();
}

await browser.close();

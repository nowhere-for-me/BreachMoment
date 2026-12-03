/**
 * v3.9.0 交付截图：横屏/竖屏 × 关舱/暂停开舱。
 * 暂停自动开舱是本轮的新交互，必须有一张证据图，否则「写了但没生效」看不出来。
 */
import puppeteer from 'puppeteer-core';
import fs from 'fs';
import { PAGE_URL, LAUNCH } from '../lib/target.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const meta = fs.readFileSync('/tmp/meta.json', 'utf8');
const browser = await puppeteer.launch(LAUNCH);

for (const sz of [{ n: 'land', w: 915, h: 412 }, { n: 'port', w: 412, h: 900 }]) {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  await page.setViewport({ width: sz.w, height: sz.h, deviceScaleFactor: 2 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(PAGE_URL, { waitUntil: 'load' });
  await page.evaluate((m) => { localStorage.clear(); localStorage.setItem('breachMoment.meta.v1', m); }, meta);
  await page.reload({ waitUntil: 'load' });
  await sleep(750);
  const click = async (sel) => {
    const ok = await page.evaluate((s) => { const e = document.querySelector(s); if (e) { e.click(); return true; } return false; }, sel);
    await sleep(380);
    return ok;
  };
  await click('#btn-start-action');
  await page.evaluate(() => { const b = document.querySelector('.tb-skip'); if (b) b.click(); });
  await sleep(320);
  await click('[data-difficulty="high"]');
  await sleep(500);
  for (const sel of ['#btn-deploy', '#btn-go', '#btn-launch', '.btn-go']) { if (await click(sel)) break; }
  await sleep(9000);

  await page.screenshot({ path: `/tmp/v390-shot-${sz.n}-closed.png` });
  await click('#btn-pause');
  await sleep(600);
  const st = await page.evaluate(() => {
    const d = document.querySelector('#tac-dock');
    return { open: d.classList.contains('open'), aria: d.getAttribute('aria-hidden'),
             chips: document.querySelectorAll('.cmd-chip').length };
  });
  console.log(`[${sz.n}] 暂停后 舱门open=${st.open} aria=${st.aria} 指令芯片=${st.chips} ${st.open ? 'PASS' : 'FAIL'}`);
  await page.screenshot({ path: `/tmp/v390-shot-${sz.n}-pause.png` });
  console.log(`        JS 错误 ${errors.length}`);
  await ctx.close();
}
await browser.close();

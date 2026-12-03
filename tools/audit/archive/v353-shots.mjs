/**
 * v3.5.3 交付截图：头顶意图标签 + 战场右扩后的战术屏
 * 用法: node tools/audit/v353-shots.mjs   （需先 npm run serve）
 */
import puppeteer from 'puppeteer-core';
import fs from 'fs';
import { PAGE_URL, LAUNCH } from '../lib/target.mjs';

const OUT = process.env.OUT || '/tmp/v353';
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const VIEWPORTS = [
  { tag: 'land', width: 915, height: 412 },
  { tag: 'port', width: 412, height: 915 }
];

const browser = await puppeteer.launch(LAUNCH);
let errors = 0;

async function enterRun(page) {
  await page.evaluate(() => document.querySelector('#btn-start-action').click());
  await sleep(600);
  for (let i = 0; i < 90; i++) {
    const st = await page.evaluate(() => ({
      diff: document.querySelectorAll('[data-difficulty]').length,
      cand: document.querySelectorAll('[data-recruit-candidate]').length,
      modal: !!document.querySelector('.modal'),
      active: [...document.querySelectorAll('.screen')].find((el) => el.classList.contains('active'))?.id
    }));
    if (st.active === 'screen-home' && !st.modal) return;
    if (st.diff > 0) {
      await page.evaluate(() => document.querySelectorAll('[data-difficulty]')[0].click());
      await sleep(650);
      continue;
    }
    if (st.cand > 0) {
      await page.evaluate(() => document.querySelectorAll('[data-recruit-candidate]')[0].click());
      await sleep(430);
      continue;
    }
    await sleep(260);
  }
}

/** 等到头顶标签至少 3 个（说明队员意图已铺开）再截图 */
async function waitIntents(page, want) {
  for (let i = 0; i < 40; i++) {
    const n = await page.evaluate(() => document.querySelectorAll('.tac-intent').length);
    if (n >= want) return n;
    await sleep(400);
  }
  return page.evaluate(() => document.querySelectorAll('.tac-intent').length);
}

for (const vp of VIEWPORTS) {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  await page.setViewport({ width: vp.width, height: vp.height, deviceScaleFactor: 2 });
  page.on('pageerror', (e) => { console.log('PAGE EXC', e.message); errors++; });

  await page.goto(PAGE_URL, { waitUntil: 'load' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'load' });
  await sleep(600);

  await enterRun(page);
  await sleep(700);
  await page.screenshot({ path: `${OUT}/${vp.tag}-home.png` });

  await page.evaluate(() => {
    const b = document.querySelector('#btn-deploy');
    if (b && !b.disabled) b.click();
  });
  await sleep(1600);

  // 推进到中段：队员散开、标签互不遮蔽
  await sleep(5200);
  const n = await waitIntents(page, 3);
  const texts = await page.evaluate(() =>
    [...document.querySelectorAll('.tac-intent')].map((t) => t.textContent.trim())
  );
  console.log(`  ${vp.tag}: 标签 ${n} 个 · ${texts.join(' / ')}`);
  await page.screenshot({ path: `${OUT}/${vp.tag}-tac.png` });

  // 特写：取战场中央 70% 区域
  const box = await page.evaluate(() => {
    const el = document.querySelector('#tac-wrap') || document.querySelector('#tac-view');
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height };
  });
  if (box) {
    const cw = Math.round(box.w * 0.78);
    const ch = Math.round(box.h * 0.62);
    await page.screenshot({
      path: `${OUT}/${vp.tag}-intent-closeup.png`,
      clip: {
        x: Math.round(box.x + (box.w - cw) / 2),
        y: Math.round(box.y + (box.h - ch) / 2),
        width: cw,
        height: ch
      }
    });
  }
  await ctx.close();
}

console.log(`\n页面错误 ${errors} 条 · 输出 ${OUT}`);
await browser.close();

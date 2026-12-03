/**
 * v3.12.0 战斗画面视觉确认。
 * 镜头改动只影响「何时推拉」，但要确认降频没有带来副作用：
 *   视锥是否仍然连续跟随、迷雾有没有错位、单位是否出画。
 */
import puppeteer from 'puppeteer-core';
import fs from 'fs';
import { PAGE_URL, LAUNCH } from '../lib/target.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/* --landscape 走横屏：相机取景依赖容器宽度，横屏必须单独确认 */
const LAND = process.argv.includes('--landscape');
const OUT = LAND ? '/tmp/cam-shots-land' : '/tmp/cam-shots';
fs.mkdirSync(OUT, { recursive: true });
const meta = fs.readFileSync('/tmp/meta.json', 'utf8');
const browser = await puppeteer.launch(LAUNCH);
const page = await browser.newPage();
await page.setViewport(LAND ? { width: 900, height: 460, deviceScaleFactor: 2 }
                            : { width: 460, height: 920, deviceScaleFactor: 2 });
const errs = [];
page.on('pageerror', (e) => errs.push(e.message));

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
await sleep(1500);

/* 1× 速度，观察真实节奏 */
for (let i = 0; i < 4; i++) {
  await sleep(7000);
  const st = await page.evaluate(() => {
    const svg = document.querySelector('.tac-view svg');
    const vb = svg ? svg.getAttribute('viewBox') : '';
    const cones = document.querySelectorAll('.tac-vision-cone').length;
    const units = document.querySelectorAll('.tac-unit').length;
    const fog = document.querySelector('#fog-memory') ? 'yes' : 'no';
    return { vb, cones, units, fog };
  });
  await page.screenshot({ path: `${OUT}/tac-${i + 1}.png` });
  console.log(`  ${i + 1}: viewBox=${st.vb}  视锥=${st.cones}  单位=${st.units}  迷雾=${st.fog}`);
}
console.log('JS 错误:', errs.length ? errs.slice(0, 3) : '无');
console.log('截图目录:', OUT);
await browser.close();

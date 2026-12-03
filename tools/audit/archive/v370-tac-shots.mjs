/**
 * v3.7.0 战术屏截图：敌方投掷物警示圈
 * 用法：node tools/audit/v370-tac-shots.mjs（前置 node tools/lib/serve.mjs）
 */
import puppeteer from 'puppeteer-core';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const OUT = '/workspace/BreachMoment-v3.7.0-截图/';
const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome', headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu']
});

async function toTac(page) {
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'load' });
  await sleep(1100);
  await page.evaluate(() => { const s = document.querySelector('.tb-skip'); if (s) s.click(); });
  await sleep(300);
  await page.evaluate(() => document.querySelector('#btn-start-action').click());
  await sleep(700);
  for (let i = 0; i < 4; i++) {
    const got = await page.evaluate(() => {
      const c = document.querySelector('[data-recruit-candidate]');
      if (c) { c.click(); return true; }
      return false;
    });
    if (!got) break;
    await sleep(500);
  }
  await sleep(700);
  await page.evaluate(() => { const d = document.querySelectorAll('[data-difficulty]'); if (d[0]) d[0].click(); });
  await sleep(1000);
  await page.evaluate(() => { const b = document.querySelector('#btn-deploy'); if (b && !b.disabled) b.click(); });
  await sleep(2400);
}

let shot = 0;
for (const vp of [{ tag: 'land', w: 1280, h: 800 }, { tag: 'small', w: 640, h: 360 }]) {
  let got = false;
  for (let attempt = 0; attempt < 3 && !got; attempt++) {
    const ctx = await browser.createBrowserContext();
    const page = await ctx.newPage();
    await page.setViewport({ width: vp.w, height: vp.h, deviceScaleFactor: 2 });
    await page.goto('http://127.0.0.1:8131/index.html', { waitUntil: 'load' });
    await toTac(page);
    const onTac = await page.evaluate(() => !!document.querySelector('#screen-tac.active'));
    if (!onTac) { await ctx.close(); continue; }

    /* 等警示圈出现：投掷只发生在有自爆兵/步枪兵的局，最多等 90 秒 */
    for (let i = 0; i < 1800; i++) {
      const n = await page.evaluate(() => document.querySelectorAll('.tac-throw').length);
      if (n > 0) {
        await page.screenshot({ path: OUT + `05-投掷警示圈-${vp.tag}.png` });
        console.log('  PASS ' + vp.tag + ' 抓到投掷警示圈（尝试 ' + (attempt + 1) + '）');
        got = true;
        shot++;
        break;
      }
      await sleep(50);
    }
    if (!got) {
      // 退路：把暂停时的兵种/意图画面留下来，至少有一张战术屏图
      await page.evaluate(() => { const b = document.querySelector('#btn-pause'); if (b && b.textContent.trim() === '暂停') b.click(); });
      await sleep(400);
      await page.screenshot({ path: OUT + `05-战术屏-${vp.tag}.png` });
      console.log('  WARN ' + vp.tag + ' 90 秒内没等到投掷，退回战术屏截图');
    }
    await ctx.close();
  }
}

await browser.close();
console.log('\n投掷截图完成 ' + shot + '/2');
process.exit(shot >= 1 ? 0 : 1);

/**
 * v3.8.1 战术屏截图：队员台词气泡（只截战术播报）
 * 用法：node tools/audit/v380-shots.mjs（前置 node tools/lib/serve.mjs）
 * 命中气泡后先按暂停把这一帧冻住，再截图——否则 2.2 秒的寿命经常拍空。
 */
import puppeteer from 'puppeteer-core';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const OUT = '/workspace/BreachMoment-v3.8.2-截图/';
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
  for (let attempt = 0; attempt < 4 && !got; attempt++) {
    const ctx = await browser.createBrowserContext();
    const page = await ctx.newPage();
    await page.setViewport({ width: vp.w, height: vp.h, deviceScaleFactor: 2 });
    await page.goto('http://127.0.0.1:8131/index.html', { waitUntil: 'load' });
    await toTac(page);
    if (!(await page.evaluate(() => !!document.querySelector('#screen-tac.active')))) { await ctx.close(); continue; }

    for (let i = 0; i < 900; i++) {
      const hit = await page.evaluate(() => {
        const t = document.querySelector('.tac-say-text');
        return t ? t.textContent : '';
      });
      if (hit) {
        /* 冻住这一帧：气泡寿命按引擎时间算，暂停就不会过期 */
        await page.evaluate(() => { const b = document.querySelector('#btn-pause'); if (b && b.textContent.trim() === '暂停') b.click(); });
        await sleep(350);
        const still = await page.evaluate(() => {
          const t = document.querySelector('.tac-say-text');
          return t ? t.textContent : '';
        });
        if (!still) continue;
        await page.screenshot({ path: OUT + `01-台词气泡-${vp.tag}.png` });
        console.log('  PASS ' + vp.tag + ' 抓到台词气泡「' + still + '」（尝试 ' + (attempt + 1) + '）');
        got = true;
        shot++;
        break;
      }
      await sleep(60);
    }
    if (!got) console.log('  WARN ' + vp.tag + ' 第 ' + (attempt + 1) + ' 次没等到台词');
    await ctx.close();
  }
}

await browser.close();
console.log('\n台词截图完成 ' + shot + '/2');
process.exit(shot >= 2 ? 0 : 1);

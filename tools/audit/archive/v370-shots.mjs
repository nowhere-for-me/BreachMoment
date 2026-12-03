/**
 * v3.7.0 截图：档案拆解、招募刷新、战场投掷圈
 * 用法：node tools/audit/v370-shots.mjs（前置 node tools/lib/serve.mjs）
 */
import puppeteer from 'puppeteer-core';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const OUT = '/workspace/BreachMoment-v3.7.0-截图/';
import fs from 'fs';
fs.mkdirSync(OUT, { recursive: true });

const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome', headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu']
});

const results = [];
const ok = (n, c, d) => { results.push(!!c); console.log((c ? '  PASS ' : '  FAIL ') + n + (d ? '  ' + d : '')); };

function seedMeta(page) {
  return page.evaluate(() => {
    const CH = window.CQBChars;
    const meta = {
      intel: 6, blueprints: ['quietBell', 'coldPlate', 'twinMirror', 'ironLung'], runs: 4, wins: 2, bestLayer: 2,
      characters: [], squadIds: [], sniperId: null,
      recruitOffers: [
        { id: 'B1', cls: 'scout', tag: 'normal', candidates: [] },
        { id: 'B2', cls: 'gunner', tag: 'normal', candidates: [] }
      ],
      initialRecruitDone: true, emergencyUsed: false, nextCharId: 1, nextBatchId: 9,
      recruitedElites: [], armory: ['quietBell', 'coldPlate', 'twinMirror', 'ironLung'],
      samples: 3, specialUse: { quietBell: 2, twinMirror: 1 }
    };
    ['scout', 'breacher', 'assaulter', 'gunner'].forEach((cls) => {
      const c = CH.generateCharacter(meta, { cls });
      c.status = 'ok'; c.injury = 0; c.pollution = 0;
      meta.characters.push(c); meta.squadIds.push(c.id);
    });
    // 招募批次要真实候选，刷新才有东西可换
    meta.recruitOffers = CH.makeRecruitBatches(meta, 2).map((b, i) => Object.assign(b, { id: 'B' + (i + 1) }));
    localStorage.setItem('breachMoment.meta.v1', JSON.stringify(meta));
    localStorage.setItem('breachMoment.settings.v1', JSON.stringify({
      sound: false, theme: 'dark', tourDone: true, difficulty: 'standard',
      roster: { squadName: 'BR-04', names: {} }
    }));
    return meta.characters.length;
  });
}

for (const vp of [{ tag: 'land', w: 1280, h: 800 }, { tag: 'small', w: 640, h: 360 }]) {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  await page.setViewport({ width: vp.w, height: vp.h, deviceScaleFactor: 2 });
  await page.goto('http://127.0.0.1:8131/index.html', { waitUntil: 'load' });
  await seedMeta(page);
  await page.reload({ waitUntil: 'load' });
  await sleep(900);

  /* 档案：点第二行进入详情，抓拆解按钮 */
  await page.evaluate(() => {
    const b = document.querySelector('[data-landing-archive]') || document.querySelector('#btn-archive');
    if (b) b.click();
  });
  await sleep(600);
  const archShown = await page.evaluate(() => !!document.querySelector('.archive-list'));
  ok(vp.tag + ' 档案列表打开', archShown);
  if (archShown) await page.screenshot({ path: OUT + `01-异常档案-${vp.tag}.png` });

  const entry = await page.evaluate(() => {
    const rows = [...document.querySelectorAll('.archive-row.owned')];
    if (!rows.length) return null;
    rows[0].click();
    return rows[0].getAttribute('data-archive');
  });
  await sleep(600);
  const hasSalvage = await page.evaluate(() => !!document.querySelector('[data-salvage]'));
  ok(vp.tag + ' 详情页出现拆解按钮', hasSalvage, String(entry));
  if (hasSalvage) await page.screenshot({ path: OUT + `02-档案拆解-${vp.tag}.png` });

  /* 点拆解 → 确认弹层 */
  if (hasSalvage) {
    await page.evaluate(() => document.querySelector('[data-salvage]').click());
    await sleep(500);
    const confirm = await page.evaluate(() => !!document.querySelector('[data-confirm]'));
    ok(vp.tag + ' 拆解确认弹层', confirm);
    if (confirm) await page.screenshot({ path: OUT + `03-拆解确认-${vp.tag}.png` });
    await page.evaluate(() => {
      const c = document.querySelector('[data-cancel]');
      if (c) c.click();
    });
    await sleep(300);
  }
  await page.evaluate(() => {
    const b = document.querySelector('[data-back-archive]');
    if (b) b.click();
  });
  await sleep(400);
  await page.evaluate(() => {
    const b = document.querySelector('[data-close]');
    if (b) b.click();
  });
  await sleep(400);

  /* 招募：开始行动 → 选难度 → 大厅 → 招募 */
  const toHome = await page.evaluate(() => {
    const b = document.querySelector('#btn-start-action');
    if (!b) return false;
    b.click();
    return true;
  });
  await sleep(800);
  await page.evaluate(() => {
    const d = document.querySelector('[data-difficulty]');
    if (d) d.click();
  });
  await sleep(1200);
  /* 招募入口在角色池页：大厅 → 角色池 → 招募 */
  await page.evaluate(() => {
    const b = document.querySelector('[data-lobby-roster]') || document.querySelector('[data-squad-manage]');
    if (b) b.click();
  });
  await sleep(900);
  const recruitBtn = await page.evaluate(() => {
    const b = document.querySelector('[data-open-recruit]');
    if (b) { b.click(); return true; }
    return false;
  });
  await sleep(800);
  const hasReroll = await page.evaluate(() => document.querySelectorAll('[data-reroll-batch]').length);
  ok(vp.tag + ' 招募页出现刷新按钮', hasReroll > 0, 'n=' + hasReroll + ' start=' + toHome + ' entry=' + recruitBtn);
  if (hasReroll > 0) await page.screenshot({ path: OUT + `04-招募刷新-${vp.tag}.png` });

  await ctx.close();
}

await browser.close();
const bad = results.filter(x => !x).length;
console.log(`\n截图验收：${results.length - bad}/${results.length} 通过，输出 ${OUT}`);
process.exit(bad ? 1 : 0);

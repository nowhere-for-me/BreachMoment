import puppeteer from 'puppeteer-core';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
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
  await sleep(2600);
}

/* 单次尝试：走到战术屏，抓一个残血目标并完成收容。失败返回 null 由外层重试。 */
async function attempt(vp) {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  await page.setViewport({ width: vp.w, height: vp.h, deviceScaleFactor: 2, isMobile: vp.w < 600, hasTouch: vp.w < 600 });
  await page.goto('http://127.0.0.1:8131/index.html', { waitUntil: 'load' });
  await toTac(page);

  const onTac = await page.evaluate(() => !!document.querySelector('#screen-tac.active'));
  if (!onTac) { await ctx.close(); return null; }

  await page.evaluate(() => { const b = document.querySelector('#btn-pause'); if (b && b.textContent.trim() === '暂停') b.click(); });
  await sleep(400);
  const chip0 = await page.evaluate(() => {
    const c = document.querySelector('[data-cmd-contain]');
    return c ? c.textContent.trim() : null;
  });
  await page.screenshot({ path: `/tmp/v360/tac-cmd-${vp.tag}.png` });
  await page.evaluate(() => { const b = document.querySelector('#btn-pause'); if (b && b.textContent.trim() === '继续') b.click(); });

  /* 高速轮询：一旦有敌人进入可收容状态，立刻下令（全队随即停火，窗口保持） */
  let picked = null;
  for (let i = 0; i < 900; i++) {
    const t = await page.evaluate(() => {
      const s = window.CQB_RT && window.CQB_RT.session;
      if (!s) return null;
      const sn = s.snapshot();
      const e = (sn.enemies || []).find(x => x.containable);
      if (!e) return null;
      return { id: e.id, hp: e.hp, ok: s.setContain(e.id) };
    });
    if (t && t.ok) { picked = t; break; }
    await sleep(55);
  }
  if (!picked) {
    console.log('  · ' + vp.tag + ' 本轮未出现残血窗口，重试');
    await ctx.close();
    return null;
  }

  await sleep(250);
  await page.evaluate(() => { const b = document.querySelector('#btn-pause'); if (b && b.textContent.trim() === '暂停') b.click(); });
  await sleep(450);
  const state = await page.evaluate(() => ({
    domHighlights: document.querySelectorAll('.tac-unit.containable').length,
    chip: (document.querySelector('[data-cmd-contain]') || {}).textContent || ''
  }));
  await page.screenshot({ path: `/tmp/v360/tac-contain-order-${vp.tag}.png` });

  await page.evaluate(() => { const b = document.querySelector('#btn-pause'); if (b && b.textContent.trim() === '继续') b.click(); });
  let sawWork = false;
  for (let i = 0; i < 50; i++) {
    await sleep(350);
    const has = await page.evaluate(() =>
      [...document.querySelectorAll('.tac-intent')].some(e => e.textContent.trim() === '收容'));
    if (has) { sawWork = true; break; }
  }
  await page.evaluate(() => { const b = document.querySelector('#btn-pause'); if (b && b.textContent.trim() === '暂停') b.click(); });
  await sleep(400);
  const work = await page.evaluate(() => ({
    intents: [...document.querySelectorAll('.tac-intent')].map(e => e.textContent.trim())
  }));
  await page.screenshot({ path: `/tmp/v360/tac-contain-work-${vp.tag}.png` });

  await page.evaluate(() => { const b = document.querySelector('#btn-pause'); if (b && b.textContent.trim() === '继续') b.click(); });
  let contained = 0;
  for (let i = 0; i < 40; i++) {
    await sleep(500);
    contained = await page.evaluate(() => {
      const s = window.CQB_RT && window.CQB_RT.session;
      if (!s) return 0;
      return (s.snapshot().enemies || []).filter(e => e.status === 'contained').length;
    });
    if (contained > 0) break;
  }
  await page.evaluate(() => { const b = document.querySelector('#btn-pause'); if (b && b.textContent.trim() === '暂停') b.click(); });
  await sleep(400);
  await page.screenshot({ path: `/tmp/v360/tac-contained-${vp.tag}.png` });

  await ctx.close();
  if (contained < 1) {
    console.log('  · ' + vp.tag + ' 封存未完成，重试');
    return null;
  }
  return { chip0, picked, state, sawWork, work, contained };
}

const results = [];
for (const vp of [{ tag: 'land', w: 915, h: 412 }, { tag: 'port', w: 412, h: 915 }]) {
  let got = null;
  for (let k = 0; k < 4 && !got; k++) got = await attempt(vp);
  results.push({ vp, got });
}

let fail = 0;
for (const r of results) {
  const t = r.got;
  const p = (name, cond, detail) => {
    console.log((cond ? '  PASS ' : '  FAIL ') + r.vp.tag + ' ' + name + (detail ? '  ' + detail : ''));
    if (!cond) fail++;
  };
  p('进入战术屏并抓到可收容目标', !!t, t ? JSON.stringify(t.picked) : '');
  if (!t) continue;
  p('指令面板有收容入口', t.chip0 === '收容', String(t.chip0));
  p('战场有可收容高亮', t.state.domHighlights >= 1, 'dom=' + t.state.domHighlights);
  p('面板显示收容目标', /收容 .+ ×/.test((t.state.chip || '').trim()), t.state.chip.trim());
  p('封存时头顶出现「收容」', t.sawWork && t.work.intents.indexOf('收容') >= 0, JSON.stringify(t.work.intents));
  p('收容完成', t.contained >= 1, 'contained=' + t.contained);
}

await browser.close();
console.log('\n=== ' + (fail ? 'FAIL ' + fail : '全部通过') + ' / ' + results.length + ' 视口 ===');
process.exit(fail ? 1 : 0);

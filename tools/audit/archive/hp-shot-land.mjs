/* 血量演出取证：强制回放一局含倒地救援的战斗，抓关键时刻截图 */
import puppeteer from 'puppeteer-core';
import fs from 'fs';

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const OUT = '/tmp/hpl';
fs.mkdirSync(OUT, { recursive: true });

const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu']
});
const page = await browser.newPage();
await page.setViewport({ width: 915, height: 412, deviceScaleFactor: 1 });
page.on('pageerror', e => console.log('PAGE EXC', e.message));

await page.goto('http://127.0.0.1:8131/index.html', { waitUntil: 'load' });
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: 'load' });
await sleep(700);

/* 换一个必然产生「倒地 + 救援」的种子 */
const found = await page.evaluate(() => {
  const orig = window.CQBEngine.simulate;
  let hit = null;
  window.CQBEngine.simulate = function (m, p, l, seed, r, o) {
    if (hit) return hit;
    for (let i = 0; i < 600; i++) {
      const s = orig(m, p, l, 'hp-probe-' + i, r, o);
      if (!s.valid) continue;
      const downed = s.events.filter(e => e.kind === 'downed');
      if (downed.length && s.events.some(e => e.kind === 'revive')) {
        hit = s;
        return s;
      }
    }
    return orig(m, p, l, seed, r, o);
  };
  return true;
});

await page.evaluate(() => document.querySelector('#btn-start-action').click());
await sleep(500);
for (let i = 0; i < 140; i++) {
  const st = await page.evaluate(() => ({
    d: document.querySelectorAll('[data-difficulty]').length,
    c: document.querySelectorAll('[data-recruit-candidate]').length,
    m: !!document.querySelector('.modal'),
    a: [...document.querySelectorAll('.screen')].find(el => el.classList.contains('active'))?.id
  }));
  if (st.a === 'screen-home' && !st.m) break;
  if (st.d) { await page.evaluate(() => document.querySelectorAll('[data-difficulty]')[0].click()); await sleep(620); continue; }
  if (st.c) { await page.evaluate(() => document.querySelectorAll('[data-recruit-candidate]')[0].click()); await sleep(420); continue; }
  await sleep(250);
}
await sleep(600);
await page.evaluate(() => {
  const n = [...document.querySelectorAll('[data-node]')].find(el => el.getBoundingClientRect().width > 0);
  if (n) n.click();
});
await sleep(900);
await page.evaluate(() => { const x = document.querySelector('#btn-execute'); if (x) x.click(); });
await sleep(500);
await page.evaluate(() => { const x = document.querySelector('[data-go]'); if (x) x.click(); });

/* 轮询：出现中弹就截一张，出现倒地再截一张，救援完成再截一张 */
let shotWound = false, shotDown = false, shotRevive = false;
let n = 0;
for (let i = 0; i < 900; i++) {
  const st = await page.evaluate(() => {
    const bar = document.querySelector('#exec-status-bar');
    const cards = bar ? [...bar.querySelectorAll('.status-card')] : [];
    return {
      down: cards.some(c => c.classList.contains('downed')),
      kia: cards.some(c => c.classList.contains('kia')),
      states: cards.map(c => (c.querySelector('.status-state') || {}).textContent || '').join(','),
      hps: cards.map(c => (c.querySelector('.status-vitals em') || {}).textContent || '').join(','),
      time: (document.querySelector('.hud-time') || {}).textContent || '',
      done: !!document.querySelector('#screen-debrief.active')
    };
  });
  if (!shotWound && st.hps && st.hps.split(',').some(v => v && v !== '10' && v !== '0')) {
    shotWound = true;
    await page.screenshot({ path: OUT + '/1-wound.png' });
    console.log('wound', st.hps, st.states);
  }
  if (!shotDown && st.down) {
    shotDown = true;
    await sleep(600);
    await page.screenshot({ path: OUT + '/2-downed.png' });
    console.log('downed', st.hps, st.states);
  }
  if (shotDown && !shotRevive && !st.down && st.states.indexOf('DOWN') < 0) {
    shotRevive = true;
    await page.screenshot({ path: OUT + '/3-revive.png' });
    console.log('revive', st.hps, st.states);
  }
  if (st.done) { console.log('debrief'); break; }
  n++;
  await sleep(120);
}
await page.screenshot({ path: OUT + '/4-last.png' });
console.log('done shots', { shotWound, shotDown, shotRevive }, 'loops', n);
await browser.close();

/* 战术意图演出取证：抓「敌人头顶意图标签」「我方掩护虚线环」两张图 */
import puppeteer from 'puppeteer-core';
import fs from 'fs';

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const OUT = process.env.OUT || '/tmp/tacintent';
fs.mkdirSync(OUT, { recursive: true });

const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu']
});
const page = await browser.newPage();
const VW = Number(process.env.VW || 412), VH = Number(process.env.VH || 915);
await page.setViewport({ width: VW, height: VH, deviceScaleFactor: 1 });
page.on('pageerror', e => console.log('PAGE EXC', e.message));

await page.goto('http://127.0.0.1:8131/index.html', { waitUntil: 'load' });
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: 'load' });
await sleep(700);

/* 挑一局同时有「溃退/增援」与「掩护待命」的种子 */
const picked = await page.evaluate(() => {
  const orig = window.CQBEngine.simulate;
  let hit = null;
  window.CQBEngine.simulate = function (m, p, l, seed, r, o) {
    if (hit) return hit;
    for (let i = 0; i < 800; i++) {
      const s = orig(m, p, l, 'intent-probe-' + i, r, o);
      if (!s.valid) continue;
      const kinds = {};
      s.events.forEach(e => {
        if (e.kind === 'move') kinds[e.reason] = (kinds[e.reason] || 0) + 1;
      });
      const tactical = (kinds.rout || 0) + (kinds.reinforce || 0) + (kinds.charge || 0);
      const covers = s.stats.tac ? s.stats.tac.cover : 0;
      if (tactical >= 2 && covers >= 3) {
        hit = s;
        window.__probeInfo = {
          kinds: kinds,
          tac: s.stats.tac,
          bound: s.events.filter(e => e.kind === 'bound').length,
          sample: s.events.filter(e => e.kind === 'bound').slice(0, 3)
        };
        return s;
      }
    }
    return orig(m, p, l, seed, r, o);
  };
  return true;
});
console.log('probe', picked, JSON.stringify(await page.evaluate(() => window.__probeInfo || null)));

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

let shotIntent = false, shotCover = false, shotRout = false;
let intentText = '', coverCount = 0;
for (let i = 0; i < 1400; i++) {
  const st = await page.evaluate(() => {
    const box = document.querySelector('#tac-view');
    const br = box ? box.getBoundingClientRect() : { top: 0, bottom: 9999, left: 0, right: 9999 };
    const intents = [...document.querySelectorAll('.tac-intent')].map(el => {
      const r = el.getBoundingClientRect();
      return {
        text: el.textContent,
        cls: el.getAttribute('class'),
        inView: r.top >= br.top + 4 && r.bottom <= br.bottom - 4 && r.left >= br.left + 4 && r.right <= br.right - 4
      };
    });
    const covers = document.querySelectorAll('.tac-unit.op.covering').length;
    return {
      intents: intents,
      covers: covers,
      done: !!document.querySelector('#screen-debrief.active')
    };
  });
  if (!shotIntent && st.intents.some(x => x.inView)) {
    shotIntent = true;
    intentText = st.intents.map(x => x.text).join('|');
    await sleeping(140);
    await page.screenshot({ path: OUT + '/1-enemy-intent.png' });
    console.log('intent', intentText, JSON.stringify(st.intents[0] || {}));
  }
  if (!shotRout && st.intents.some(x => x.inView && (x.text === '溃退' || x.text === '增援' || x.text === '转移'))) {
    shotRout = true;
    await page.screenshot({ path: OUT + '/2-rout.png' });
    console.log('rout/reinforce', st.intents.map(x => x.text).join('|'));
  }
  if (!shotCover && st.covers >= 2) {
    shotCover = true;
    coverCount = st.covers;
    await page.screenshot({ path: OUT + '/3-covering.png' });
    console.log('covering', st.covers);
  }
  if (st.done) { console.log('debrief'); break; }
  if (shotIntent && shotCover && shotRout) break;
  await sleep(110);
}
await page.screenshot({ path: OUT + '/4-last.png' });
console.log('done', { shotIntent, shotCover, shotRout, intentText, coverCount });
await browser.close();

async function sleeping(ms) { await sleep(ms); }

import puppeteer from 'puppeteer-core';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox','--disable-dev-shm-usage','--disable-gpu'] });
const page = await browser.newPage();
const errs = [];
page.on('pageerror', e => errs.push(e.message));
await page.setViewport({ width: 412, height: 915 });
await page.goto('http://127.0.0.1:8131/index.html', { waitUntil: 'load' });
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: 'load' });
await sleep(700);
await page.evaluate(() => document.getElementById('btn-start-action').click());
await sleep(400);
// 记录每批招募后的模态内容
for (let i = 0; i < 5; i++) {
  const st = await page.evaluate(() => {
    const m = document.querySelector('#modal-root');
    if (!m || !m.classList.contains('open')) return { open: false };
    const c = m.querySelector('[data-pick], .recruit-card, .candidate');
    const kicker = m.querySelector('.modal-kicker');
    return { open: true, kicker: kicker ? kicker.textContent : '', cardFound: !!c };
  });
  console.log('batch', i, JSON.stringify(st));
  if (!st.open) break;
  await page.evaluate(() => {
    const m = document.querySelector('#modal-root');
    const c = m.querySelector('[data-pick], .recruit-card, .candidate');
    if (c) c.click();
  });
  await sleep(400);
}
await sleep(600);
const st2 = await page.evaluate(() => {
  const m = document.querySelector('#modal-root');
  return {
    open: m && m.classList.contains('open'),
    text: m ? m.textContent.trim().slice(0, 120) : '',
    buttons: m ? [...m.querySelectorAll('button')].map(b => b.textContent.trim().slice(0, 12)) : []
  };
});
console.log('after 4 batches:', JSON.stringify(st2, null, 1));
// 点击难度按钮
await page.evaluate(() => {
  const m = document.querySelector('#modal-root');
  const b = m && [...m.querySelectorAll('button')].find(x => /标准/.test(x.textContent) && !x.disabled);
  if (b) b.click();
});
await sleep(800);
const st3 = await page.evaluate(() => ({
  screens: [...document.querySelectorAll('.screen.active')].map(s => s.id),
  modalOpen: document.querySelector('#modal-root').classList.contains('open'),
  runSaved: !!localStorage.getItem('breachMoment.run.v1'),
  metaKeys: Object.keys(localStorage)
}));
console.log('after difficulty:', JSON.stringify(st3, null, 1));
console.log('errors:', errs.length ? errs : 'none');
await browser.close();

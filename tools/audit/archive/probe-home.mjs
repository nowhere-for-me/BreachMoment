import puppeteer from 'puppeteer-core';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox','--disable-dev-shm-usage','--disable-gpu'] });
const page = await browser.newPage();
await page.setViewport({ width: 412, height: 915 });
await page.goto('http://127.0.0.1:8131/index.html', { waitUntil: 'load' });
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: 'load' });
await sleep(700);
// 快速过招募+难度
await page.evaluate(() => document.getElementById('btn-start-action').click());
await sleep(400);
for (let i = 0; i < 4; i++) {
  await page.evaluate(() => {
    const m = document.querySelector('#modal-root');
    if (!m || !m.classList.contains('open')) return;
    const c = m.querySelector('[data-pick], .recruit-card, .candidate');
    if (c) c.click();
  });
  await sleep(350);
}
await page.evaluate(() => {
  const m = document.querySelector('#modal-root');
  const b = m && [...m.querySelectorAll('button')].find(x => /标准/.test(x.textContent) && !x.disabled);
  if (b) b.click();
});
await sleep(800);
const home = await page.evaluate(() => {
  const scr = document.querySelector('#screen-home');
  const nodes = scr ? [...scr.querySelectorAll('[class*="map-node"], [data-node]')].slice(0, 10).map(n => ({
    cls: (n.className.baseVal !== undefined ? n.className.baseVal : n.className).slice(0, 44),
    data: n.getAttribute('data-node'),
    disabled: n.disabled,
    visible: !!n.offsetParent
  })) : [];
  const tabs = [...scr.querySelectorAll('[data-tab], .home-tab')].map(t => t.textContent.trim().slice(0, 10));
  const btns = [...scr.querySelectorAll('button')].map(b => ({ t: b.textContent.trim().slice(0, 14), en: !b.disabled }));
  return { nodes, tabs, btns: btns.slice(0, 12) };
});
console.log(JSON.stringify(home, null, 1));
await browser.close();

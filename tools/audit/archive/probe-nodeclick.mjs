import puppeteer from 'puppeteer-core';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox','--disable-dev-shm-usage','--disable-gpu'] });
const page = await browser.newPage();
const errs = []; page.on('pageerror', e => errs.push(e.message));
await page.setViewport({ width: 412, height: 915 });
await page.goto('http://127.0.0.1:8131/index.html', { waitUntil: 'load' });
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: 'load' });
await sleep(700);
await page.evaluate(() => document.getElementById('btn-start-action').click());
await sleep(450);
for (let i = 0; i < 6; i++) {
  const st = await page.evaluate(() => {
    const m = document.querySelector('#modal-root');
    if (!m || !m.classList.contains('open')) return 'closed';
    if (m.querySelector('[data-difficulty]')) { m.querySelector('[data-difficulty="standard"]').click(); return 'difficulty'; }
    const btn = [...m.querySelectorAll('button')].find(b => /^招募$/.test(b.textContent.trim()) && !b.disabled);
    if (btn) { btn.click(); return 'recruit'; }
    return 'none';
  });
  if (st === 'difficulty') break;
  await sleep(380);
}
await sleep(800);
// 直接点击节点并观察
const r = await page.evaluate(() => {
  const n = document.querySelector('.map-node.available[data-node]');
  if (!n) return 'no node';
  let fired = false;
  document.getElementById('screen-home').addEventListener('click', () => { fired = true; }, { once: true });
  n.click();
  return { fired, id: n.getAttribute('data-node') };
});
console.log('click result:', JSON.stringify(r));
await sleep(900);
console.log('screen:', await page.evaluate(() => [...document.querySelectorAll('.screen.active')].map(s => s.id).join(',')));
console.log('errors:', errs.length ? errs : 'none');
await browser.close();

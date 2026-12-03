import puppeteer from 'puppeteer-core';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox','--disable-dev-shm-usage','--disable-gpu'] });
const page = await browser.newPage();
const errs = [];
page.on('pageerror', e => errs.push(e.message));
page.on('console', m => { if (m.type()==='error') errs.push(m.text()); });
await page.setViewport({ width: 412, height: 915 });
await page.goto('http://127.0.0.1:8131/index.html', { waitUntil: 'load' });
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: 'load' });
await sleep(700);
await page.evaluate(() => document.getElementById('btn-start-action').click());
await sleep(500);
const st = await page.evaluate(() => {
  const modal = document.querySelector('#modal-root');
  return {
    modalOpen: !!(modal && modal.classList.contains('open')),
    modalHtmlLen: modal ? modal.innerHTML.length : 0,
    modalText: modal ? modal.textContent.trim().slice(0, 80) : '',
    meta: localStorage.getItem('breachmeta') ? 'present' : 'absent',
    keys: Object.keys(localStorage),
    screens: [...document.querySelectorAll('.screen.active')].map(s => s.id)
  };
});
console.log(JSON.stringify(st, null, 1));
console.log('errors:', errs.length ? errs.slice(0,4) : 'none');
await browser.close();

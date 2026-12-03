import puppeteer from 'puppeteer-core';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox','--disable-dev-shm-usage','--disable-gpu'] });
const page = await browser.newPage();
await page.setViewport({ width: 412, height: 915 });
await page.goto('http://127.0.0.1:8131/index.html', { waitUntil: 'load' });
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: 'load' });
await sleep(700);
const info = await page.evaluate(() => {
  const btns = [...document.querySelectorAll('button')].map(b => ({
    text: b.textContent.trim().slice(0, 24),
    disabled: b.disabled,
    visible: !!b.offsetParent,
    id: b.id
  }));
  const modal = document.querySelector('#modal-root');
  return { btns: btns.filter(b => b.visible), modalOpen: modal && modal.classList.contains('open') };
});
console.log(JSON.stringify(info, null, 1));
await browser.close();

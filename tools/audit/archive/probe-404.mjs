import puppeteer from 'puppeteer-core';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox','--disable-dev-shm-usage','--disable-gpu'] });
const page = await browser.newPage();
const missing = [];
page.on('response', r => { if (r.status() === 404) missing.push(r.url()); });
await page.setViewport({ width: 412, height: 915 });
await page.goto('http://127.0.0.1:8131/index.html', { waitUntil: 'networkidle0' });
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: 'networkidle0' });
await sleep(800);
// 触发音频与头像加载
await page.evaluate(() => { const b=[...document.querySelectorAll('button')]; b.forEach(x=>{ if(/确认|开始/.test(x.textContent)) x.click(); }); });
await sleep(800);
console.log('404 resources:', JSON.stringify(missing, null, 1));
// 顺便看首页结构
const ui = await page.evaluate(() => ({
  screens: [...document.querySelectorAll('.screen.active')].map(s=>s.id),
  buttons: [...document.querySelectorAll('button')].map(b=>b.textContent.trim().slice(0,18)).slice(0,14)
}));
console.log(JSON.stringify(ui, null, 1));
await browser.close();

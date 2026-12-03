import puppeteer from 'puppeteer-core';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox','--disable-dev-shm-usage','--disable-gpu'] });
const page = await browser.newPage();
await page.setViewport({ width: 412, height: 915 });
await page.goto('http://127.0.0.1:8131/index.html', { waitUntil: 'load' });
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: 'load' });
await sleep(600);
// 直接注入一个假的 op 单位并加 covering，检查计算样式
const r = await page.evaluate(() => {
  const svg = document.querySelector('.tac-units');
  if (!svg) return 'no svg';
  return { count: svg.children.length };
});
console.log(r);
const style = await page.evaluate(() => {
  const ring = document.querySelector('.tac-unit.op .tac-op-ring');
  if (!ring) return 'no ring';
  const g = ring.closest('.tac-unit');
  g.classList.add('covering');
  const cs = getComputedStyle(ring);
  return { dash: cs.strokeDasharray, width: cs.strokeWidth, anim: cs.animationName, cls: g.getAttribute('class') };
});
console.log(style);
await browser.close();

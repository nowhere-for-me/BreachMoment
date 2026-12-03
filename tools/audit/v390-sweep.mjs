/**
 * v3.9.0 入室切角：高频采样抓 .tac-pose-sweep。
 * 切角只有 0.85 秒，1 秒一次的探针必然漏，所以 110ms 采一次。
 */
import puppeteer from 'puppeteer-core';
import fs from 'fs';
import { PAGE_URL, LAUNCH } from '../lib/target.mjs';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const meta = fs.readFileSync('/tmp/meta.json', 'utf8');
const b = await puppeteer.launch(LAUNCH);
const p = await b.newPage();
await p.setViewport({ width: 915, height: 412, deviceScaleFactor: 2 });
const errs = [];
p.on('pageerror', e => errs.push(e.message));
await p.goto(PAGE_URL, { waitUntil: 'load' });
await p.evaluate(m => { localStorage.clear(); localStorage.setItem('breachMoment.meta.v1', m); }, meta);
await p.reload({ waitUntil: 'load' });
await sleep(750);
const click = async s => { await p.evaluate(x => { const e = document.querySelector(x); if (e) e.click(); }, s); await sleep(380); };
await click('#btn-start-action');
await p.evaluate(() => { const x = document.querySelector('.tb-skip'); if (x) x.click(); });
await sleep(300);
await click('[data-difficulty="high"]');
await click('#btn-deploy');
let seen = 0, shot = false;
for (let i = 0; i < 260; i++) {
  await sleep(110);
  const n = await p.evaluate(() => document.querySelectorAll('.tac-pose-sweep').length);
  if (n > 0) {
    seen = Math.max(seen, n);
    if (!shot) { await p.screenshot({ path: '/tmp/v390-sweep.png' }); shot = true; console.log('切角捕获于第', (i * 0.11).toFixed(1), '秒，节点', n); }
  }
}
console.log('  切角峰值节点', seen, '| JS 错误', errs.length);
await b.close();

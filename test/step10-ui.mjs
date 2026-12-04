import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';
import { launch } from 'puppeteer-core';

const [chromium, output = '../logs/step10'] = process.argv.slice(2);
if (!chromium) throw new Error('Usage: node test/step10-ui.mjs /path/to/chromium [output-directory]');
await mkdir(output, { recursive: true });
const require = createRequire(import.meta.url);
global.CQB_DATA = require('../app/src/js/missions.js');
const RUN = require('../app/src/js/run.js');
const CHARS = require('../app/src/js/characters.js');
const meta = RUN.defaultMeta();
const trained = CHARS.generateCharacter(meta, { cls: 'scout', codename: '样本队员' });
const partner = CHARS.generateCharacter(meta, { cls: 'breacher', codename: '样本替补' });
meta.characters = [trained, partner];
meta.squadIds = [trained.id, partner.id];
meta.initialRecruitDone = true;
meta.runs = 10;
function settle(i, reserve) {
  const field = reserve ? [partner] : meta.characters;
  const run = RUN.createRun(meta, `det:ui-career-${i}`, field);
  const node = run.layers[0][0];
  const events = reserve ? [] : [
    { kind: 'contain', opId: trained.id, short: '样本目标', t: 32 },
    ...(i <= 2 ? [{ kind: 'downed', opId: trained.id, source: '样本敌人', t: 47 }] : [])
  ];
  const stats = { success: true, operatorStates: field.map(c => ({ id: c.id, status: 'ok' })) };
  RUN.applyMissionResult(run, node, { mission: { op: `履历验证 ${i}` }, stats, events }, meta);
}
settle(1, false);
settle(2, false);
settle(3, false);
settle(4, true);
const beforeRecovery = JSON.stringify(meta);
settle(5, true);
const afterRecovery = JSON.stringify(meta);

const preview = spawn(process.execPath, ['test/step7-ui-serve.mjs', '0'], { stdio: ['ignore', 'pipe', 'inherit'] });
let browser;
try {
  const [chunk] = await once(preview.stdout, 'data');
  const url = chunk.toString().match(/http:\/\/127\.0\.0\.1:\d+\/index\.html/)[0];
  browser = await launch({ executablePath: chromium, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewport({ width: 915, height: 412 });
  await page.evaluateOnNewDocument((key, data) => {
    if (!localStorage.getItem(key)) localStorage.setItem(key, data);
  }, RUN.META_KEY, beforeRecovery);
  await page.goto(url, { waitUntil: 'load' });
  const click = selector => page.locator(selector).setTimeout(10000).click();
  async function detail() {
    await click('#btn-roster');
    await click(`[data-char-detail="${trained.id}"]`);
    await page.waitForSelector('.cd-career-track summary', { visible: true });
  }
  await detail();
  const summaries = () => page.$$eval('.cd-career-track summary', els => els.map(el => el.innerText));
  assert.deepEqual(await summaries(), ['熟练封存 · 实时封存耗时 ×0.9', '受创迟疑 · 敌方对其命中率 +3 个百分点 · 后备轮休 1/2']);
  await click('.cd-career-track summary');
  await page.waitForSelector('.cd-career-track[open] li', { visible: true });
  const labels = await page.$$eval('.cd-career-track[open] li', els => els.map(el => el.innerText));
  assert.equal(labels.length, 3);
  assert.match(labels[0], /履历验证 1.*00:32.*完成封存.*样本目标/);
  await page.screenshot({ path: resolve(output, 'career.png') });
  await click('.modal-actions [data-close]');
  await page.evaluate((key, data) => localStorage.setItem(key, data), RUN.META_KEY, afterRecovery);
  await page.reload({ waitUntil: 'load' });
  await detail();
  assert.deepEqual(await summaries(), ['熟练封存 · 实时封存耗时 ×0.9', '受创迟疑 · 已恢复']);
  await page.screenshot({ path: resolve(output, 'recovery.png') });
  assert.deepEqual(errors, []);
  console.log('PASS landscape roster, expandable mission evidence, rest progress and recovered status after reload');
} finally {
  await browser?.close();
  preview.kill();
}

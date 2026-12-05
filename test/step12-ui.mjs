import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { createRequire } from 'node:module';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { launch } from 'puppeteer-core';

const [chromium, output = '../logs/step12'] = process.argv.slice(2);
if (!chromium) throw new Error('Usage: node test/step12-ui.mjs /path/to/chromium [output-directory]');
await mkdir(output, { recursive: true });
const require = createRequire(import.meta.url);
const DATA = global.CQB_DATA = require('../app/src/js/missions.js');
const RUN = require('../app/src/js/run.js');
const CHARS = require('../app/src/js/characters.js');
const meta = RUN.defaultMeta();
meta.initialRecruitDone = true;
meta.runs = 1;
meta.characters = DATA.SQUAD.map(o => CHARS.generateCharacter(meta, { id: o.id, name: o.role, codename: o.role }));
meta.squadIds = meta.characters.map(c => c.id);
const missionKey = 'breachMoment.run.v2';
const run = RUN.createRun(meta, 1, DATA.SQUAD, 'standard', { single: true });
const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const valid = {};
function envelope(value) {
  const bytes = Buffer.from(JSON.stringify(value));
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const raw = JSON.stringify({ payload: bytes.toString('base64'), signature: sign('sha256', bytes, privateKey).toString('base64') });
  valid[raw] = JSON.stringify({ payload: bytes.toString('utf8'), sha256 });
  return { raw, sha256 };
}
const brief = '签名更新的简报 <b>纯文本</b>';
const pack = envelope({ kind: 'breachmoment-content-pack', protocol: 1, revision: 1,
  archive: { phaseClamp: '签名更新的档案 <b>纯文本</b>' },
  brief: { rescue: brief, capture: brief, clear: brief, recover: brief, sabotage: brief },
  weights: { rescue: 1, capture: 1, clear: 1, recover: 1, sabotage: 20 } });
const manifest = envelope({ kind: 'breachmoment-content-manifest', protocol: 1, revision: 1,
  bytes: pack.raw.length, sha256: pack.sha256, notes: '更新测试 <b>纯文本</b>' });
const preview = spawn(process.execPath, ['test/step7-ui-serve.mjs', '0'], { stdio: ['ignore', 'pipe', 'inherit'] });
let browser;
let page;
try {
  const [chunk] = await once(preview.stdout, 'data');
  const url = chunk.toString().match(/http:\/\/127\.0\.0\.1:\d+\/index\.html/)[0];
  browser = await launch({ executablePath: chromium, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  page = await browser.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.setViewport({ width: 915, height: 412 });
  await page.evaluateOnNewDocument((key, initialMeta, initialRun, verified, index, payload) => {
    if (!localStorage.getItem(key)) {
      localStorage.setItem(key, JSON.stringify(initialMeta));
      localStorage.setItem('breachMoment.run.v2', JSON.stringify(initialRun));
    }
    // Emulate the synchronous bridge calls with signed test fixtures and a delayed response.
    window.testRequests = [];
    let next = null;
    let ready = false;
    window.CQBContentNative = {
      configured: () => true,
      verify: value => verified[value] || '',
      start: (kind, rev) => {
        window.testRequests.push([kind, rev]);
        next = kind === 'manifest' ? index : payload;
        setTimeout(() => { ready = true; }, 180);
        return true;
      },
      take: () => {
        if (!ready) return '';
        ready = false;
        return JSON.stringify({ ok: true, text: next });
      },
    };
  }, RUN.META_KEY, meta, run, valid, manifest.raw, pack.raw);
  await page.goto(url, { waitUntil: 'load' });

  async function click(selector) {
    await page.waitForFunction(sel => {
      const el = document.querySelector(sel);
      if (!el || el.disabled || el.closest('.screen:not(.active)')) return false;
      const root = el.closest('.modal-root, .screen');
      if (root && Number(getComputedStyle(root).opacity) < 0.99) return false;
      el.scrollIntoView({ block: 'nearest' });
      const rect = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
    }, { timeout: 10000 }, selector);
    await page.locator(selector).setTimeout(10000).click();
  }
  async function updates() {
    await click('#btn-help');
    await click('[data-help-tab="content"]');
  }
  async function shot(name) {
    await page.screenshot({ path: resolve(output, name + '.png') });
  }
  await updates();
  assert.match(await page.$eval('#help-body', el => el.innerText), /当前内容 内置版/);
  assert.deepEqual(await page.evaluate(() => window.testRequests), []);
  await click('[data-content-action="check"]');
  await page.waitForSelector('[data-content-action="download"]:not([disabled])');
  assert.deepEqual(await page.evaluate(() => window.testRequests), [['manifest', 0]]);
  assert.match(await page.$eval('#help-body', el => el.innerText), /更新测试 <b>纯文本<\/b>/);
  await shot('confirm');
  await click('[data-content-action="download"]');
  await page.waitForFunction(() => document.querySelector('[data-content-status]')?.textContent === '更新已启用。');
  assert.deepEqual(await page.evaluate(() => window.testRequests), [['manifest', 0], ['pack', 1]]);
  const oldMission = await page.evaluate(key => JSON.parse(localStorage.getItem(key)).mission, missionKey);
  assert.deepEqual(oldMission, JSON.parse(JSON.stringify(run.mission)));
  await page.reload({ waitUntil: 'load' });
  assert.deepEqual(await page.evaluate(() => window.testRequests), []);
  await click('#btn-archive');
  await click('#screen-archive.active [data-archive="phaseClamp"]');
  await page.waitForSelector('#modal-root.open .ad-desc', { visible: true });
  assert.match(await page.$eval('.ad-desc', el => el.innerText), /签名更新的档案 <b>纯文本<\/b>/);
  assert.equal(await page.$('.ad-desc b'), null);
  await click('.modal-actions [data-close]');
  await click('[data-overlay-back="archive"]');
  await updates();
  await click('[data-content-action="0"]');
  assert.match(await page.$eval('#help-body', el => el.innerText), /当前内容 内置版/);
  await shot('rollback');
  await click('[data-content-action="1"]');
  await click('[data-overlay-back="help"]');
  await page.evaluate(key => localStorage.removeItem(key), missionKey);
  await page.reload({ waitUntil: 'load' });
  await click('#btn-start-action');
  await click('[data-difficulty="standard"]');
  await click('#screen-home.active #btn-adjust-prep');
  await page.waitForSelector('[data-content-brief]', { visible: true });
  assert.equal(await page.$eval('[data-content-brief]', el => el.innerText), brief);
  assert.equal(await page.$('[data-content-brief] b'), null);
  assert.equal(await page.evaluate(key => JSON.parse(localStorage.getItem(key)).mission.contentRevision, missionKey), 1);
  await shot('brief');
  assert.deepEqual(errors, []);
  console.log('PASS browser manual check and download, literal text, offline reload, rollback, frozen action and new brief');
} catch (error) {
  if (page) console.error(await page.evaluate(() => ({
    screen: document.querySelector('.screen.active')?.id, help: document.querySelector('#help-body')?.innerText.slice(0, 500),
    modal: document.querySelector('#modal-root.open')?.innerText.slice(0, 400), requests: window.testRequests
  })));
  throw error;
} finally {
  await browser?.close();
  preview.kill();
}

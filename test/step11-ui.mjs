import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';
import { launch } from 'puppeteer-core';

const [chromium, output = '../logs/step11'] = process.argv.slice(2);
if (!chromium) throw new Error('Usage: node test/step11-ui.mjs /path/to/chromium [output-directory]');
await mkdir(output, { recursive: true });
const require = createRequire(import.meta.url);
const DATA = global.CQB_DATA = require('../app/src/js/missions.js');
const RUN = require('../app/src/js/run.js');
const CHARS = require('../app/src/js/characters.js');
const meta = RUN.defaultMeta();
meta.initialRecruitDone = true;
meta.runs = 10;
meta.characters = DATA.SQUAD.map((o, i) => CHARS.generateCharacter(meta, {
  id: o.id, cls: ['scout', 'breacher', 'assaulter', 'gunner'][i], name: o.role, codename: o.role
}));
meta.squadIds = meta.characters.map(c => c.id);
const run = RUN.createRun(meta, 'det:echo-pilot-6', DATA.SQUAD, 'standard', { single: true });
assert(run.mission.echoFloor != null);

const preview = spawn(process.execPath, ['test/step7-ui-serve.mjs', '0'], { stdio: ['ignore', 'pipe', 'inherit'] });
let browser;
let page;
try {
  const [chunk] = await once(preview.stdout, 'data');
  const url = chunk.toString().match(/http:\/\/127\.0\.0\.1:\d+\/index\.html/)[0];
  browser = await launch({ executablePath: chromium, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewport({ width: 915, height: 412 });
  await page.evaluateOnNewDocument((key, initialMeta, initialRun) => {
    if (!localStorage.getItem(key)) {
      localStorage.setItem(key, JSON.stringify(initialMeta));
      localStorage.setItem('breachMoment.run.v2', JSON.stringify(initialRun));
    }
    // Fix combat RNG and squad values while leaving the real session, settlement and UI intact.
    document.addEventListener('DOMContentLoaded', () => {
      const simulate = window.CQBEngine.simulate;
      window.CQBEngine.simulate = (mission, plan, loadout, seed, roster, opts) => {
        if (!opts?.hold) return simulate(mission, plan, loadout, seed, roster, opts);
        return simulate(mission, plan, loadout, initialRun.seed, window.CQB_DATA.SQUAD, opts);
      };
    }, { once: true });
  }, RUN.META_KEY, meta, run);
  await page.goto(url, { waitUntil: 'load' });
  async function click(selector) {
    await page.waitForFunction(sel => {
      const el = document.querySelector(sel);
      if (!el || el.disabled || el.closest('.screen:not(.active)')) return false;
      const panel = el.closest('.modal-root, .screen');
      if (panel && Number(getComputedStyle(panel).opacity) < 0.99) return false;
      el.scrollIntoView({ block: 'nearest' });
      const rect = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
    }, { timeout: 10000 }, selector);
    await page.locator(selector).setTimeout(10000).click();
  }
  async function archive() {
    await click('#screen-archive.active [data-archive="phaseClamp"]');
    await page.waitForSelector('#modal-root.open .ad-meta', { visible: true });
  }
  async function shot(name, selector) {
    await page.waitForFunction(sel => {
      const el = document.querySelector(sel);
      if (!el || el.closest('.screen:not(.active)')) return false;
      const panel = el.closest('.modal-root, .screen');
      if (panel && Number(getComputedStyle(panel).opacity) < 0.99) return false;
      el.scrollIntoView({ block: 'center' });
      const r = el.getBoundingClientRect();
      const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return el === top || el.contains(top);
    }, { timeout: 10000 }, selector);
    await page.screenshot({ path: resolve(output, name + '.png') });
  }
  if (await page.$('.tb-skip')) await click('.tb-skip');
  await click('#btn-archive');
  await archive();
  assert.match(await page.$eval('.ad-meta', el => el.innerText), /待封存并完成主目标/);
  await click('.modal-actions [data-close]');
  await click('[data-overlay-back="archive"]');
  await click('#btn-start-action');
  await page.waitForSelector('#screen-home.active #lobby-echo', { visible: true });
  assert.match(await page.$eval('#lobby-echo', el => el.innerText), /F\d+ · 回声壳信号/);
  await shot('lobby', '#lobby-echo');
  await click('#screen-home.active #btn-deploy');
  await page.waitForSelector('#screen-plan.active .prep-note', { visible: true });
  assert.match(await page.$eval('#plan-body .prep-note', el => el.innerText), /回声壳信号/);
  await shot('brief', '#plan-body .prep-note');
  await click('#btn-plan-go');
  assert.equal(await page.$('[data-prep-item="phaseClamp"]'), null);
  await click('#btn-plan-go');
  await click('[data-prep-posture="rescue"]');
  await click('#btn-plan-go');
  await click('[data-prep-launch]');
  await page.waitForFunction(() => window.CQB_RT);
  await page.evaluate(() => window.CQB_RT.finishAll());
  await click('#btn-to-report');
  await page.waitForFunction(() => document.querySelector('#debrief-body').innerText.includes('稳相夹永久开放配发'));
  await page.evaluate(() => {
    const row = [...document.querySelectorAll('#debrief-body li')].find(el => el.innerText.includes('稳相夹永久开放配发'));
    row?.scrollIntoView({ block: 'center' });
  });
  await page.screenshot({ path: resolve(output, 'debrief.png') });
  const saved = await page.evaluate(key => JSON.parse(localStorage.getItem(key)), RUN.META_KEY);
  assert.equal(saved.armory.filter(id => id === 'phaseClamp').length, 1);
  assert(saved.echoCapture);
  await page.reload({ waitUntil: 'load' });
  await click('#btn-archive');
  await archive();
  assert.match(await page.$eval('.ad-meta', el => el.innerText), /永久配发/);
  assert.match(await page.$eval('.ad-body', el => el.innerText), /首次封存记录/);
  assert.equal(await page.$('[data-salvage="phaseClamp"]'), null);
  await shot('archive', '.ad-desc + .cd-h + .ad-effect');
  await click('.modal-actions [data-close]');
  await click('[data-overlay-back="archive"]');
  await click('#btn-start-action');
  await click('[data-loot]');
  if (await page.$('[data-hold]')) await click('[data-hold]');
  await click('#screen-home.active #btn-deploy');
  await click('#btn-plan-go');
  await click('[data-prep-item="quietBell"]');
  await click('[data-prep-item="phaseClamp"]');
  assert.equal(await page.$eval('[data-prep-item="phaseClamp"]', el => el.getAttribute('aria-pressed')), 'true');
  assert.equal(await page.$eval('[data-prep-item="quietBell"]', el => el.getAttribute('aria-pressed')), 'false');
  await shot('equipment', '[data-prep-item="phaseClamp"]');
  assert.deepEqual(errors, []);
  console.log('PASS landscape anomaly brief, actual battle and AAR, archive after reload and permanent gear slot allocation');
} catch (error) {
  if (page) console.error(await page.evaluate(() => ({
    screen: document.querySelector('.screen.active')?.id,
    plan: document.querySelector('#plan-body')?.innerText.slice(0, 450),
    mission: JSON.parse(localStorage.getItem('breachMoment.run.v2'))?.mission?.id,
    modal: document.querySelector('#modal-root[aria-hidden="false"]')?.innerText.slice(0, 350),
    report: document.querySelector('#debrief-body')?.innerText.slice(0, 800)
  })));
  throw error;
} finally {
  await browser?.close();
  preview.kill();
}

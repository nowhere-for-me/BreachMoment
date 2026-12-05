import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { launch } from 'puppeteer-core';

const [chromium, output = '../logs/step9'] = process.argv.slice(2);
if (!chromium) throw new Error('Usage: node test/step9-ui.mjs /path/to/chromium [output-directory]');
await mkdir(output, { recursive: true });
const preview = spawn(process.execPath, ['test/step7-ui-serve.mjs', '0'], { stdio: ['ignore', 'pipe', 'inherit'] });
let browser;
try {
  const [chunk] = await once(preview.stdout, 'data');
  const url = chunk.toString().match(/http:\/\/127\.0\.0\.1:\d+\/index\.html/)[0];
  browser = await launch({ executablePath: chromium, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.setViewport({ width: 915, height: 412 });
  await page.goto(url, { waitUntil: 'load' });
  async function click(selector) {
    await page.waitForFunction(sel => {
      const el = document.querySelector(sel);
      if (!el || el.disabled) return false;
      el.scrollIntoView({ block: 'nearest' });
      const rect = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
    }, { timeout: 10000 }, selector);
    await page.locator(selector).setTimeout(10000).click();
  }
  await click('.tb-skip');
  await click('#btn-start-action');
  for (let i = 0; i < 4; i++) {
    assert.equal(await page.$$eval('.candidate-card', cards => cards.length), 0);
    await click('[data-reveal-batch]');
    assert.equal(await page.$$eval('.candidate-card', cards => cards.length), 3);
    await click('[data-recruit-candidate]');
    await click('[data-recruit-confirm]');
  }
  await click('[data-difficulty="standard"]');
  await click('#screen-home.active [data-open-settings]');
  await click('[data-settings-theme]');
  assert.equal(await page.$eval('html', el => el.dataset.theme), 'light');
  await click('[data-close-settings]');
  await page.reload({ waitUntil: 'load' });
  assert.equal(await page.$eval('html', el => el.dataset.theme), 'light');
  if (!await page.$('#screen-home.active')) await click('#btn-start-action');
  await click('[data-lobby-roster]');
  await click('[data-char-detail]');
  assert.match(await page.$eval('#modal-root.open .cd-growth', el => el.textContent), /0 \/ 30 XP/);
  assert.equal(await page.$eval('#modal-root.open .cd-growth progress', el => el.value), 0);
  await page.screenshot({ path: resolve(output, 'recruit-xp.png') });
  await click('.modal-actions [data-close]');
  await click('[data-overlay-back="roster"]');
  await page.waitForSelector('#screen-home.active');
  await click('#screen-home.active #btn-adjust-prep');
  await page.waitForSelector('#screen-plan.active');
  async function currentPrepStep() {
    return page.$eval('#prep-progress [aria-current="step"] span', el => el.textContent);
  }
  for (const step of ['队伍', '配装', '战术计划']) {
    assert.equal(await currentPrepStep(), step);
    await click('#screen-plan.active #btn-plan-go');
  }
  assert.equal(await currentPrepStep(), '确认出击');
  await click('#btn-prep-prev');
  assert.equal(await currentPrepStep(), '战术计划');
  await click('#screen-plan.active #btn-plan-go');
  await click('#screen-plan.active [data-prep-launch]');
  await page.waitForFunction(() => window.CQB_RT);
  // Exercise the live engine and normal AAR without waiting at playback speed.
  await page.evaluate(() => {
    window.CQB_RT.session.setRetreat(true);
    window.CQB_RT.finishAll();
  });
  await click('#btn-to-report');
  await page.waitForFunction(() => document.querySelector('#debrief-body').innerText.includes('本局无经验'));
  assert.match(await page.$eval('#debrief-body', el => el.innerText), /本局无经验/);
  await page.evaluate(() => {
    const note = [...document.querySelectorAll('#debrief-body .flag-list li')].find(el => el.innerText.includes('本局无经验'));
    note.scrollIntoView({ block: 'center' });
  });
  await page.screenshot({ path: resolve(output, 'retreat-aar.png') });
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem(window.CQBRun.META_KEY)).characters);
  assert(saved.length > 0);
  assert(saved.every(c => c.level === 1 && c.xp === 0));
  await page.evaluate(() => {
    const { META_KEY } = window.CQBRun;
    const meta = JSON.parse(localStorage.getItem(META_KEY));
    const c = meta.characters[0];
    window.CQBChars.grantXp(c, 450);
    localStorage.setItem(META_KEY, JSON.stringify(meta));
  });
  await page.reload({ waitUntil: 'load' });
  await click('#btn-roster');
  await click('[data-char-detail]');
  assert.match(await page.$eval('#modal-root.open .cd-id', el => el.textContent), /Lv\.7/);
  assert.match(await page.$eval('#modal-root.open .cd-growth', el => el.textContent), /0 \/ 138 XP/);
  assert.equal(errors.length, 0, errors.join('\n'));
  console.log('PASS landscape roster, live retreat AAR, unchanged retreat XP, Lv.7 XP after reload, no page errors');
} catch (error) {
  if (browser) {
    const [page] = await browser.pages().then(pages => pages.slice(-1));
    if (page) console.log(await page.evaluate(() => ({
      screen: document.querySelector('.screen.active')?.id,
      modal: document.querySelector('#modal-root[aria-hidden="false"]')?.innerText.slice(0, 400),
      plan: document.querySelector('#prep-feedback')?.textContent
    })));
  }
  throw error;
} finally {
  await browser?.close();
  preview.kill();
}

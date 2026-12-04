'use strict';
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { launch } = require('puppeteer-core');
const [chromium] = process.argv.slice(2);
if (!chromium) throw new Error('Usage: node test/white-knight-profile-ui.cjs /path/to/chromium');
global.CQB_DATA = require('../app/src/js/missions.js');
const RUN = require('../app/src/js/run.js');
const CHARS = require('../app/src/js/characters.js');
const meta = RUN.defaultMeta();
meta.initialRecruitDone = true;
meta.characters.push(CHARS.generateCharacter(meta, { cls: 'scout', codename: '锚点' }));
meta.squadIds = [meta.characters[0].id];
const random = Math.random;
Math.random = () => 0;
const batch = CHARS.makeBatch(meta, 'scout', 'normal');
Math.random = random;
meta.recruitOffers = [batch];
const id = batch.candidates[0].id;
(async () => {
  const preview = spawn(process.execPath, ['test/step7-ui-serve.mjs', '0'], { stdio: ['ignore', 'pipe', 'inherit'] });
  let browser;
  try {
    const [chunk] = await once(preview.stdout, 'data');
    const url = chunk.toString().match(/http:\/\/127\.0\.0\.1:\d+\/index\.html/)[0];
    browser = await launch({ executablePath: chromium, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
    await page.setViewport({ width: 915, height: 412 });
    await page.evaluateOnNewDocument((key, initialMeta) => {
      if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(initialMeta));
    }, RUN.META_KEY, meta);
    await page.goto(url, { waitUntil: 'load' });
    const click = async selector => {
      try {
        const point = await page.waitForFunction(sel => {
          const el = document.querySelector(sel);
          if (!el || el.disabled || el.closest('.screen:not(.active)')) return false;
          el.scrollIntoView({ block: 'nearest' });
          const rect = el.getBoundingClientRect();
          const x = Math.floor(rect.x + rect.width / 2);
          const y = Math.floor(rect.y + rect.height / 2);
          return el.contains(document.elementFromPoint(x, y)) && { x, y };
        }, { timeout: 3500 }, selector);
        const { x, y } = await point.jsonValue();
        await page.mouse.click(x, y);
      } catch (error) {
        const ui = await page.evaluate(sel => {
          const el = document.querySelector(sel);
          const r = el?.getBoundingClientRect();
          const hit = r && document.elementFromPoint(Math.floor(r.x + r.width / 2), Math.floor(r.y + r.height / 2));
          return { screen: document.querySelector('.screen.active')?.id, modal: document.querySelector('#modal-root')?.textContent.slice(0, 250), hit: hit?.outerHTML.slice(0, 200), el: el?.outerHTML.slice(0, 200) };
        }, selector);
        throw new Error(`Click ${selector}: ${JSON.stringify(ui)}. Page errors: ${errors}`, { cause: error });
      }
    };
    const text = sel => page.$eval(sel, el => el.textContent);
    const activeModal = '#modal-root[aria-hidden="false"]';
    if (await page.$('.tb-skip')) await click('.tb-skip');
    await click('#btn-archive');
    await click('[data-arc-tab="elite"]');
    await click('[data-elite="whiteKnight"]');
    let profile = await text(activeModal);
    assert.match(profile, /白骑士.*破门手.*White Knight.*未招募/);
    assert.match(profile, /基础生命200/);
    assert.match(profile, /舍己 · 被动.*不限楼层.*复苏后恢复/);
    await page.reload({ waitUntil: 'load' });
    await click('#btn-roster');
    await click('[data-open-recruit]');
    const candidate = '.candidate-card.elite';
    assert.match(await text(candidate), /白骑士White Knight破门手 · Lv\.1 · 生命 200/);
    assert.match(await text(candidate + ' .char-skill'), /舍己.*被动 · 无需充能/);
    await click(`[data-recruit-candidate="${id}"]`);
    await page.waitForFunction((key, id) => JSON.parse(localStorage.getItem(key)).characters.some(c => c.id === id), {}, RUN.META_KEY, id);
    await page.reload({ waitUntil: 'load' });
    const card = `[data-char-detail="${id}"]`;
    await click('#btn-roster');
    await click(card + ' .char-id');
    profile = await text(activeModal);
    assert.match(profile, /生命 200.*舍己/);
    assert.match(profile, /类型被动/);
    assert.doesNotMatch(await text(activeModal + ' .cds-facts'), /充能|持续/);
    assert.equal(await page.$(card + ' [data-rename-char]'), null);
    const recruited = await page.evaluate(key => JSON.parse(localStorage.getItem(key)), RUN.META_KEY);
    assert.deepEqual(recruited.recruitedElites, ['whiteKnight']);
    const knight = recruited.characters.find(c => c.id === id);
    assert.equal(knight.hpMax, 200);
    assert.equal(knight.skill.timing, 'passive');
    assert.equal(knight.skill.cost, 0);
    assert.equal(recruited.recruitOffers.length, 0);
    knight.injury = 3;
    await page.evaluate((key, saved) => localStorage.setItem(key, JSON.stringify(saved)), RUN.META_KEY, recruited);
    await page.reload({ waitUntil: 'load' });
    await click('#btn-roster');
    assert.match(await text(card + ' .char-id'), /197\/197（旧伤扣减 3/);
    await click(card + ' .char-id');
    assert.match(await text(activeModal + ' .cd-id'), /生命 197/);
    await page.reload({ waitUntil: 'load' });
    await click('#btn-archive');
    await click('[data-arc-tab="elite"]');
    await click('[data-elite="whiteKnight"]');
    assert.match(await text(activeModal), /White Knight · 已归队/);
    assert.deepEqual(errors, []);
    console.log('PASS: Chrome archive, recruit UI, 200→197 injury HP, passive profile, and saved recruitment after reload.');
  } finally {
    await browser?.close();
    preview.kill();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });

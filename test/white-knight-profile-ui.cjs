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
meta.intel = 1;
const sniperBatch = CHARS.makeSniperBatch(meta, 'normal');
meta.recruitOffers = [batch, sniperBatch];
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
      localStorage.setItem('breachMoment.settings.v1', JSON.stringify({ tourDone: true }));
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
    await page.waitForFunction(() => document.querySelector('.elite-profile-heading img')?.naturalWidth === 512);
    assert.match(profile, /舍己 · 被动.*不限楼层.*复苏后恢复/);
    await page.reload({ waitUntil: 'load' });
    await click('#btn-roster');
    await click('[data-open-recruit]');
    const eliteBatch = '.recruit-batch.elite';
    const sniper = '.recruit-batch.sniper';
    const candidate = '.candidate-card.elite';
    const loadSave = () => page.evaluate(key => JSON.parse(localStorage.getItem(key)), RUN.META_KEY);
    const assertSealed = async section => {
      assert.equal(await page.$$eval(`${section} .recruit-card-back`, cards => cards.length), 3);
      assert.equal(await page.$(`${section} .candidate-card`), null);
    };
    await assertSealed(eliteBatch);
    assert.match(await text('.elite-note'), /10%/);
    assert.equal(await page.$(`${eliteBatch} [data-reroll-batch]`), null);
    const oldSave = await loadSave();
    await click(`${eliteBatch} [data-reveal-batch]`);
    assert.match(await text(candidate), /白骑士White Knight破门手 · Lv\.1 · 生命 200/);
    assert.match(await text(candidate + ' .char-skill'), /舍己.*被动 · 无需充能/);
    await page.waitForFunction(() => document.querySelector('.candidate-card.elite img')?.naturalWidth === 512);
    assert.equal(await page.$eval(candidate, card => getComputedStyle(card).animationName), 'none');
    assert.equal(await page.$eval(`${eliteBatch} [data-recruit-revealing]`, el => el.hidden), true);
    assert.deepEqual(await loadSave(), oldSave);

    await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'no-preference' }]);
    await page.setViewport({ width: 568, height: 320 });
    await click('[data-close-recruit]');
    await click('[data-open-recruit]');
    await assertSealed(eliteBatch);
    // Pause CSS animations in the click event to inspect the active stagger without timing races.
    const revealStyle = await page.$eval(`${eliteBatch} [data-reveal-batch]`, button => {
      const section = button.closest('.recruit-batch');
      button.click();
      return [...section.querySelectorAll('.candidate-card')].map(card => {
        card.style.animationPlayState = 'paused';
        const css = getComputedStyle(card);
        return [css.animationName, css.animationDelay, card.querySelector('button').disabled];
      });
    });
    assert.deepEqual(revealStyle, [
      ['recruit-elite-in', '0s', true], ['recruit-card-in', '0.065s', true], ['recruit-card-in', '0.13s', true]
    ]);
    await click(`${eliteBatch} [data-skip-reveal]`);
    assert.equal(await page.$eval(candidate, card => getComputedStyle(card).animationName), 'none');
    assert.equal(await page.$eval(`${candidate} [data-recruit-candidate]`, el => el.disabled), false);
    assert.deepEqual(await loadSave(), oldSave);
    await click(`${eliteBatch} [data-skip-batch]`);
    assert.match(await text('[data-skip-review]'), /放弃当前精英/);
    await click('[data-skip-cancel]');
    await click(`[data-recruit-candidate="${id}"]`);
    assert.equal(await page.$eval(`[data-recruit-candidate="${id}"]`, el => el.getAttribute('aria-pressed')), 'true');
    const before = await loadSave();
    assert.equal(before.recruitOffers.length, 2);
    assert.equal(before.characters.some(c => c.id === id), false);
    await click(`${eliteBatch} [data-recruit-confirm]`);
    await page.waitForFunction((key, id) => JSON.parse(localStorage.getItem(key)).characters.some(c => c.id === id), {}, RUN.META_KEY, id);

    await assertSealed(sniper);
    await click(`${sniper} [data-reveal-batch]`);
    await page.waitForSelector(`${sniper} [data-recruit-candidate]:not(:disabled)`, { visible: true });
    assert.equal(await page.$$eval(`${sniper} .candidate-card.sniper`, cards => cards.length), 3);
    assert.match(await text(`${sniper} .sniper-note`), /独立支援槽 · 不占出击位/);
    await click(`${sniper} [data-reroll-batch]`);
    await assertSealed(sniper);
    const refreshed = await loadSave();
    assert.equal(refreshed.intel, 0);
    assert.equal(refreshed.recruitOffers[0].id, sniperBatch.id);
    assert.equal(refreshed.recruitOffers[0].sniper, true);
    assert.notDeepEqual(refreshed.recruitOffers[0].candidates.map(c => c.id), sniperBatch.candidates.map(c => c.id));
    await click(`${sniper} [data-skip-batch]`);
    await click(`${sniper} [data-skip-confirm]`);
    assert.equal((await loadSave()).recruitOffers.length, 0);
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

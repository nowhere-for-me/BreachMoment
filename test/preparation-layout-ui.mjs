import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { launch } from 'puppeteer-core';

const [chromium] = process.argv.slice(2);
if (!chromium) throw new Error('Usage: node test/preparation-layout-ui.mjs /path/to/chromium');
const require = createRequire(import.meta.url);
const DATA = global.CQB_DATA = require('../app/src/js/missions.js');
const RUN = require('../app/src/js/run.js');
const CHARS = require('../app/src/js/characters.js');
const meta = RUN.defaultMeta();
meta.initialRecruitDone = true;
meta.runs = 10;
const roles = ['scout', 'breacher', 'assaulter', 'gunner'];
meta.characters = Array.from({ length: 14 }, (_, i) => CHARS.generateCharacter(meta, {
  id: 'operator-' + i, cls: i === 13 ? 'sniper' : roles[i % roles.length],
  codename: '领航员领航员领航员代号' + (i % 10),
}));
meta.sniperId = 'operator-13';
meta.squadIds = meta.characters.slice(0, 4).map(c => c.id);
const run = RUN.createRun(meta, 'det:echo-pilot-6', DATA.SQUAD, 'standard', { single: true });
run.inventory = RUN.SPECIALS.map(s => s.id);
run.mission.contentBrief = '继续检查异常活动并保全任务目标。'.repeat(12).slice(0, 180);
assert(run.mission.echoFloor != null);
const preview = spawn(process.execPath, ['test/step7-ui-serve.mjs', '0'], { stdio: ['ignore', 'pipe', 'inherit'] });
let browser;
try {
  const [chunk] = await once(preview.stdout, 'data');
  const url = chunk.toString().match(/http:\/\/127\.0\.0\.1:\d+\/index\.html/)[0];
  browser = await launch({ executablePath: chromium, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  for (const [width, height] of [[915, 412], [640, 360], [640, 320], [568, 320]]) {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
    await page.setViewport({ width, height, isMobile: true, hasTouch: true });
    await page.evaluateOnNewDocument((key, initialMeta, initialRun) => {
      localStorage.setItem(key, JSON.stringify(initialMeta));
      localStorage.setItem('breachMoment.run.v2', JSON.stringify(initialRun));
    }, RUN.META_KEY, meta, run);
    await page.goto(url, { waitUntil: 'load' });
    async function click(selector) {
      const point = await page.waitForFunction(sel => {
        const el = document.querySelector(sel);
        if (!el || el.disabled || el.closest('.screen:not(.active)')) return false;
        const rect = el.getBoundingClientRect();
        const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
        return el.contains(document.elementFromPoint(x, y)) ? { x, y } : false;
      }, { timeout: 3500 }, selector);
      const { x, y } = await point.jsonValue();
      await page.touchscreen.tap(x, y);
    }
    async function fits(root, label) {
      const overflow = await page.$eval(root, el => {
        const bounds = el.getBoundingClientRect();
        return [el, ...el.querySelectorAll('*')].filter(item => {
          const r = item.getBoundingClientRect();
          const collapsed = item.closest('details:not([open])');
          if (collapsed && item !== collapsed && !item.closest('summary')) return false;
          return r.width && r.height && (r.top < bounds.top - 1 || r.bottom > bounds.bottom + 1 ||
            r.left < bounds.left - 1 || r.right > bounds.right + 1 || item.scrollHeight - item.clientHeight > 1 ||
            item.scrollWidth - item.clientWidth > 1);
        }).map(item => [item.className || item.id || item.tagName, item.scrollHeight, item.clientHeight]);
      });
      if (overflow.length) console.error(await page.$$eval('.prep-member-grid, .prep-notes, .prep-list-head, .prep-postures, .prep-mission, .prep-gear-layout, .prep-wearers, .prep-stock', els => els.filter(el => el.getBoundingClientRect().height).map(el => [el.className, el.getBoundingClientRect().height])));
      assert.deepEqual(overflow, [], `${width}×${height} ${label}: ${JSON.stringify(overflow)}`);
    }
    if (await page.$('.tb-skip')) await click('.tb-skip');
    await click('#btn-start-action');
    await page.locator('#screen-home.active #btn-adjust-prep').setTimeout(5000).click();
    await page.waitForSelector('#screen-plan.active .prep-member');
    await fits('#screen-plan', 'roster');
    assert.deepEqual(await page.$$eval('.prep-slot', slots => slots.map(slot => slot.textContent)), ['1', '2', '3', '4']);
    assert.equal(await page.$eval('#btn-plan-go', button => button.textContent), '下一步');
    assert.equal(await page.$eval('.prep-member-grid', grid => grid.textContent.includes('点击加入')), false);
    assert(await page.$eval('.prep-member img', img => img.getBoundingClientRect().height <= 38));
    assert.equal(await page.$eval('[data-content-brief]', el => el.textContent), run.mission.contentBrief);
    await click('[data-prep-page="1"]');
    await fits('#screen-plan', 'second roster page');
    await click('[data-prep-page="1"]');
    assert.equal((await page.$$('[data-prep-member]')).length, 2);
    await click('[data-prep-page="-1"]');
    await click('[data-prep-page="-1"]');
    await click('[data-prep-member="operator-0"]');
    await click('[data-prep-member="operator-0"]');
    await click('#btn-plan-go');
    const seen = new Set();
    for (;;) {
      await fits('#screen-plan', 'gear');
      for (const id of await page.$$eval('.prep-items [data-prep-item]', els => els.map(el => el.dataset.prepItem))) seen.add(id);
      if (!await page.$('[data-prep-page="1"]:enabled')) break;
      await click('[data-prep-page="1"]');
    }
    assert.equal(seen.size, RUN.SPECIALS.length);
    const item = await page.$eval('.prep-items [data-prep-item]', el => el.dataset.prepItem);
    await click(`[data-prep-item="${item}"]`);
    assert.equal(await page.$eval(`[data-prep-item="${item}"]`, el => el.getAttribute('aria-pressed')), 'true');
    await click('[data-prep-wearer="operator-2"]');
    await click(`[data-prep-item="${item}"]`);
    await fits('#screen-plan', 'assigned gear');
    await click('#btn-plan-go');
    await click('[data-prep-posture="rescue"]');
    await fits('#screen-plan', 'postures');
    await click('#btn-plan-go');
    await page.waitForSelector('#screen-plan.active .prep-confirm-body', { visible: true });
    await fits('#screen-plan', 'confirmation');
    await click('#btn-prep-prev');
    await click('[data-prep-step="1"]');
    assert.equal(await page.$eval(`[data-prep-item="${item}"]`, el => el.getAttribute('aria-pressed')), 'true');
    await click('[data-prep-clear]');
    assert.equal(await page.$eval('[data-prep-item=""]', el => el.getAttribute('aria-pressed')), 'true');
    assert.deepEqual(errors, []);
    await page.close();
    console.log(`PASS ${width}×${height} preparation pages, pagination, assignment and confirmation`);
  }
} finally {
  await browser?.close();
  preview.kill();
}

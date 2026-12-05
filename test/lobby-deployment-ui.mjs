import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { launch } from 'puppeteer-core';

const [chromium] = process.argv.slice(2);
if (!chromium) throw new Error('Usage: node test/lobby-deployment-ui.mjs /path/to/chromium');
const require = createRequire(import.meta.url);
const DATA = global.CQB_DATA = require('../app/src/js/missions.js');
const RUN = require('../app/src/js/run.js');
const CHARS = require('../app/src/js/characters.js');
const preview = spawn(process.execPath, ['test/step7-ui-serve.mjs', '0'], { stdio: ['ignore', 'pipe', 'inherit'] });
let browser;
try {
  const [chunk] = await once(preview.stdout, 'data');
  const url = chunk.toString().match(/http:\/\/127\.0\.0\.1:\d+\/index\.html/)[0];
  browser = await launch({ executablePath: chromium, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });

  async function scenario(count, severe, exercise) {
    const meta = RUN.defaultMeta();
    meta.initialRecruitDone = true;
    meta.runs = 10;
    meta.characters = Array.from({ length: count }, (_, i) => CHARS.generateCharacter(meta, {
      id: `test-${i}`, cls: ['scout', 'breacher', 'assaulter', 'gunner', 'scout'][i],
      name: `测试 ${i}`, codename: `队员${i}`
    }));
    meta.squadIds = meta.characters.slice(0, 4).map(c => c.id);
    meta.characters[0].injury = severe ? 3 : 2;
    const roster = DATA.SQUAD.slice(0, Math.min(count, 4)).map((op, i) => ({ ...op, id: `test-${i}`, injury: meta.characters[i].injury }));
    const run = RUN.createRun(meta, 'det:lobby-deployment-401', roster, 'standard', { single: true });
    // Retain the deterministic layout while using a real numeric save ID.
    run.id = meta.runs;
    run.node.id = 'OP' + run.id + '-1';
    run.squad['test-0'].special = 'phaseClamp';
    const context = await browser.createBrowserContext();
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.setViewport({ width: 640, height: 360, isMobile: true, hasTouch: true });
    await page.evaluateOnNewDocument((key, initialMeta, initialRun) => {
      if (!localStorage.getItem(key)) {
        localStorage.setItem(key, JSON.stringify(initialMeta));
        localStorage.setItem('breachMoment.run.v2', JSON.stringify(initialRun));
      }
      document.addEventListener('DOMContentLoaded', () => {
        const engine = window.CQBEngine;
        const simulate = engine.simulate;
        window.launches = [];
        engine.simulate = function (m, plan, loadout, seed, roster, opts) {
          if (opts?.hold) window.launches.push({
            ids: roster.map(o => o.id), loadout, specials: opts.specials, posture: plan.posture,
            difficulty: opts.difficulty.id, missionDifficulty: m.runDifficulty
          });
          return simulate(m, plan, loadout, initialRun.seed, roster, opts);
        };
      }, { once: true });
    }, RUN.META_KEY, meta, run);
    await page.goto(url, { waitUntil: 'load' });
    const click = selector => page.locator(selector).setTimeout(12000).click();
    const ids = selector => page.$$eval(selector, elems => elems.map(e => e.getAttributeNames().includes('data-lobby-member') ? e.dataset.lobbyMember : e.dataset.confirmMember));
    const lobbyIds = () => ids('#screen-home.active [data-lobby-member]');
    const confirmIds = () => ids('#screen-plan.active [data-confirm-member]');
    const activeStep = () => page.$eval('#screen-plan.active [aria-current="step"] span', el => el.textContent);
    const next = () => click('#screen-plan.active #btn-plan-go');
    const savedRun = () => page.evaluate(() => JSON.parse(localStorage.getItem('breachMoment.run.v2')));
    const confirm = async (button = '#btn-deploy') => {
      const expected = await lobbyIds();
      await click('#screen-home.active ' + button);
      assert.deepEqual(await page.$$eval('#prep-progress span', steps => steps.map(el => el.textContent)),
        ['队伍', '配装', '战术计划', '确认出击']);
      assert.equal(await page.$eval('[data-prep-step="3"]', e => e.disabled), true);
      for (const step of ['队伍', '配装', '战术计划']) {
        assert.equal(await activeStep(), step);
        await next();
      }
      assert.equal(await activeStep(), '确认出击');
      assert.deepEqual(await confirmIds(), expected);
      assert.match(await page.$eval('.prep-confirm-body', el => el.innerText), /出击名单.*任务目标.*作战方针.*自动配发\s*\n[^\n]+/s);
      assert.equal(await page.$('#modal-root.open'), null);
    };
    const launchMission = async () => {
      const expected = await confirmIds();
      await click('#screen-plan.active [data-prep-launch]');
      await page.waitForSelector('#screen-tac.active');
      const launches = await page.evaluate(() => window.launches);
      assert.equal(launches.length, 1);
      assert.deepEqual(launches[0].ids, expected);
      assert(launches[0].loadout.breachTool);
      return launches[0];
    };
    try {
      await click('#btn-start-action');
      await exercise({ page, click, lobbyIds, confirm, launchMission, activeStep, next, savedRun });
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  }

  await scenario(4, false, async ({ page, click, confirm, launchMission }) => {
    assert.match(await page.$eval('#lobby-squad-name', e => e.innerText), /推荐出击/);
    assert.match(await page.$eval('[data-lobby-member="test-0"]', e => e.innerText), /旧伤 2\/6/);
    await confirm();
    assert.equal(await page.$('[data-prep-risk]'), null);
    assert.match(await page.$eval('[data-confirm-member="test-0"]', e => e.innerText), /稳相夹/);
    const launch = await launchMission();
    assert(Object.values(launch.specials).some(item => item.opId === 'test-0' && item.itemId === 'phaseClamp'));
    assert.equal(launch.difficulty, 'standard');
    await page.waitForFunction(() => window.CQB_RT);
    await page.evaluate(() => {
      window.CQB_RT.session.setRetreat(true);
      window.CQB_RT.finishAll();
    });
    await click('#btn-to-report');
    await click('#screen-debrief.active #btn-return');
    await page.waitForSelector('#screen-home.active');
    await confirm();
    await click('[data-review-difficulty="high"]');
    assert.equal(await page.$eval('[data-review-difficulty="high"]', e => e.getAttribute('aria-pressed')), 'true');
    const next = await page.evaluate(() => JSON.parse(localStorage.getItem('breachMoment.run.v2')));
    assert.equal(next.id, 11);
    assert.equal(next.difficulty, 'high');
    assert.equal(next.mission.runDifficulty, 'high');
    console.log('PASS default four-step flow, equipped item and difficulty selection on the next actual mission');
  });

  await scenario(5, true, async ({ page, click, lobbyIds, confirm, launchMission, activeStep, next, savedRun }) => {
    assert.deepEqual(await lobbyIds(), ['test-1', 'test-2', 'test-3', 'test-4']);
    await click('#screen-home.active #btn-adjust-prep');
    await click('[data-prep-member="test-1"]');
    await click('[data-prep-member="test-0"]');
    await click('#btn-plan-go');
    await click('[data-prep-wearer="test-2"]');
    await click('[data-prep-item="phaseClamp"]');
    await next();
    await click('[data-prep-posture="rescue"]');
    await click('#btn-plan-cancel');
    await page.waitForSelector('#screen-home.active');
    assert.match(await page.$eval('#lobby-squad-name', e => e.textContent), /本场编成/);
    assert.deepEqual(await lobbyIds(), ['test-2', 'test-3', 'test-4', 'test-0']);
    await page.setViewport({ width: 568, height: 320, isMobile: true, hasTouch: true });
    await confirm();
    assert.match(await page.$eval('.prep-confirm-risk', e => e.innerText), /重伤队员出击/);
    assert.match(await page.$eval('.prep-confirm-intel', e => e.innerText), /救援保全/);
    const before = await savedRun();
    assert.equal(before.squad['test-0'].special, 'phaseClamp', 'draft must not commit actual equipment');
    const storedMeta = await page.evaluate(key => JSON.parse(localStorage.getItem(key)), RUN.META_KEY);
    assert.deepEqual(storedMeta.squadIds, ['test-0', 'test-1', 'test-2', 'test-3']);
    const confirmDifficulty = () => page.$eval('[data-review-difficulty][aria-pressed="true"]', e => e.dataset.reviewDifficulty);
    assert.equal(await confirmDifficulty(), 'standard');
    assert.deepEqual(await page.$$eval('[data-review-difficulty]', buttons => buttons.map(b => b.textContent)), ['标准', '高压', '收容失效']);
    assert.equal(await page.$eval('[data-prep-launch]', e => e.disabled), true);
    await click('[data-prep-risk]');
    await click('[data-review-difficulty="containment"]');
    assert.equal(await confirmDifficulty(), 'containment');
    const changed = await savedRun();
    assert.equal(changed.id, before.id);
    assert.equal(changed.seed, before.seed);
    assert.equal(changed.node.id, before.node.id);
    for (const key of ['key', 'selectedIds', 'specials', 'posture', 'edited']) {
      assert.deepEqual(changed.preparation[key], before.preparation[key], key);
    }
    assert.equal(changed.mission.runDifficulty, 'containment');
    assert(changed.mission.enemies.length > before.mission.enemies.length);
    assert.equal(await page.$eval('[data-prep-launch]', e => e.disabled), true);
    await click('[data-prep-risk]');
    await page.evaluate(() => window.CQBBack());
    assert.equal(await activeStep(), '战术计划');
    assert.equal(await page.$eval('[data-prep-posture="rescue"]', e => e.getAttribute('aria-pressed')), 'true');
    await next();
    assert.equal(await page.$eval('[data-prep-launch]', e => e.disabled), true);
    await click('[data-prep-step="1"]');
    assert.equal(await activeStep(), '配装');
    assert.equal(await page.$eval('[data-prep-item="phaseClamp"]', e => e.getAttribute('aria-pressed')), 'true');
    await click('#btn-plan-cancel');
    await page.reload({ waitUntil: 'load' });
    await click('#btn-start-action');
    await confirm('#btn-adjust-prep');
    assert.equal(await confirmDifficulty(), 'containment');
    assert.equal(await page.$eval('[data-prep-launch]', e => e.disabled), true);
    await click('[data-prep-risk]');
    const launch = await launchMission();
    assert.equal(launch.difficulty, 'containment');
    assert.equal(launch.missionDifficulty, 'containment');
    assert.equal(launch.posture, 'rescue');
    assert(Object.values(launch.specials).some(item => item.opId === 'test-2' && item.itemId === 'phaseClamp'));
    console.log('PASS recommendations, editing, persisted draft and independent severe-injury confirmation');
  });

  await scenario(3, false, async ({ page, click, confirm, launchMission }) => {
    await confirm();
    assert.match(await page.$eval('.prep-confirm-risk', e => e.innerText), /缺员 1 人/);
    assert.equal(await page.$eval('[data-prep-launch]', e => e.disabled), true);
    await click('[data-prep-risk]');
    await launchMission();
    console.log('PASS independent short-squad confirmation');
  });
} finally {
  await browser?.close();
  preview.kill();
}

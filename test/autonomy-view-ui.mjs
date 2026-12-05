import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';
import { launch } from 'puppeteer-core';

const [chromium, output = '../logs/autonomous-400/browser'] = process.argv.slice(2);
if (!chromium) throw new Error('Usage: node test/autonomy-view-ui.mjs /path/to/chromium [output-directory]');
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
let run;
for (let i = 0; i < 80 && !run; i++) {
  const candidate = RUN.createRun(meta, `det:observer-400-${i}`, DATA.SQUAD, 'standard', { single: true });
  if (RUN.prepareAutonomousMission(candidate.mission).rescueObjective) run = candidate;
}
assert(run, 'generated rescue fixture');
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
  await page.evaluateOnNewDocument((key, initialMeta, initialRun) => {
    if (localStorage.getItem(key)) return;
    localStorage.setItem(key, JSON.stringify(initialMeta));
    localStorage.setItem('breachMoment.run.v2', JSON.stringify(initialRun));
    document.addEventListener('DOMContentLoaded', () => {
      const simulate = window.CQBEngine.simulate;
      window.CQBEngine.simulate = (mission, plan, loadout, seed, roster, opts) => {
        const session = simulate(mission, plan, loadout, opts?.hold ? initialRun.seed : seed, roster, opts);
        if (opts?.hold && session.valid) {
          const step = session.step;
          const drain = session.drain;
          window.observedEvents = [];
          session.step = dt => step(window.observerFast ? Math.min(dt * 8, 0.12) : dt);
          session.drain = () => {
            const events = drain();
            window.observedEvents.push(...events);
            return events;
          };
        }
        return session;
      };
    }, { once: true });
  }, RUN.META_KEY, meta, run);
  await page.goto(url, { waitUntil: 'load' });
  const click = selector => page.locator(selector).setTimeout(15000).click();
  await click('#btn-start-action');
  await click('#screen-home.active .lop-recon summary');
  await page.waitForSelector('#screen-home.active .svg-brief-area', { visible: true });
  assert.equal(await page.$('#screen-home.active .svg-hostage'), null, 'briefing must not reveal exact position');
  await click('#screen-home.active #btn-adjust-prep');
  assert.equal(await page.$$eval('.prep-member.selected', els => els.length), 4);
  for (let i = 0; i < 2; i++) await click('#btn-plan-go');
  assert.equal(await page.$$eval('.prep-directions li', els => els.length), 2);
  assert.equal(await page.$$eval('.prep-directions .chosen', els => els.length), 1);
  await page.screenshot({ path: resolve(output, 'briefing.png') });
  await click('#btn-plan-go');
  await click('[data-prep-launch]');
  await page.waitForFunction(() => window.CQB_RT?.session);
  assert.equal(await page.$eval('#tac-live span', el => el.textContent), '观战');
  assert.equal(await page.evaluate(() => window.CQB_RT.session.snapshot().hostage), null, 'no hostage before detection');
  await click('#btn-speed');
  assert.equal(await page.$eval('#btn-speed', el => el.textContent), '2×');
  await click('#btn-pause');
  assert.equal(await page.$eval('#btn-pause', el => el.textContent), '继续');
  const pausedAt = await page.evaluate(() => window.CQB_RT.session.elapsed());
  await page.waitForFunction(from => performance.now() - from > 250, {}, await page.evaluate(() => performance.now()));
  assert.equal(await page.evaluate(() => window.CQB_RT.session.elapsed()), pausedAt);
  await page.evaluate(() => { window.observerFast = true; });
  await click('#btn-pause');
  await page.waitForSelector('#btn-to-report:not(.hidden)', { visible: true, timeout: 120000 });
  const events = await page.evaluate(() => window.observedEvents);
  assert(events.some(e => e.kind === 'hostageFound'));
  assert(events.some(e => e.kind === 'hostageExtracted'));
  await click('#btn-to-report');
  await page.waitForSelector('#screen-debrief.active .result-outcomes', { visible: true });
  const result = await page.$eval('.result-outcomes', el => el.innerText);
  assert.match(result, /任务结果\s*任务(?:完成|未完成)/);
  assert.match(result, /人员结果\s*(?:全员返回|\d+ 人阵亡|\d+ 人倒地)/);
  await page.screenshot({ path: resolve(output, 'debrief.png') });
  assert.deepEqual(errors, []);
  console.log('PASS generated rescue briefing, autonomous launch, observer controls and dual outcomes');
  console.log(result.replace(/\n/g, ' / '));
} finally {
  await browser?.close();
  preview.kill();
}

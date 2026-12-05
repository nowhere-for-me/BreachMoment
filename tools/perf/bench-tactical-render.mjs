/* Compare the same tactical battle across checkouts at a phone-sized viewport. */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { launch } from 'puppeteer-core';

const [executablePath, ...directories] = process.argv.slice(2);
assert(executablePath && directories.length, 'Usage: node tools/perf/bench-tactical-render.mjs chromium checkout [checkout ...]');
const require = createRequire(import.meta.url);
const DATA = global.CQB_DATA = require('../../app/src/js/missions.js');
const RUN = require('../../app/src/js/run.js');
const CHARS = require('../../app/src/js/characters.js');
const meta = RUN.defaultMeta();
meta.initialRecruitDone = true;
meta.runs = 10;
const random = Math.random;
let rosterSeed = 20261205;
try {
  Math.random = () => {
    rosterSeed = (Math.imul(1664525, rosterSeed) + 1013904223) >>> 0;
    return rosterSeed / 0x100000000;
  };
  meta.characters = ['scout', 'breacher', 'assaulter', 'gunner'].map((cls, index) => CHARS.generateCharacter(meta, {
    id: `perf-${index}`, cls, name: `队员${index}`, codename: `队员${index}`
  }));
} finally {
  Math.random = random;
}
meta.squadIds = meta.characters.map(c => c.id);
const roster = DATA.SQUAD.map((op, index) => ({ ...op, id: meta.squadIds[index] }));
const run = RUN.createRun(meta, 'det:tactical-render-benchmark', roster, 'standard', { single: true });
run.id = meta.runs;
run.node.id = `OP${run.id}-1`;
assert(run.mission.floors.length > 1, 'Use a multi-floor fixture');

const servers = [];
let browser;
try {
  for (const directory of directories) {
    const cwd = resolve(directory);
    const server = spawn(process.execPath, ['test/step7-ui-serve.mjs', '0'], { cwd, stdio: ['ignore', 'pipe', 'inherit'] });
    servers.push({ cwd, server });
    const [chunk] = await once(server.stdout, 'data');
    servers.at(-1).url = chunk.toString().match(/http:\/\/127\.0\.0\.1:\d+\/index\.html/)[0];
  }
  browser = await launch({ executablePath, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  for (let round = 0; round < Number(process.env.BENCH_ROUNDS || 3); round++) {
    for (const { cwd, url } of servers) {
      const context = await browser.createBrowserContext();
      try {
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.setViewport({ width: 740, height: 360, isMobile: true, deviceScaleFactor: 2 });
        await page.evaluateOnNewDocument((meta, run) => {
          localStorage.setItem('breachMoment.meta.v1', JSON.stringify(meta));
          localStorage.setItem('breachMoment.run.v2', JSON.stringify(run));
          localStorage.setItem('breachMoment.settings.v1', JSON.stringify({ tourDone: true, sound: false }));
          document.addEventListener('DOMContentLoaded', () => {
            const engine = window.CQBEngine;
            const simulate = engine.simulate;
            engine.simulate = (mission, plan, loadout, seed, roster, opts) => simulate(mission, plan, loadout, run.seed, roster, opts);
          }, { once: true });
        }, meta, run);
        await page.goto(url, { waitUntil: 'load' });
        const click = selector => page.locator(selector).setTimeout(10000).click();
        await click('#btn-start-action');
        await click('#screen-home.active #btn-deploy');
        if (await page.$('#screen-plan.active')) {
          for (let step = 0; step < 3; step++) await click('#screen-plan.active #btn-plan-go');
        }
        await click('[data-prep-launch]');
        const cdp = await page.createCDPSession();
        const rate = Number(process.env.BENCH_CPU || 6);
        await cdp.send('Emulation.setCPUThrottlingRate', { rate });
        const stats = await page.evaluate(async () => {
          const { session } = window.CQB_RT;
          const map = document.querySelector('#tac-view');
          let childChanges = 0;
          let attributeWrites = 0;
          const observer = new MutationObserver(records => {
            for (const record of records) {
              if (record.type === 'attributes') attributeWrites++;
              else childChanges += record.addedNodes.length + record.removedNodes.length;
            }
          });
          observer.observe(map, { subtree: true, childList: true, attributes: true });
          const elapsed = session.elapsed();
          const frames = await new Promise(resolve => {
            const times = [];
            let start, last;
            const sample = ts => {
              if (start === undefined) start = ts;
              if (last !== undefined) times.push(ts - last);
              last = ts;
              if (ts - start < 8000) requestAnimationFrame(sample);
              else resolve(times);
            };
            requestAnimationFrame(sample);
          });
          observer.disconnect();
          frames.sort((a, b) => a - b);
          const at = p => Number(frames[Math.ceil(frames.length * p) - 1].toFixed(1));
          return { p50: at(.5), p95: at(.95), p99: at(.99), max: at(1), delayedFrames: frames.filter(t => t > 25).length,
            frames: frames.length, childChanges, attributeWrites, gameSeconds: +(session.elapsed() - elapsed).toFixed(2), done: session.done() };
        });
        assert(!stats.done && stats.gameSeconds > 5, 'Battle must advance throughout the sample');
        await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
        await click('#btn-pause');
        await page.waitForFunction(() => document.querySelector('#btn-pause').textContent === '继续');
        await click('#tac-dock-toggle[aria-expanded="true"]');
        const pausedClock = await page.evaluate(() => window.CQB_RT.session.elapsed());
        const nextFloor = '.tac-floor-btn:not(.on)';
        const label = await page.$eval(nextFloor, button => button.getAttribute('aria-label'));
        const floorButton = `.tac-floor-btn[aria-label="${label}"]`;
        await click(floorButton);
        assert.equal(await page.$eval(floorButton, button => button.getAttribute('aria-pressed')), 'true');
        assert.equal(await page.evaluate(() => window.CQB_RT.session.elapsed()), pausedClock);
        assert.deepEqual(errors, []);
        console.log(JSON.stringify({ cwd, round, rate, ...stats }));
      } finally {
        await context.close();
      }
    }
  }
} finally {
  await browser?.close();
  for (const { server } of servers) server.kill();
}

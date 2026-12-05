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
        await page.setViewport({ width: 740, height: 360, isMobile: true, deviceScaleFactor: Number(process.env.BENCH_DPR || 2) });
        if (process.env.BENCH_REDUCED_MOTION) {
          await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
        }
        await page.evaluateOnNewDocument((meta, run) => {
          localStorage.setItem('breachMoment.meta.v1', JSON.stringify(meta));
          localStorage.setItem('breachMoment.run.v2', JSON.stringify(run));
          localStorage.setItem('breachMoment.settings.v1', JSON.stringify({ tourDone: true, sound: false }));
          document.addEventListener('DOMContentLoaded', () => {
            const engine = window.CQBEngine;
            const simulate = engine.simulate;
            engine.simulate = (mission, plan, loadout, seed, roster, opts) => {
              const result = simulate(mission, plan, loadout, run.seed, roster, opts);
              const drain = result.drain;
              if (typeof drain === 'function') {
                window.benchFireEvents = 0;
                result.drain = () => {
                  const events = drain();
                  for (const event of events) {
                    if ((event.kind === 'engage' && !['jam', 'dry'].includes(event.result)) ||
                        event.kind === 'enemyShot' || event.kind === 'wound') window.benchFireEvents++;
                  }
                  return events;
                };
              }
              return result;
            };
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
        const phases = [
          { phase: 'entry', startAt: 0, duration: 3500 },
          { phase: 'engagement', startAt: 4, duration: 8000 }
        ];
        const cdp = await page.createCDPSession();
        const rate = Number(process.env.BENCH_CPU || 6);
        await cdp.send('Emulation.setCPUThrottlingRate', { rate });
        for (const { phase, startAt, duration } of phases) {
          if (startAt) {
            await page.waitForFunction(t => window.CQB_RT.session.elapsed() >= t,
              { timeout: 45000, polling: 100 }, startAt);
          }
          const stats = await page.evaluate(async duration => {
            const { session } = window.CQB_RT;
            const map = document.querySelector('#tac-view');
            const ops = [...map.querySelectorAll('.tac-unit.op')];
            const weapons = new Map(ops.map(op => [op, op.querySelector('.tac-weapon')]));
            const readPoint = value => (value.match(/-?\d+(?:\.\d+)?/g) || []).slice(0, 2).map(Number);
            let childChanges = 0;
            let attributeWrites = 0;
            let movingFrames = 0;
            let stalledBetweenMoves = 0;
            let priorPose = [];
            let matchedCones = 0, mismatchedCones = 0, mismatchedMasks = 0;
            const masks = new Map();
            let maxConeGap = 0, maxConeAngle = 0;
            const jumps = [];
            const moved = ops.map(() => [false, false]);
            const observer = new MutationObserver(records => {
              for (const record of records) {
                if (record.type === 'attributes') attributeWrites++;
                else childChanges += record.addedNodes.length + record.removedNodes.length;
              }
            });
            observer.observe(map, { subtree: true, childList: true, attributes: true });
            const elapsed = session.elapsed();
            const fireAtStart = window.benchFireEvents;
            const frames = await new Promise(resolve => {
              const times = [];
              let start, last;
              const sample = ts => {
                if (start === undefined) start = ts;
                const delta = ts - last;
                if (last !== undefined) times.push(delta);
                last = ts;
                const pose = ops.map(op => op.style.opacity === '0' ? '' : op.style.transform);
                for (let i = 0; i < pose.length; i++) {
                  const changed = !!pose[i] && !!priorPose[i] && pose[i] !== priorPose[i];
                  if (changed) movingFrames++;
                  if (changed && !moved[i][0] && moved[i][1]) stalledBetweenMoves++;
                  moved[i][1] = moved[i][0];
                  moved[i][0] = changed;
                }
                for (let i = 0; i < pose.length; i++) {
                  if (!pose[i] || !priorPose[i] || pose[i] === priorPose[i]) continue;
                  const [x, y] = readPoint(pose[i]);
                  const [px, py] = readPoint(priorPose[i]);
                  jumps.push(Math.hypot(x - px, y - py));
                }
                const unmatched = new Set(ops.filter(op => op.style.opacity !== '0'));
                masks.clear();
                for (const mask of map.querySelectorAll('.tac-fog-vision polygon[data-id]')) {
                  masks.set(mask.getAttribute('data-id'), mask.getAttribute('points'));
                }
                for (const cone of map.querySelectorAll('.tac-vision-cone')) {
                  const pts = cone.getAttribute('points').split(' ');
                  const [x, y] = pts[0].split(',').map(Number);
                  const direction = pts[10]?.split(',').map(Number);
                  const id = cone.getAttribute('data-id');
                  if (id && masks.get(id) !== cone.getAttribute('points')) mismatchedMasks++;
                  let best, gap = Infinity;
                  for (const op of unmatched) {
                    if (id && id !== op.getAttribute('data-id')) continue;
                    const [ox, oy] = readPoint(op.style.transform);
                    const d = Math.hypot(x - ox, y - oy);
                    if (d < gap) { best = op; gap = d; }
                  }
                  if (!best) continue;
                  unmatched.delete(best);
                  matchedCones++;
                  maxConeGap = Math.max(maxConeGap, gap);
                  if (gap > 0.025) mismatchedCones++;
                  if (direction && Math.hypot(direction[0] - x, direction[1] - y) > 0.2) {
                    const angle = Number(weapons.get(best).getAttribute('transform').slice(7, -1));
                    const centerAngle = Math.atan2(direction[1] - y, direction[0] - x) * 180 / Math.PI;
                    maxConeAngle = Math.max(maxConeAngle, Math.abs(((angle - centerAngle + 540) % 360) - 180));
                  }
                }
                priorPose = pose;
                if (ts - start < duration) requestAnimationFrame(sample);
                else resolve(times);
              };
              requestAnimationFrame(sample);
            });
            observer.disconnect();
            frames.sort((a, b) => a - b);
            const at = p => Number(frames[Math.ceil(frames.length * p) - 1].toFixed(1));
            jumps.sort((a, b) => a - b);
            const jump95 = Number((jumps[Math.ceil(jumps.length * .95) - 1] || 0).toFixed(3));
            return { jump95, matchedCones, mismatchedCones, mismatchedMasks,
              maxConeGap: +maxConeGap.toFixed(3), maxConeAngle: +maxConeAngle.toFixed(1), p50: at(.5), p95: at(.95), p99: at(.99), max: at(1), delayedFrames: frames.filter(t => t > 25).length,
              frames: frames.length, movingFrames, stalledBetweenMoves, childChanges, attributeWrites,
              fireEvents: window.benchFireEvents - fireAtStart, gameSeconds: +(session.elapsed() - elapsed).toFixed(2), done: session.done() };
          }, duration);
          assert(!stats.done && stats.gameSeconds >= duration / 1000 - 0.25, 'Battle must advance throughout the sample');
          if (phase === 'entry') assert(stats.movingFrames > 0, 'Entry sample must show movement');
          else assert(stats.fireEvents > 0, 'Engagement sample must include active combat');
          if (process.env.BENCH_VERIFY_RENDER && cwd === resolve(directories.at(-1))) {
            assert(stats.matchedCones > 100, 'Sample must include visible operator poses');
            assert.equal(stats.mismatchedCones, 0, 'Cone origin follows operator position');
            assert.equal(stats.mismatchedMasks, 0, 'Fog cutout shares the cone geometry');
            assert(stats.maxConeAngle <= 2, 'Cone center follows the displayed weapon heading');
          }
          console.log(JSON.stringify({ cwd, round, rate, phase, ...stats }));
        }
        await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
        if (process.env.BENCH_STALL && cwd === resolve(directories.at(-1))) {
          const stall = await page.evaluate(() => new Promise(resolve => {
            const { session } = window.CQB_RT;
            requestAnimationFrame(() => {
              const before = session.elapsed();
              const until = performance.now() + 170;
              while (performance.now() < until) { /* simulate a blocked main thread */ }
              requestAnimationFrame(() => {
                const elapsed = +(session.elapsed() - before).toFixed(3);
                const map = document.querySelector('#tac-view');
                const operators = [...map.querySelectorAll('.tac-unit.op')];
                const cones = [...map.querySelectorAll('.tac-vision-cone')];
                const aligned = cones.length > 0 && cones.every(cone => {
                  const operator = operators.find(op => op.dataset.id === cone.dataset.id);
                  const [x, y] = cone.getAttribute('points').split(' ')[0].split(',');
                  return operator?.style.transform === `translate(${x}px, ${y}px)`;
                });
                resolve({ elapsed, aligned });
              });
            });
          }));
          assert(stall.elapsed > 0 && stall.elapsed <= 0.06, `Bounded physics catch-up: ${JSON.stringify(stall)}`);
          assert(stall.aligned, 'Units and cones stay aligned after the long frame');
          console.log(JSON.stringify({ cwd, stalledForMs: 170, ...stall }));
        }
        if (process.env.BENCH_VERIFY_RENDER && cwd === resolve(directories.at(-1))) {
          const render = await page.evaluate(() => {
            const map = document.querySelector('#tac-view');
            const layers = [...map.querySelectorAll(':scope > svg')];
            const box = layers[0]?.getAttribute('viewBox');
            return {
              aligned: layers.length === 3 && layers.every(layer => layer.getAttribute('viewBox') === box),
              operatorGlow: map.querySelectorAll('.tac-unit.op .tac-halo, .tac-trail.op').length,
              scan: getComputedStyle(document.querySelector('#screen-tac .tac-wrap'), '::after').display,
              liveUnitIsClickable: getComputedStyle(map.querySelector('.tac-unit.op .tac-core')).pointerEvents === 'auto'
            };
          });
          assert.deepEqual(render, { aligned: true, operatorGlow: 0, scan: 'none', liveUnitIsClickable: true });
        }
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
        if (process.env.BENCH_VERIFY_RENDER && cwd === resolve(directories.at(-1))) {
          await click('#btn-pause');
          await click('#btn-speed');
          assert.equal(await page.$eval('#btn-speed', button => button.textContent), '2×');
          await page.waitForFunction(t => window.CQB_RT.session.elapsed() > t + 0.1, {}, pausedClock);
          await click('#btn-speed');
          assert.equal(await page.$eval('#btn-speed', button => button.textContent), '1×');
        }
        assert.deepEqual(errors, []);
      } finally {
        await context.close();
      }
    }
  }
} finally {
  await browser?.close();
  for (const { server } of servers) server.kill();
}

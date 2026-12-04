'use strict';

const path = require('node:path');
const vm = require('node:vm');
const { execFileSync } = require('node:child_process');
const { createRequire } = require('node:module');
const { ROOT } = require('./combat-diagnostic.cjs');

const engineFile = path.join(ROOT, 'app/src/js/engine.js');
const frozenIds = ['belfry', 'tinhouse', 'whitenoise', 'drydock', 'ward', 'multi-1', 'multi-2', 'multi-1-balanced'];

function readEngine(commit) {
  return execFileSync('git', ['show', `${commit}:app/src/js/engine.js`], { cwd: ROOT, encoding: 'utf8' });
}

function compileEngine(source) {
  const module = { exports: {} };
  const evaluate = vm.compileFunction(source, ['require', 'module', 'exports'], { filename: engineFile });
  evaluate(createRequire(engineFile), module, module.exports);
  return module.exports;
}

function frozenInput(id) {
  const balanced = id === 'multi-1-balanced';
  const fixture = structuredClone(require(path.join(ROOT, 'diagnostics/step1', `${balanced ? 'multi-1' : id}.input.json`)));
  if (balanced) fixture.plan.posture = 'balanced';
  return fixture;
}

function roundResult(engine, fixture) {
  const { mission, plan, loadout, seed, roster, opts } = structuredClone(fixture);
  return JSON.stringify(engine.simulate(mission, plan, loadout, seed, roster, { ...opts, realtime: false, hold: false }));
}

module.exports = { readEngine, compileEngine, frozenIds, frozenInput, roundResult };

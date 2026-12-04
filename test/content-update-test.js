'use strict';
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const UPDATE = require('../app/src/js/content-update.js');
global.CQB_DATA = require('../app/src/js/missions.js');
const RUN = require('../app/src/js/run.js');
const GEN = require('../app/src/js/generator.js');

const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const verify = envelope => {
  const pair = JSON.parse(envelope);
  const bytes = Buffer.from(pair.payload, 'base64');
  if (!crypto.verify('sha256', bytes, publicKey, Buffer.from(pair.signature, 'base64'))) return '';
  return JSON.stringify({ payload: bytes.toString('utf8'), sha256: hash(bytes) });
};
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const sign = body => {
  const data = Buffer.from(JSON.stringify(body));
  return JSON.stringify({ payload: data.toString('base64'), signature: crypto.sign('sha256', data, privateKey).toString('base64') });
};
const weights = { rescue: 1, capture: 1, clear: 1, recover: 1, sabotage: 20 };
const brief = Object.fromEntries(GEN.OBJECTIVE_POOL.map(id => [id, `行动提示 ${id} <b>字面文本</b>`]));
const body = revision => ({ kind: 'breachmoment-content-pack', protocol: 1, revision,
  archive: { phaseClamp: '更新档案文本' }, brief, weights });
const signedManifest = (pack, revision, patch = {}) => sign({
  kind: 'breachmoment-content-manifest', protocol: 1, revision,
  bytes: pack.length, sha256: hash(Buffer.from(JSON.parse(pack).payload, 'base64')), notes: '测试版本', ...patch
});
const ids = RUN.SPECIALS.map(s => s.id);
let stored = null;
let storageFailed = false;
let manifest = null;
let downloadable = null;
let response = '';
const calls = [];
const storage = {
  getItem: key => (assert.equal(key, UPDATE.KEY), stored),
  setItem: (key, value) => {
    assert.equal(key, UPDATE.KEY);
    if (storageFailed) throw new Error('quota');
    stored = value;
  }
};
const bridge = {
  configured: () => true, verify,
  start: (kind, rev) => {
    calls.push([kind, rev]);
    const text = kind === 'manifest' ? manifest : downloadable;
    response = JSON.stringify({ ok: !!text, text });
    return true;
  },
  take: () => { const result = response; response = ''; return result; }
};
function outcome(client, method, expected) {
  let actual;
  client[method](value => { actual = value; });
  assert.equal(actual, expected);
}
let client = UPDATE.updater(bridge, storage, ids);
assert.deepEqual(calls, [], 'startup must not access the network');
assert.equal(client.status().active, 0);
outcome(client, 'check', 'network');
outcome(client, 'download', 'invalid');
const first = sign(body(1));
manifest = signedManifest(first, 1, { protocol: 2 });
outcome(client, 'check', 'invalid');
manifest = signedManifest(first, 1);
outcome(client, 'check', 'available');
assert.equal(client.status().offered.bytes, first.length);
assert(calls.every(([kind]) => kind === 'manifest'), 'only confirmation requests the pack');
assert.equal(client.status().active, 0);
const badSig = JSON.parse(first);
badSig.signature = Buffer.alloc(256).toString('base64');
downloadable = JSON.stringify(badSig);
outcome(client, 'download', 'invalid');
assert.deepEqual(calls.at(-1), ['pack', 1]);
assert.equal(stored, null);
for (const patch of [{ weights: { ...weights, sabotage: 0 } }, { archive: { unknown: 'text' } },
  { brief: { ...brief, recover: 'a'.repeat(181) } }, { command: 'ignored?' }, { protocol: 2 }]) {
  downloadable = sign({ ...body(1), ...patch });
  manifest = signedManifest(downloadable, 1);
  outcome(client, 'check', 'available');
  outcome(client, 'download', 'invalid');
  assert.equal(stored, null);
}
downloadable = sign({ ...body(1), archive: { phaseClamp: '篡改档案文本' } });
manifest = signedManifest(first, 1);
outcome(client, 'check', 'available');
assert.equal(downloadable.length, first.length);
outcome(client, 'download', 'invalid');
downloadable = first;
storageFailed = true;
outcome(client, 'download', 'storage');
assert.equal(client.status().active, 0);
storageFailed = false;
outcome(client, 'download', 'installed');
assert.equal(client.content().archive.phaseClamp, '更新档案文本');

const opts = { single: true };
const meta = RUN.defaultMeta();
const roster = global.CQB_DATA.SQUAD;
const run = content => RUN.createRun(meta, 'det:echo-pilot-6', roster, 'standard', { ...opts, content });
const oldRun = JSON.parse(JSON.stringify(run(null)));
const oldMission = RUN.missionForNode(oldRun, oldRun.node);
const updatedRun = run(client.content());
assert.equal(updatedRun.mission.contentRevision, 1);
assert.equal(updatedRun.mission.typeLabel, '异常收容 · 设备破坏');
assert.equal(updatedRun.mission.contentBrief, brief.sabotage);
assert.deepEqual(RUN.missionForNode(oldRun, oldRun.node), oldMission);

const second = sign(body(2));
manifest = signedManifest(second, 2);
downloadable = second;
outcome(client, 'check', 'available');
outcome(client, 'download', 'installed');
assert.equal(client.status().previous, 1);
assert(client.select(1));
manifest = signedManifest(first, 1);
outcome(client, 'check', 'current');
assert.equal(client.status().active, 1);
assert(client.select(0));
assert.deepEqual(run(client.content()).mission, oldRun.mission, 'built-in generation preserves the original seed stream');
const beforeReload = calls.length;
client = UPDATE.updater(bridge, storage, ids);
assert.equal(calls.length, beforeReload);
assert.equal(client.status().active, 0);
assert(client.select(2));
client = UPDATE.updater(bridge, storage, ids);
assert.equal(client.content().revision, 2);
const cached = JSON.parse(stored);
stored = JSON.stringify({ ...cached, latest: JSON.stringify(badSig) });
client = UPDATE.updater(bridge, storage, ids);
assert.equal(client.content().revision, 1);
stored = 'invalid JSON';
assert.equal(UPDATE.updater(bridge, storage, ids).status().active, 0);
assert.equal(UPDATE.updater(null, storage, ids).status().configured, false);
console.log('PASS signed content, manual download, compatibility, atomic save, rollback and frozen existing action');

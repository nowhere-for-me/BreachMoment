/* 无头测试：v3.7.0 兵种与敌方投掷
   1) 兵种从武器 + 特性推导（不改 missions 模板）；
   2) 快照带 role / roleLabel / moving，供渲染与探针使用；
   3) 自爆兵会投掷，落地 1.7 秒后爆炸并计入伤害；
   4) 队员会躲雷（产生 dodge 移动）；
   5) 投掷有总量预算，不会无限堆。 */
const path = require('path');
global.CQB_DATA = require(path.join(__dirname, '..', 'app/src/js/missions.js'));
const DATA = global.CQB_DATA;
const RUN = require(path.join(__dirname, '..', 'app/src/js/run.js'));
const ENGINE = require(path.join(__dirname, '..', 'app/src/js/engine.js'));

const roster = DATA.SQUAD.map((o, i) => Object.assign({}, o, { callsign: 'BR-04-' + (i + 1) }));
let failures = 0;
function check(name, cond, detail) {
  if (cond) console.log('  PASS', name, detail || '');
  else { failures++; console.log('  FAIL', name, detail || ''); }
}

function plan() {
  return {
    primaryEntry: 'side', secondaryEntry: null, formation: 'file',
    sniper: false, suppression: false, timing: 'wait', throwable: null
  };
}
function loadout() {
  return { breachTool: 'ram', gear: {}, throwables: { flash: 0, smoke: 0, frag: 0 } };
}

/* 近处一个目标，保证队员会推进到它附近；远处留一个，避免秒结算 */
function buildMission(seed, traits, weapon, x) {
  const run = RUN.createRun(RUN.defaultMeta(), seed, roster);
  let node = null;
  run.layers.forEach(layer => layer.forEach(n => { if (!node) node = n; }));
  const m = RUN.missionForNode(run, node);
  m.enemies = [
    {
      id: 'E1', label: '测试体', short: '测试体', depth: 'near',
      x: x || 22, y: 42, floor: 0, status: 'active', hp: 40, hpMax: 40,
      behavior: 'guard', weapon: weapon || 'pistol', cover: 0.1, alert: 0,
      traits: traits || [], facing: 0
    },
    {
      id: 'E2', label: '远处看守', short: '看守', depth: 'far',
      x: 85, y: 20, floor: 0, status: 'active', hp: 3, hpMax: 3,
      behavior: 'guard', weapon: 'pistol', cover: 0.1, alert: 0,
      traits: [], facing: 0
    }
  ];
  m.spawnCount = [2, 1];
  return m;
}

/* 真实关卡里把一个敌人改成自爆兵，位置保持引擎生成的原样——
   手工摆坐标会丢掉 x/y 或落进墙里，反而测不到真实行为。 */
function buildRealMission(seed) {
  const run = RUN.createRun(RUN.defaultMeta(), seed, roster);
  let node = null;
  run.layers.forEach(layer => layer.forEach(n => { if (!node) node = n; }));
  const m = RUN.missionForNode(run, node);
  const e = m.enemies[0];
  if (e) {
    e.traits = ['volatile'];
    e.weapon = 'pistol';
    e.label = '自爆空壳';
    e.short = '自爆';
    e.hp = 40;
    e.hpMax = 40;
  }
  return m;
}

function advance(sim, seconds, sink) {
  const steps = Math.round(seconds / 0.05);
  for (let i = 0; i < steps && !sim.done(); i++) {
    sim.step(0.05);
    const evts = sim.drain();
    if (sink && evts.length) sink.push.apply(sink, evts);
  }
}
const count = (evts, kind) => evts.filter(e => e.kind === kind).length;

console.log('== 1. 兵种推导 ==');
{
  const cases = [
    [['volatile'], 'pistol', 'bomber'],
    [['lurker'], 'smg', 'ambusher'],
    [['armor'], 'rifle', 'bulwark'],
    [[], 'smg', 'rusher'],
    [[], 'mg', 'suppressor'],
    [[], 'pistol', 'skirmisher'],
    [[], 'rifle', 'rifleman']
  ];
  cases.forEach(([traits, weapon, want]) => {
    const m = buildMission('role-' + want, traits, weapon);
    const sim = ENGINE.simulate(m, plan(), loadout(), 'role-' + want, roster, {
      realtime: true, hold: true, specials: {}
    });
    const e = sim.snapshot().enemies.find(x => x.id === 'E1');
    check(weapon + '/' + (traits.join('+') || '无') + ' → ' + want,
      e && e.role === want, e && (e.role + ' ' + e.roleLabel));
  });
}

console.log('\n== 2. 快照字段 ==');
{
  const m = buildMission('snap-fields', ['volatile'], 'pistol');
  const sim = ENGINE.simulate(m, plan(), loadout(), 'snap-fields', roster, {
    realtime: true, hold: true, specials: {}
  });
  const s = sim.snapshot();
  check('throws 是数组', Array.isArray(s.throws));
  const e = s.enemies.find(x => x.id === 'E1');
  check('enemy.moving 为布尔', typeof e.moving === 'boolean');
  check('enemy.roleLabel 非空', !!e.roleLabel, e.roleLabel);
}

console.log('\n== 3. 投掷与爆炸 ==');
{
  const evts = [];
  for (let i = 0; i < 8; i++) {
    const m = buildRealMission('throw-real-' + i);
    const sim = ENGINE.simulate(m, plan(), loadout(), 'throw-real-' + i, roster, {
      realtime: true, hold: true, specials: {}
    });
    advance(sim, 70, evts);
  }
  const throws = count(evts, 'enemyThrow');
  const blasts = count(evts, 'enemyBlast');
  check('出现投掷事件', throws >= 1, 'throw=' + throws + '/8局');
  check('投掷后发生爆炸', blasts >= 1, 'blast=' + blasts);
  const blastEv = evts.find(e => e.kind === 'enemyBlast');
  check('爆炸带坐标与来源楼层', !!blastEv && typeof blastEv.x === 'number' && typeof blastEv.floor === 'number');
  check('爆炸会结算命中人数', !!blastEv && typeof blastEv.hit === 'number', 'hit=' + (blastEv && blastEv.hit));
}

console.log('\n== 4. 队员会躲雷 ==');
{
  const evts = [];
  for (let i = 0; i < 8; i++) {
    const m = buildRealMission('dodge-real-' + i);
    const sim = ENGINE.simulate(m, plan(), loadout(), 'dodge-real-' + i, roster, {
      realtime: true, hold: true, specials: {}
    });
    advance(sim, 70, evts);
  }
  const dodges = evts.filter(e => e.kind === 'move' && e.reason === 'dodge');
  const throws = count(evts, 'enemyThrow');
  check('产生闪避移动（有投掷时）', dodges.length >= 1 || throws === 0,
    'dodge=' + dodges.length + ' throw=' + throws);
  if (dodges.length) {
    check('闪避意图文案为「闪避」', dodges[0].intent === '闪避', String(dodges[0].intent));
  }
}

console.log('\n== 5. 投掷预算 ==');
{
  const evts = [];
  for (let i = 0; i < 6; i++) {
    const m = buildRealMission('budget-real-' + i);
    const sim = ENGINE.simulate(m, plan(), loadout(), 'budget-real-' + i, roster, {
      realtime: true, hold: true, specials: {}
    });
    advance(sim, 150, evts);
  }
  const perGame = {};
  evts.filter(e => e.kind === 'enemyThrow').forEach(() => {});
  const throws = count(evts, 'enemyThrow');
  check('6 局投掷总量不超过 6×(4+敌量)', throws <= 60, 'throw=' + throws);
}

console.log('\n=== ' + (failures ? '失败 ' + failures + ' 项' : '全部通过') + ' ===');
process.exit(failures ? 1 : 0);

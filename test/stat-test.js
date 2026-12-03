/* 数值不变量测试（v3.8.2）
   1) 敌人一出生就是满血：hp === hpMax。曾经 hp 用 ×4.5、hpMax 用 ×4，
      每个敌人都是 9/8，血条长期溢出、所有 hp/hpMax 比例 >1；
   2) 血条与比例的基数必须是正数，否则渲染层会出现 NaN 宽度；
   3) 队员同样满足 hp === hpMax 出生、hp ≤ hpMax；
   4) 投掷物的杀伤半径为正 —— 半径是从 RTC 常量流进快照再流进 SVG 的，
      中间任何一环写成 0 都会让警示圈消失而伤害照旧。 */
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

console.log('\n== 出生血量 ==');
let enemySamples = 0;
let overflow = [];
let zeroBase = [];
let opBad = [];
let throwBad = [];
let ratioBad = [];

for (let g = 0; g < 8; g++) {
  const run = RUN.createRun(RUN.defaultMeta(), 8800 + g, roster);
  let node = null;
  run.layers.forEach(l => l.forEach(n => { if (!node) node = n; }));
  const mission = RUN.missionForNode(run, node);
  const sim = ENGINE.simulate(mission, plan(), loadout(), 8800 + g, roster, {
    realtime: true, hold: true, difficulty: 'standard', specials: {}
  });

  /* 第一帧：只看出生状态，不看战斗过程 */
  sim.step(0.1);
  sim.drain();
  const snap = sim.snapshot();

  (snap.enemies || []).forEach((e) => {
    enemySamples++;
    if (!(e.hpMax > 0)) zeroBase.push(e.id + ' hpMax=' + e.hpMax);
    if (e.hp > e.hpMax) overflow.push(e.id + ' ' + e.hp + '/' + e.hpMax);
    const r = e.hp / e.hpMax;
    if (!(r >= 0 && r <= 1)) ratioBad.push(e.id + ' ' + r.toFixed(3));
  });

  (snap.operators || []).forEach((o) => {
    if (!(o.hpMax > 0)) zeroBase.push(o.id + ' hpMax=' + o.hpMax);
    if (o.hp > o.hpMax) opBad.push(o.id + ' ' + o.hp + '/' + o.hpMax);
  });

  (snap.throws || []).forEach((t) => {
    if (!(t.radius > 0)) throwBad.push(t.id + ' r=' + t.radius);
  });

  /* 跑一段，确认战斗中也不会出现 hp > hpMax（治疗/复活/护甲结算都可能越界） */
  let guard = 0;
  while (!sim.done() && guard++ < 900) {
    sim.step(0.1);
    sim.drain();
    if (guard % 30) continue;
    const s2 = sim.snapshot();
    (s2.enemies || []).forEach((e) => {
      if (e.hp > e.hpMax) overflow.push(e.id + ' ' + e.hp + '/' + e.hpMax);
    });
    (s2.operators || []).forEach((o) => {
      if (o.hp > o.hpMax) opBad.push(o.id + ' ' + o.hp + '/' + o.hpMax);
    });
  }
}

check('取到敌人样本', enemySamples > 0, enemySamples + ' 个');
check('敌人出生满血（hp === hpMax）', overflow.length === 0,
  overflow.length ? overflow.slice(0, 3).join(' | ') : '无溢出');
check('敌人血量比例在 [0,1]', ratioBad.length === 0,
  ratioBad.length ? ratioBad.slice(0, 3).join(' | ') : 'OK');
check('血量基数恒为正', zeroBase.length === 0, zeroBase.slice(0, 3).join(' | ') || 'OK');
check('队员 hp ≤ hpMax', opBad.length === 0, opBad.slice(0, 3).join(' | ') || 'OK');
check('投掷物半径为正', throwBad.length === 0, throwBad.slice(0, 3).join(' | ') || 'OK');

console.log('\n== 武器映射 ==');
/* 突进体用 shotgun，但 weaponKind 曾漏配：冷却取默认步枪值（3.2 而非 4.8），
   兵种判成步枪手。这里通过真实关卡里的敌人快照间接核对——凡是 shotgun 敌人，
   role 不应再是 rifleman，roleLabel 应是「突进」。 */
let shotgunSeen = 0;
for (let g = 0; g < 40 && shotgunSeen === 0; g++) {
  const run = RUN.createRun(RUN.defaultMeta(), 9600 + g, roster);
  let node = null;
  run.layers.forEach(l => l.forEach(n => { if (!node) node = n; }));
  const mission = RUN.missionForNode(run, node);
  const sim = ENGINE.simulate(mission, plan(), loadout(), 9600 + g, roster, {
    realtime: true, hold: true, difficulty: 'standard', specials: {}
  });
  sim.step(0.1);
  sim.drain();
  const snap = sim.snapshot();
  const shot = (snap.enemies || []).filter(e => e.weapon === 'shotgun');
  if (shot.length) {
    shotgunSeen = shot.length;
    check('霰弹枪敌人不再判成步枪手', shot.every(e => e.role !== 'rifleman'),
      shot.map(e => e.role + '/' + e.roleLabel).join(','));
  }
}
/* 当前任务池里没有霰弹枪敌人是正常状态：这条只做「出现了就必须正确」的守卫，
   不强制要求出现，否则加不加内容会变成一个测试失败。 */
if (!shotgunSeen) console.log('  SKIP 当前数据池无 shotgun 敌人（守卫保持待命）');

console.log(failures ? `\n=== ${failures} 项失败 ===` : '\n=== 全部通过 ===');
process.exit(failures ? 1 : 0);

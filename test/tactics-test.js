/* 战术空间层单测：寻路不穿障碍、视线判定、掩体评估、性能 */
const path = require('path');
const TAC = require(path.join(__dirname, '..', 'app/src/js/tactics.js'));

let failures = 0;
function check(cond, msg) {
  if (!cond) { failures++; console.error('FAIL: ' + msg); }
}
function near(a, b, eps) { return Math.abs(a - b) <= (eps || 0.001); }

const layout = {
  room: { x: 8, y: 8, w: 84, h: 46 },
  walls: [
    { x: 44, y: 8, w: 2, h: 14, kind: 'partition' },
    { x: 44, y: 36, w: 2, h: 18, kind: 'partition' },
    { x: 60, y: 26, w: 14, h: 2, kind: 'partition' }
  ],
  covers: [
    { x: 24, y: 20, w: 9, h: 5, kind: 'crate' },
    { x: 62, y: 14, w: 8, h: 4, kind: 'container' },
    { x: 30, y: 40, w: 10, h: 4, kind: 'barrier' }
  ]
};

const space = TAC.createSpace(layout);

/* --- 占位 --- */
check(space.blocked(45, 14), '纵向隔断应阻挡移动');
check(space.blocked(28, 22), '木箱应阻挡移动');
check(!space.blocked(50, 30), '隔断缺口应可通行');

/* --- 视线：墙体挡视线 --- */
check(!space.sight(30, 14, 60, 14), '穿过纵向隔断的视线应被阻断');
check(space.sight(30, 29, 60, 29), '隔断缺口处的视线应通畅');
/* 掩体一律按「可探头射击」处理，只有承重隔断挡死视线。
   这条规则是射击回合不被浪费的前提，改回去会让小队频繁空过。 */
check(space.sight(60, 15, 78, 15), '集装箱可探头，不挡死视线');
check(space.sight(30, 30, 40, 30), '空旷区视线通畅');

/* --- 寻路 --- */
const p1 = space.findPath(12, 12, 88, 50);
check(!!p1, '对角寻路应成功');
if (p1) {
  check(p1.length >= 2, '路径应至少两个点');
  check(near(p1[p1.length - 1].x, 88, 0.01) && near(p1[p1.length - 1].y, 50, 0.01),
    '路径终点应精确落在目标点');
  let clean = true;
  for (let i = 0; i < p1.length - 1; i++) {
    const a = p1[i], b = p1[i + 1];
    const d = TAC.dist(a.x, a.y, b.x, b.y);
    const n = Math.max(2, Math.ceil(d / 0.4));
    for (let k = 0; k <= n; k++) {
      const t = k / n;
      if (space.blocked(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t)) clean = false;
    }
  }
  check(clean, '路径不得穿过任何障碍');
}

const p2 = space.findPath(20, 30, 20, 30);
check(p2 && p2.length === 1, '原地寻路返回单点');

/* 隔断把房间切成两半时，只能从缺口绕 */
const p3 = space.findPath(30, 12, 70, 12);
check(!!p3, '被隔断分开的两点仍应可达');
if (p3) {
  const crossesWall = p3.some(pt => pt.x > 42 && pt.x < 48 && pt.y < 23);
  check(!crossesWall || p3.length > 3, '绕过隔断应有多个拐点');
}

/* --- 掩体评估 --- */
const behind = space.coverAt(24, 26.2, 24, 40);
const open = space.coverAt(80, 46, 24, 40);
check(behind > 0.2, '贴着掩体且正对威胁应获得明显掩体值，实际 ' + behind.toFixed(2));
check(open < 0.1, '空旷处掩体值应接近 0，实际 ' + open.toFixed(2));
check(behind > open, '掩体后应优于空旷处');

/* --- 修正项 --- */
const atk = { x: 30, y: 20, facing: 0, moved: false };
/* 目标朝东，攻击者在其西侧——正对目标后背 */
const tgt = { x: 34, y: 20, facing: 0, suppressed: 0.5 };
const mods = TAC.attackMods(space, atk, tgt);
check(mods.dist <= 0 && mods.dist >= -0.16, '距离惩罚应在 0~0.16 之间');
check(mods.cover <= 0, '掩体只能削减命中');
check(mods.flank > 0, '从目标背后射击应有侧翼加成');
check(mods.suppress > 0, '被压制的目标更易命中');
check(near(mods.total, mods.dist + mods.cover + mods.flank + mods.suppress + mods.moving, 1e-9),
  '总修正应为各项之和');

const far = TAC.attackMods(space, { x: 12, y: 52, facing: 0, moved: true }, { x: 88, y: 10, facing: 0 });
check(far.dist < -0.1, '远距离应有明显衰减');
check(far.moving < 0, '移动中射击应受罚');

/* --- 站位 --- */
const spots = space.coverSpots();
check(spots.length >= 6, '应生成足够的掩体站位');
check(spots.every(s => !space.blocked(s.x, s.y)), '掩体站位不得落在障碍里');

/* --- 性能：一次行动最坏约有 60 次寻路 --- */
const t0 = Date.now();
let ok = 0;
for (let i = 0; i < 60; i++) {
  const from = { x: 12 + (i % 7) * 10, y: 12 + (i % 5) * 8 };
  const to = { x: 80 - (i % 6) * 9, y: 48 - (i % 4) * 8 };
  if (space.findPath(from.x, from.y, to.x, to.y)) ok++;
}
const ms = Date.now() - t0;
check(ok >= 55, '绝大多数寻路应成功，实际 ' + ok + '/60');
check(ms < 400, '60 次寻路应在 400ms 内完成，实际 ' + ms + 'ms');

if (failures) {
  console.error('\n' + failures + ' failure(s)');
  process.exit(1);
}
console.log('tactics-test: passed (60 paths in ' + ms + 'ms)');

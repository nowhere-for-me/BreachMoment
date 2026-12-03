/* 荣誉榜：阵亡者的姓名与死因必须落档，且不随角色移出角色池而丢失 */
const path = require('path');
const ROOT = path.join(__dirname, '..', 'app/src/js/');
global.CQB_DATA = require(path.join(ROOT, 'missions.js'));
const RUN = require(path.join(ROOT, 'run.js'));
const CHARS = require(path.join(ROOT, 'characters.js'));

let fails = 0;
const check = (name, ok, detail) => {
  console.log((ok ? '  PASS ' : '  FAIL ') + name + (detail ? ' · ' + detail : ''));
  if (!ok) fails++;
};

function operative(c, i) {
  return {
    id: c.id, callsign: 'T-' + (i + 1), name: c.name, codename: c.codename,
    role: c.role, cls: c.cls, weapon: c.weapon,
    level: c.level, skill: c.skill, acc: c.acc, exposure: c.exposure
  };
}

/* 一局：一个角色，指定死亡来源 */
function setup(extra) {
  const meta = RUN.defaultMeta();
  const c = CHARS.generateCharacter(meta, { cls: 'scout' });
  c.name = '林听澜';
  c.codename = '灰雀';
  meta.characters.push(c);
  meta.squadIds = [c.id];
  const run = RUN.createRun(meta, 7, [operative(c, 0)]);
  const node = run.layers[0][0];
  const sim = {
    planSummary: [],
    stats: {
      success: true, grade: 'C',
      specialCosts: { pollution: {}, injury: {}, backlash: 0 },
      operatorStates: [Object.assign({
        id: c.id, callsign: c.codename, role: c.role, name: c.name,
        status: 'kia', shots: 9, hits: 3, hp: 0, hpMax: 10, hpLost: 10
      }, extra || {})]
    }
  };
  return { meta, c, run, node, sim };
}

console.log('\n== 荣誉榜 ==');

/* 1. 交火阵亡：真名 + 代号 + 击倒者 */
{
  const s = setup({ downBy: '寄生体', downCause: 'gunfire', downFloor: 1 });
  RUN.applyMissionResult(s.run, s.node, s.sim, s.meta);
  const list = s.meta.honorRoll || [];
  const rec = list[0];
  check('阵亡者进入荣誉榜', list.length === 1, '条数=' + list.length);
  check('记录真名', !!rec && rec.name === '林听澜', rec && rec.name);
  check('记录代号', !!rec && rec.codename === '灰雀', rec && rec.codename);
  check('死因写明击倒者', !!rec && rec.cause.indexOf('寄生体') >= 0, rec && rec.cause);
  check('死因写明失血', !!rec && rec.cause.indexOf('失血过多') >= 0, rec && rec.cause);
  check('角色已移出角色池', s.meta.characters.length === 0);
  check('榜单不随角色移除而消失', (s.meta.honorRoll || []).length === 1);
}

/* 2. 自爆冲击：文案要区分于枪击 */
{
  const s = setup({ downBy: '自爆体', downCause: 'blast', downFloor: 2 });
  RUN.applyMissionResult(s.run, s.node, s.sim, s.meta);
  const rec = (s.meta.honorRoll || [])[0];
  check('自爆死因单独成句', !!rec && rec.cause.indexOf('自爆冲击') >= 0, rec && rec.cause);
  check('自爆文案仍标明失血', !!rec && rec.cause.indexOf('失血过多') >= 0, rec && rec.cause);
  check('记录倒地楼层', !!rec && rec.floor === 2, rec && String(rec.floor));
}

/* 3. 无来源（老存档 / 未知路径）：必须有兜底文案，不能空着 */
{
  const s = setup({});
  RUN.applyMissionResult(s.run, s.node, s.sim, s.meta);
  const rec = (s.meta.honorRoll || [])[0];
  check('无来源也有死因文案', !!rec && !!rec.cause && rec.cause.length > 0, rec && rec.cause);
}

/* 4. 存活队员不进榜 */
{
  const s = setup({});
  s.sim.stats.operatorStates[0].status = 'ok';
  s.sim.stats.operatorStates[0].hp = 6;
  RUN.applyMissionResult(s.run, s.node, s.sim, s.meta);
  check('存活队员不进入荣誉榜', (s.meta.honorRoll || []).length === 0, '条数=' + (s.meta.honorRoll || []).length);
}

/* 5. 上限 120 且最新在前 */
{
  const s = setup({ downBy: '寄生体', downCause: 'gunfire' });
  for (let i = 0; i < 130; i++) {
    s.meta.honorRoll.push({ name: '旧记录' + i, codename: 'OLD', cause: '失血过多', by: '', floor: 0, at: 0 });
  }
  RUN.applyMissionResult(s.run, s.node, s.sim, s.meta);
  check('榜单上限 120 条', s.meta.honorRoll.length === 120, '条数=' + s.meta.honorRoll.length);
  check('最新的阵亡排在最前', s.meta.honorRoll[0].name === '林听澜', s.meta.honorRoll[0].name);
}

/* 6. 脏存档归一化：null / 数字 / 空名 / 超长 / 非数组 */
{
  const dirty = RUN.normalizeMeta({
    honorRoll: [
      null, 42, 'abc', [],
      { name: '', cause: 'x' },
      { name: '   ', cause: 'x' },
      { name: '陆见山', codename: 123, cause: null, by: {}, floor: 'F2', at: 'now' },
      { name: '沈舟' + '甲'.repeat(30), codename: '灯塔', cause: '被 寄生体 击倒，失血过多' }
    ]
  });
  const list = dirty.honorRoll || [];
  check('脏条目被过滤', list.length === 2, '保留=' + list.length);
  check('非字符串代号归为空', list[0] && list[0].codename === '', list[0] && JSON.stringify(list[0].codename));
  check('缺失死因有兜底', list[0] && list[0].cause === '失血过多', list[0] && list[0].cause);
  check('非法楼层归空', list[0] && list[0].floor === null, list[0] && String(list[0].floor));
  check('超长姓名被截断', list[1] && list[1].name.length <= 12, list[1] && list[1].name.length + ' 字');

  const noField = RUN.normalizeMeta({});
  check('老存档补空榜单', Array.isArray(noField.honorRoll) && noField.honorRoll.length === 0);

  const broken = RUN.normalizeMeta({ honorRoll: 'not-an-array' });
  check('非数组榜单被重置', Array.isArray(broken.honorRoll) && broken.honorRoll.length === 0);
}

/* 7. JSON 往返：存档写出再读回，字段不丢 */
{
  const s = setup({ downBy: '重装寄生体', downCause: 'gunfire', downFloor: 0 });
  RUN.applyMissionResult(s.run, s.node, s.sim, s.meta);
  const round = RUN.normalizeMeta(JSON.parse(JSON.stringify(s.meta)));
  const rec = (round.honorRoll || [])[0];
  check('存档往返保留榜单', (round.honorRoll || []).length === 1);
  check('存档往返保留姓名', !!rec && rec.name === '林听澜', rec && rec.name);
  check('存档往返保留死因', !!rec && rec.cause.indexOf('重装寄生体') >= 0, rec && rec.cause);
}

console.log(fails === 0 ? '\n荣誉榜全部通过' : '\n荣誉榜失败 ' + fails + ' 项');
if (fails) process.exit(1);

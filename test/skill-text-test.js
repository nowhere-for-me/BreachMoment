/* 技能文案：卡片上那句带数值的话必须跟着 power 走，不能是静态文案，
   也不能出现 undefined / NaN / 空串 */
const path = require('path');
const ROOT = path.join(__dirname, '..', 'app/src/js/');
global.CQB_DATA = require(path.join(ROOT, 'missions.js'));
const CHARS = require(path.join(ROOT, 'characters.js'));

let fails = 0;
const check = (name, ok, detail) => {
  console.log((ok ? '  PASS ' : '  FAIL ') + name + (detail ? ' · ' + detail : ''));
  if (!ok) fails++;
};

const pool = [];
Object.keys(CHARS.SKILL_POOL).forEach((cls) => {
  CHARS.SKILL_POOL[cls].forEach((s) => pool.push({ cls, s }));
});

console.log('\n== 技能文案 ==');
console.log('  技能池 ' + pool.length + ' 条（不含精英）');

const BAD = /undefined|null|NaN|\[object/;
let noNumber = 0;
let badText = 0;
const seen = new Set();

pool.forEach(({ cls, s }) => {
  const line = CHARS.skillEffectLine(s);
  seen.add(line);
  /* 数值优先，但「入口 2 名失能」「首次致命伤压成 1 血」「优先狙杀某类目标」
     这类结果本身就是信息，不硬凑百分比 */
  const hasNum = /[0-9]/.test(line) || /失能|受创|压成|优先/.test(line);
  if (!hasNum) { noNumber++; console.log('  ! 无数值: ' + cls + '/' + s.id + ' → [' + line + ']'); }
  if (!line || BAD.test(line)) { badText++; console.log('  ! 脏文案: ' + cls + '/' + s.id + ' → [' + line + ']'); }
});

check('每条技能都有非空文案', badText === 0, '脏文案 ' + badText + ' 条');
check('每条技能文案都带数值或明确结果', noNumber === 0, '无数值 ' + noNumber + ' 条');
check('文案不是同一个兜底字符串', seen.size >= pool.length - 3, '去重后 ' + seen.size + ' 种 / ' + pool.length + ' 条');

/* 数值必须跟着 power 走：升级会把 power ×1.035，文案得跟着变 */
const fold = CHARS.SKILL_POOL.scout.filter((s) => s.id === 'foldStep')[0];
const base = CHARS.skillEffectLine(fold);
const boosted = CHARS.skillEffectLine(Object.assign({}, fold, { power: fold.power * 2 }));
check('power 翻倍后文案数值变化', base !== boosted, base + ' → ' + boosted);
check('百分比按一位小数格式化', /\+10%|\+10\.0%|−12%/.test(boosted), boosted);

/* 各类 effect 的语义抽样 */
const cases = [
  ['teamAcc', 0.05, /全队命中 \+5%/],
  ['enemyAccDown', 0.06, /敌方命中 −6%/],
  ['selfExposureDown', 0.15, /自身暴露 −15%/],
  ['extraBurst', 3, /每次射击 \+3 发/],
  ['followUp', 0.4, /命中后 40% 追加伤害/],
  ['woundSave', 1, /首次致命伤保留基础生命（普通 10／精英 1）/],
  ['breachQuiet', 2, /破门噪音 −2/],
  ['entrySurprise', 2.5, /突入先手 \+2\.5/],
  ['breachStun', 1, /失能/],
  ['sniperCharge', 4, /狙击充能 −4 秒/]
];
cases.forEach(([effect, power, re]) => {
  const line = CHARS.skillEffectLine({ effect, power, short: 'x' });
  check('effect ' + effect + ' 文案正确', re.test(line), line);
});

/* 兜底：未知 effect 走 short，再走 desc，不能空 */
check('未知 effect 回落到 short', CHARS.skillEffectLine({ effect: 'nope', power: 1, short: '保底句' }) === '保底句');
check('short 也缺失时回落到 desc', CHARS.skillEffectLine({ effect: 'nope', power: 1, desc: '长描述' }) === '长描述');
check('全空时不返回 undefined', CHARS.skillEffectLine({ effect: 'nope' }) === '');

/* 角色级入口 */
const meta = { nextCharId: 1, characters: [], squadIds: [] };
const c = CHARS.generateCharacter(meta, { cls: 'assaulter' });
check('skillLine(角色) 与 skillEffectLine 一致', CHARS.skillLine(c) === CHARS.skillEffectLine(c.skill), CHARS.skillLine(c));
check('无技能角色给固定文案', CHARS.skillLine({}) === '无专属技能');

/* 时长 */
check('战斗技能有持续回合', CHARS.skillDurationText({ timing: 'combat', duration: 2 }) === '持续 2 回合');
check('支援技能不显示持续', CHARS.skillDurationText({ timing: 'support', duration: 0 }) === '');
check('缺失 duration 按 1 回合', CHARS.skillDurationText({ timing: 'combat' }) === '持续 1 回合');

/* 精英技能也要能出文案（走 resolveEliteSkill 的默认 effect） */
const elite = CHARS.makeEliteCharacter({ nextCharId: 1 }, {
  cls: 'gunner', name: '测试', codename: '测试', stats: {}, traits: [],
  skill: { id: 'eliteTest', name: '精英试作', effect: 'teamAcc', power: 0.08 }
});
check('精英技能能出带数值文案', /全队命中 \+8%/.test(CHARS.skillLine(elite)), CHARS.skillLine(elite));

console.log(fails ? '\n' + fails + ' 项 FAIL' : '\n技能文案全部通过');
process.exit(fails ? 1 : 0);

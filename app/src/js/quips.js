/* 破门时刻 · 战术提示台词（v3.8.1）
 *
 * 设计口径（与用户确认过）：
 * - 只做「战术播报」：每一句都必须是**可核对的状态或事实**，不表达情绪、
 *   不抱怨、不安慰、不逞强、不请求。
 * - 每句话必须挂在真实状态上：说「侧面有人」时侧面真的有人。
 *   宁可少说，不可说错——说错比不说更坑玩家。
 * - 不泄露隐藏信息（迷雾里的敌人不会被说出来），不改任何数值。
 * - 延迟 + 概率由引擎负责，这里只提供文案与优先级。
 *
 * v3.8.1 去掉的（原 36 句 → 22 句）：
 *   · 整组「被炸到」（炸点太近 / 耳鸣 / 我没事）——全是身体感受，
 *     且爆炸本身在屏幕上是看得见的，播报没有增量信息；
 *   · 「三号位倒了」——编号是硬编码的，倒的若是别人就是说错；
 *   · 「门后有人」——伏击者未必在门后；
 *   · 「我还能动 / 擦过去的 / 别管我」「有效 / 再补一轮」「抬走」「他挣开了」
 *     ——第一人称感受、情绪、口语指令，改为一律的状态播报。
 *
 * pri 3 = 关键事件：不吃概率、不吃延迟（倒地、手雷、伏击、目标逃、自爆贴脸）
 * pri 2 = 常规提示：0.6~1.2 秒延迟、72% 概率，先给玩家自己看见的机会
 */
(function (root) {
  'use strict';

  var TTL = 2.2;        /* 气泡存活秒数，也是快照里保留的时长 */
  var GAP = 4.5;        /* 两句常规提示之间的全局间隔 */
  var DELAY = 0.6;      /* 常规提示的延迟下限 */
  var JITTER = 0.6;     /* 延迟抖动上限 */
  var CHANCE = 0.72;    /* 常规提示触发概率 */
  var OP_GAP = 4.0;     /* 同一个人两次说话的间隔 */

  var LINES = {
    /* ---------- 关键事件（pri 3） ---------- */
    teamDown: {
      pri: 3,
      v: ['有人倒了！', '失去战力！']
    },
    throwIn: {
      pri: 3,
      v: ['有雷！散开！', '投掷物！散开！']
    },
    lurker: {
      pri: 3,
      v: ['伏击！', '有埋伏！']
    },
    hvtFlee: {
      pri: 3,
      v: ['目标在跑！', '拦住目标！']
    },
    volatile: {
      pri: 3,
      v: ['自爆单位逼近！', '自爆！']
    },

    /* ---------- 常规提示（pri 2） ---------- */
    suppressed: {
      pri: 2,
      v: ['被压制！', '无法还击！']
    },
    /* 不写「左翼」「右边」：说话的人未必是正对包抄方向的那个人，
       方向说反比不说更坑。用「侧面 / 绕后」这种方位不敏感的说法。 */
    flank: {
      pri: 2,
      v: ['侧面有人！', '有人绕后！']
    },
    armorBreak: {
      pri: 2,
      v: ['甲壳裂了！', '甲壳击穿！']
    },
    contain: {
      pri: 2,
      v: ['收容成功。', '封存完成。']
    },
    containFail: {
      pri: 2,
      v: ['收容失败！', '封存中断！']
    },
    wounded: {
      pri: 2,
      v: ['负伤！', '战力受损！']
    },
    /* v3.10.0 自主撤退。全托管后玩家没有撤退按钮，这句是小队唯一的「我不想打了」，
       优先级给 3：它必须压过「被压制」「侧面有人」这类战术提示，
       否则撤退那一下会被一堆细节台词盖掉。 */
    retreat: {
      pri: 3,
      v: ['撤！顶不住了', '脱离接触！', '走，别打了']
    }
  };

  function pick(key, rnd) {
    var def = LINES[key];
    if (!def || !def.v.length) return null;
    var r = (typeof rnd === 'function' ? rnd() : Math.random());
    var i = Math.floor(r * def.v.length);
    if (i >= def.v.length) i = def.v.length - 1;
    if (i < 0) i = 0;
    return def.v[i];
  }

  function pri(key) {
    return (LINES[key] && LINES[key].pri) || 2;
  }

  var api = {
    TTL: TTL,
    GAP: GAP,
    DELAY: DELAY,
    JITTER: JITTER,
    CHANCE: CHANCE,
    OP_GAP: OP_GAP,
    LINES: LINES,
    pick: pick,
    pri: pri,
    keys: Object.keys(LINES)
  };

  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CQBQuips = api;
})(typeof self !== 'undefined' ? self : this);

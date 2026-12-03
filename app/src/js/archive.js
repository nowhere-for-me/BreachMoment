/* 破门时刻 · 档案馆内容层（v3.15.0）
 *
 * 这里只放「指挥官亲自设计」的档案条目，不参与战斗结算。
 * 精英角色不在这里——它们在 characters.js 的 ELITE_POOL，
 * 档案馆会自动把池里的角色读成档案卡。
 *
 * ── 新增一条自设档案 ───────────────────────────────────────────
 * 在 ENTRIES 数组里追加一个对象即可，字段如下（除 id/title 外都可省）：
 *
 *   {
 *     id: 'ac_001',                 // 唯一，建议 ac_ 前缀
 *     kind: 'person',               // person / place / org / event / item
 *     code: 'AC-001',               // 档案编号，列表左侧显示
 *     title: '条目标题',
 *     subtitle: '一句话副标题',
 *     tags: ['标签一', '标签二'],
 *     facts: [{ k: '所属', v: '异常管理部' }],
 *     body: ['第一段', '第二段'],    // 正文段落，数组每项一段
 *     quote: '一句引言',             // 可选，显示在正文前
 *     redacted: false,              // true 时正文末尾追加一条涂黑行
 *     unlockRuns: 0                 // 历史行动达到 N 次后解锁；0 = 立即
 *   }
 *
 * 正文支持纯文本，不要写 HTML——渲染层会转义。
 */
(function (root) {
  'use strict';

  var KINDS = [
    { id: 'person', name: '人物' },
    { id: 'place', name: '地点' },
    { id: 'org', name: '组织' },
    { id: 'event', name: '事件' },
    { id: 'item', name: '物品' }
  ];

  /* 自设档案：当前为空，等指挥官交付第一批条目。 */
  var ENTRIES = [];

  function kindName(id) {
    for (var i = 0; i < KINDS.length; i++) {
      if (KINDS[i].id === id) return KINDS[i].name;
    }
    return '未分类';
  }

  function byId(id) {
    for (var i = 0; i < ENTRIES.length; i++) {
      if (ENTRIES[i].id === id) return ENTRIES[i];
    }
    return null;
  }

  function byKind(kind) {
    return ENTRIES.filter(function (e) { return e && e.kind === kind; });
  }

  var api = {
    KINDS: KINDS,
    ENTRIES: ENTRIES,
    kindName: kindName,
    byId: byId,
    byKind: byKind
  };

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.CQBArchive = api;
  }
})(this);

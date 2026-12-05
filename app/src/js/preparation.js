/* 战斗准备草稿：除 commit 外不写 meta/run，不触发存档、招募或自动补人。
 * step 是当前页 (0..3)，completed 是 UI 的完成进度；二者不替代最终校验。
 * key 由调用方标识本次战斗。返回上一页/重开同一准备时保留草稿原选择，
 * 即使外部状态已变化也不静默修复，而在 validate/commit 时明确拒绝。
 */
(function (root) {
  'use strict';

  var commonJS = typeof module === 'object' && module.exports;
  var RUN = commonJS ? require('./run.js') : root.CQBRun;
  var CHARS = commonJS ? require('./characters.js') : root.CQBChars;
  var SEVERE_INJURY = 3;
  var STEPS = ['squad', 'gear', 'tactics', 'confirm'];
  var own = Object.prototype.hasOwnProperty;

  function object(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value);
  }

  function put(target, key, value) {
    Object.defineProperty(target, key, {
      value: value, enumerable: true, configurable: true, writable: true
    });
  }

  function character(meta, id) {
    if (typeof id !== 'string' || !id || !meta || !Array.isArray(meta.characters)) return null;
    // Ignore malformed persisted entries without invoking mutating normalization APIs.
    for (var i = 0; i < meta.characters.length; i++) {
      var c = meta.characters[i];
      if (object(c) && c.id === id) return c;
    }
    return null;
  }

  function state(run, id) {
    return run && object(run.squad) && own.call(run.squad, id) ? run.squad[id] : null;
  }

  function disabled(st) {
    return !!st && st.status != null && st.status !== 'ok';
  }

  function memberError(meta, id, run) {
    var c = character(meta, id);
    if (!c) return '队员不存在：' + String(id);
    if (!RUN || !RUN.isSupportChar || !CHARS) return '角色接口未就绪';
    if (RUN.isSupportChar(c)) return '支援队员不占战斗编成：' + id;
    if (disabled(c) || disabled(state(run, id))) return '队员当前不可出战：' + id;
    return null;
  }

  /* One physical copy per item id, including items held by benched/support members.
   * Keep unknown persisted IDs in this union so committing cannot silently destroy them;
   * unknown IDs cannot be newly assigned to a combatant. */
  function availableItems(run) {
    var result = [];
    function add(id) {
      if (typeof id === 'string' && id && result.indexOf(id) < 0) result.push(id);
    }
    if (run && Array.isArray(run.inventory)) run.inventory.forEach(add);
    if (run && object(run.squad)) Object.keys(run.squad).forEach(function (id) {
      var st = run.squad[id];
      if (object(st)) add(st.special);
    });
    return result;
  }

  function copyDraft(source) {
    var specials = {};
    if (object(source.specials)) Object.keys(source.specials).forEach(function (id) {
      put(specials, id, source.specials[id]);
    });
    var draft = {
      key: source.key,
      step: source.step,
      selectedIds: source.selectedIds.slice(),
      specials: specials,
      posture: source.posture,
      completed: source.completed
    };
    if (source.edited === true) draft.edited = true;
    return draft;
  }

  function recommendRoster(meta, run) {
    var previous = meta && Array.isArray(meta.squadIds) ? meta.squadIds : [];
    var characters = meta && Array.isArray(meta.characters) ? meta.characters : [];
    var eligible = [];
    characters.forEach(function (c, index) {
      if (!c || memberError(meta, c.id, run) || eligible.some(function (row) { return row.id === c.id; })) return;
      var st = state(run, c.id) || c;
      var injury = Math.max(0, Number(st.injury) || 0);
      var pollution = Math.max(0, Number(st.pollution) || 0);
      var slot = previous.indexOf(c.id);
      eligible.push({ id: c.id, slot: slot, index: index,
        score: injury * 12 + pollution * 0.16 - (slot < 0 ? 0 : 16) });
    });
    eligible.sort(function (a, b) { return a.score - b.score || a.index - b.index; });
    return eligible.slice(0, 4).sort(function (a, b) {
      return (a.slot < 0 ? 100 + a.index : a.slot) - (b.slot < 0 ? 100 + b.index : b.slot);
    }).map(function (row) { return row.id; });
  }

  function create(meta, run, key, options) {
    var saved = run && run.preparation;
    if (object(saved) && saved.key === key && !saved.expired &&
        Array.isArray(saved.selectedIds) && object(saved.specials)) {
      return copyDraft(saved);
    }
    var selected = options && options.recommend ? recommendRoster(meta, run) : [];
    if (!(options && options.recommend)) {
      (meta && Array.isArray(meta.squadIds) ? meta.squadIds : []).forEach(function (id) {
        if (selected.length < 4 && selected.indexOf(id) < 0 && !memberError(meta, id, run)) selected.push(id);
      });
    }
    var specials = {};
    var assigned = [];
    selected.forEach(function (id) {
      var st = state(run, id);
      var item = st && st.special;
      if (typeof item !== 'string' || !RUN.specialById(item) || assigned.indexOf(item) >= 0) item = null;
      if (item) assigned.push(item);
      put(specials, id, item);
    });
    return { key: key, step: 0, selectedIds: selected, specials: specials, posture: 'stealth', completed: 0 };
  }

  // Display and confirmation share the same threshold. Injuries are stored on a 0–6 scale.
  function injuryOf(meta, run, id) {
    var st = state(run, id) || character(meta, id);
    return Math.max(0, Number(st && st.injury) || 0);
  }

  function deploymentRisks(draft, meta, run) {
    var count = draft.selectedIds.length;
    return {
      missing: Math.max(0, 4 - count),
      severe: draft.selectedIds.filter(function (id) { return injuryOf(meta, run, id) >= SEVERE_INJURY; })
    };
  }

  function failure(error) { return { ok: false, error: error }; }

  function toggleMember(draft, meta, id) {
    if (!object(draft) || !Array.isArray(draft.selectedIds) || !object(draft.specials)) return failure('准备草稿无效');
    var index = draft.selectedIds.indexOf(id);
    // Removal is always possible, even after the character is dismissed or disabled.
    if (index >= 0) {
      draft.selectedIds.splice(index, 1);
      delete draft.specials[id];
      return { ok: true, error: null };
    }
    var error = memberError(meta, id);
    if (error) return failure(error);
    if (draft.selectedIds.length >= 4) return failure('战斗队员最多 4 人');
    draft.selectedIds.push(id);
    put(draft.specials, id, null);
    return { ok: true, error: null };
  }

  function assign(draft, run, opId, itemId) {
    if (!object(draft) || !Array.isArray(draft.selectedIds) || !object(draft.specials)) return failure('准备草稿无效');
    if (draft.selectedIds.indexOf(opId) < 0) return failure('只能为已选队员分配装备');
    if (itemId !== null && (typeof itemId !== 'string' || !RUN || !RUN.specialById(itemId) ||
        availableItems(run).indexOf(itemId) < 0)) return failure('装备不存在或已不再持有');
    if (itemId !== null) Object.keys(draft.specials).forEach(function (id) {
      if (id !== opId && draft.specials[id] === itemId) put(draft.specials, id, null);
    });
    put(draft.specials, opId, itemId);
    return { ok: true, error: null };
  }

  function validate(draft, meta, run) {
    var errors = [];
    if (!object(draft) || !Array.isArray(draft.selectedIds) || !object(draft.specials)) {
      return { ok: false, errors: ['准备草稿无效'] };
    }
    if (!object(meta) || !Array.isArray(meta.characters) || !object(run)) errors.push('行动或角色资料无效');
    if (draft.expired) errors.push('准备草稿已过期');
    if (draft.selectedIds.length < 1 || draft.selectedIds.length > 4) errors.push('请选择 1–4 名战斗队员');
    var seenIds = [], seenItems = [], items = availableItems(run);
    draft.selectedIds.forEach(function (id) {
      if (seenIds.indexOf(id) >= 0) errors.push('队员重复：' + String(id));
      seenIds.push(id);
      var error = memberError(meta, id, run);
      if (error) errors.push(error);
    });
    Object.keys(draft.specials).forEach(function (id) {
      var item = draft.specials[id];
      if (item === null) return;
      if (draft.selectedIds.indexOf(id) < 0) errors.push('未选队员携带装备：' + id);
      if (typeof item !== 'string' || !RUN || !RUN.specialById(item)) errors.push('装备无效：' + String(item));
      if (items.indexOf(item) < 0) errors.push('装备已不再持有：' + String(item));
      if (seenItems.indexOf(item) >= 0) errors.push('装备重复分配：' + String(item));
      seenItems.push(item);
    });
    if (!RUN || !Array.isArray(RUN.POSTURES) || !RUN.POSTURES.some(function (p) {
      return p.id === draft.posture;
    })) errors.push('战术方针无效');
    return { ok: errors.length === 0, errors: errors };
  }

  function commit(draft, meta, run) {
    var result = validate(draft, meta, run);
    if (!result.ok) return { ok: false, error: result.errors[0], errors: result.errors };

    // Derive the entire transaction before publishing any mutation.
    var items = availableItems(run), selected = draft.selectedIds.slice();
    var squad = object(run.squad) ? run.squad : {};
    var additions = {}, assigned = [];
    selected.forEach(function (id) {
      if (!object(state(run, id))) {
        var c = character(meta, id);
        put(additions, id, {
          special: null,
          injury: c.injury == null ? 0 : c.injury,
          pollution: c.pollution == null ? 0 : c.pollution,
          status: c.status == null ? 'ok' : c.status
        });
      }
      var item = own.call(draft.specials, id) ? draft.specials[id] : null;
      if (item != null) assigned.push(item);
    });
    var inventory = items.filter(function (id) { return assigned.indexOf(id) < 0; });

    Object.keys(additions).forEach(function (id) { put(squad, id, additions[id]); });
    // Clearing ALL owners also reclaims equipment from benched and support characters.
    Object.keys(squad).forEach(function (id) {
      if (object(squad[id])) squad[id].special = null;
    });
    selected.forEach(function (id) {
      squad[id].special = own.call(draft.specials, id) ? draft.specials[id] : null;
    });
    meta.squadIds = selected;
    run.squad = squad;
    run.inventory = inventory;
    return { ok: true, error: null, errors: [] };
  }

  var api = {
    STEPS: STEPS,
    create: create,
    availableItems: availableItems,
    SEVERE_INJURY: SEVERE_INJURY,
    injuryOf: injuryOf,
    deploymentRisks: deploymentRisks,
    toggleMember: toggleMember,
    assign: assign,
    validate: validate,
    commit: commit
  };
  if (commonJS) module.exports = api;
  else root.CQBPreparation = api;
})(typeof globalThis !== 'undefined' ? globalThis : (typeof self !== 'undefined' ? self : this));

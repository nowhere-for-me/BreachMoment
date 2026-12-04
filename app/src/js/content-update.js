/* 签名内容更新。Android 桥负责网络和签名，应用只读取通过校验的数据。 */
(function (root) {
  'use strict';

  var KEY = 'breachMoment.content.v1';
  var PROTOCOL = 1;
  var INDEX_LIMIT = 4096;
  var PACK_LIMIT = 131072;
  var MAX_REVISION = 2147483647;
  var OBJECTIVES = ['rescue', 'capture', 'clear', 'recover', 'sabotage'];
  var BUILTIN = { revision: 0, archive: {}, brief: {}, weights: null };
  var own = Object.prototype.hasOwnProperty;

  function object(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value);
  }

  function exact(value, fields) {
    return object(value) && Object.keys(value).length === fields.length && fields.every(function (key) {
      return own.call(value, key);
    });
  }

  function integer(value, min, max) {
    return typeof value === 'number' && Math.floor(value) === value && value >= min && value <= max;
  }

  function plain(value, max) {
    return typeof value === 'string' && value.length <= max && !!value.trim() &&
      !/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/.test(value);
  }

  function textMap(value, ids, max) {
    return object(value) && Object.keys(value).every(function (id) {
      return ids.indexOf(id) >= 0 && plain(value[id], max);
    });
  }

  function decode(bridge, envelope, limit) {
    if (typeof envelope !== 'string' || !envelope || envelope.length > limit ||
        /[^\x20-\x7e\t\r\n]/.test(envelope)) return null;
    try {
      var verified = JSON.parse(bridge.verify(envelope));
      if (!verified || typeof verified.payload !== 'string' || !/^[a-f0-9]{64}$/.test(verified.sha256)) return null;
      return { body: JSON.parse(verified.payload), hash: verified.sha256 };
    } catch (err) { return null; }
  }

  function manifest(bridge, envelope) {
    var decoded = decode(bridge, envelope, INDEX_LIMIT);
    var body = decoded && decoded.body;
    return exact(body, ['kind', 'protocol', 'revision', 'bytes', 'sha256', 'notes']) &&
      body.kind === 'breachmoment-content-manifest' && body.protocol === PROTOCOL &&
      integer(body.revision, 1, MAX_REVISION) && integer(body.bytes, 1, PACK_LIMIT) &&
      typeof body.sha256 === 'string' && /^[a-f0-9]{64}$/.test(body.sha256) && plain(body.notes, 400) ? body : null;
  }

  function pack(bridge, envelope, archiveIds) {
    var decoded = decode(bridge, envelope, PACK_LIMIT);
    var body = decoded && decoded.body;
    if (!exact(body, ['kind', 'protocol', 'revision', 'archive', 'brief', 'weights']) ||
        body.kind !== 'breachmoment-content-pack' || body.protocol !== PROTOCOL ||
        !integer(body.revision, 1, MAX_REVISION) || !textMap(body.archive, archiveIds, 600) ||
        !textMap(body.brief, OBJECTIVES, 180) || !exact(body.weights, OBJECTIVES) ||
        !OBJECTIVES.every(function (key) { return integer(body.weights[key], 1, 20); })) return null;
    return { envelope: envelope, content: body, hash: decoded.hash };
  }

  function updater(bridge, storage, archiveIds) {
    var latest = null;
    var previous = null;
    var active = null;
    var offered = null;
    var busy = false;
    var configured = false;
    try { configured = !!(bridge && bridge.configured()); } catch (err) { /* offline */ }

    // A single localStorage replacement keeps selection and both verified packages together.
    try {
      var saved = storage && storage.getItem(KEY);
      if (saved && saved.length <= PACK_LIMIT * 4 + 256) {
        var record = JSON.parse(saved);
        latest = pack(bridge, record.latest, archiveIds);
        previous = pack(bridge, record.previous, archiveIds);
        if (latest && previous && latest.content.revision <= previous.content.revision) previous = null;
        if (!latest) { latest = previous; previous = null; }
        if (record.active !== 0) {
          active = previous && previous.content.revision === record.active ? previous : latest;
        }
      }
    } catch (err2) { /* built-in content remains available */ }

    function revision(entry) { return entry ? entry.content.revision : 0; }

    function store(next, older, selected) {
      try {
        storage.setItem(KEY, JSON.stringify({
          latest: next ? next.envelope : null,
          previous: older ? older.envelope : null,
          active: revision(selected)
        }));
      } catch (err) { return false; }
      latest = next;
      previous = older;
      active = selected;
      return true;
    }

    function request(kind, rev, done) {
      if (busy || !configured) { done(null); return; }
      try {
        // A request that exceeded the page deadline may have since completed.
        bridge.take();
        if (!bridge.start(kind, rev)) { done(null); return; }
      } catch (err) { done(null); return; }
      busy = true;
      var deadline = Date.now() + 45000;
      function poll() {
        var raw;
        var response;
        try {
          raw = bridge.take();
          if (raw) response = JSON.parse(raw);
        } catch (err) { raw = '{}'; }
        if (!raw && Date.now() < deadline) {
          setTimeout(poll, 125);
          return;
        }
        busy = false;
        done(response && response.ok && typeof response.text === 'string' ? response.text : null);
      }
      poll();
    }

    function check(done) {
      if (busy) { done('busy'); return; }
      offered = null;
      request('manifest', 0, function (envelope) {
        if (!envelope) { done('network'); return; }
        var info = manifest(bridge, envelope);
        if (!info) { done('invalid'); return; }
        if (info.revision <= revision(latest)) { done('current'); return; }
        offered = info;
        done('available');
      });
    }

    function download(done) {
      if (busy) { done('busy'); return; }
      var info = offered;
      if (!info) { done('invalid'); return; }
      request('pack', info.revision, function (envelope) {
        if (!envelope) { done('network'); return; }
        var candidate = envelope.length === info.bytes && pack(bridge, envelope, archiveIds);
        if (!candidate || candidate.content.revision !== info.revision || candidate.hash !== info.sha256 ||
            info.revision <= revision(latest)) { done('invalid'); return; }
        if (!store(candidate, latest, candidate)) { done('storage'); return; }
        offered = null;
        done('installed');
      });
    }

    function select(rev) {
      if (busy) return false;
      if (rev === 0) return store(latest, previous, null);
      if (latest && rev === revision(latest)) return store(latest, previous, latest);
      return !!previous && rev === revision(previous) && store(latest, previous, previous);
    }

    function status() {
      return { configured: configured, busy: busy, active: revision(active), latest: revision(latest),
        previous: revision(previous), offered: offered ? { revision: offered.revision, bytes: offered.bytes, notes: offered.notes } : null };
    }

    return { check: check, download: download, select: select, status: status,
      content: function () { return active ? active.content : BUILTIN; } };
  }

  var api = { updater: updater, KEY: KEY, verifyPack: pack, verifyManifest: manifest };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CQBContentUpdate = api;
})(typeof window !== 'undefined' ? window : globalThis);

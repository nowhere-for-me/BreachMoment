/* 破门时刻 · 战后作战回放（v3.9.0）
 *
 * 一局打完，战报顶部先放一段「战术终端复盘」：取四个高光瞬间，
 * 每帧 0.9 秒，共 3.6 秒，逐帧重画当时谁站在哪、焦点落在谁身上。
 *
 * 刻意不做「录像」：引擎是确定性的，真要重放得把整局再跑一遍，
 * 代价远大于收益。这里只画静态构图 + 扫描线 + 数据标注，
 * 观感是「事后调取记录」，与侦察仪基调一致。
 */
(function (root) {
  'use strict';

  var KIND = {
    engageDown: { lab: '击倒收容体', tone: 'hit', mark: '×' },
    downed:     { lab: '队员倒地',   tone: 'bad', mark: '!' },
    casualtyEvacuated: { lab: '伤员重伤撤出', tone: 'good', mark: '→' },
    casualtyLost: { lab: '伤员未能救回', tone: 'bad', mark: '!' },
    kia:        { lab: '队员阵亡',   tone: 'bad', mark: '!' },
    teamDown:   { lab: '小队失去行动能力', tone: 'bad', mark: '!' },
    sniper:     { lab: '狙击命中',   tone: 'hit', mark: '◎' },
    sniperShot: { lab: '狙击射击',   tone: 'hit', mark: '◎' },
    contain:    { lab: '完成收容',   tone: 'good', mark: '▣' },
    hostageSafe:{ lab: '人质获救',   tone: 'good', mark: '◇' },
    hvtDown:    { lab: '抓捕目标被击倒', tone: 'bad', mark: '!' },
    breach:     { lab: '破门突入',   tone: 'go',  mark: '⌐' },
    escapeDone: { lab: '撤离完成',   tone: 'good', mark: '→' }
  };

  function pad(n) { return n < 10 ? '0' + n : '' + n; }

  function fmt(t) {
    var s = Math.round(t || 0);
    return pad(Math.floor(s / 60)) + ':' + pad(s % 60);
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  /* 取景：包住全员 + 焦点，外扩 6 单位；画幅锁 16:9，回放卡不会忽胖忽瘦 */
  function frameOf(list, fx, fy) {
    var minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, n = 0;
    (list || []).forEach(function (c) {
      if (typeof c.x !== 'number' || typeof c.y !== 'number') return;
      if (c.x < minX) minX = c.x;
      if (c.x > maxX) maxX = c.x;
      if (c.y < minY) minY = c.y;
      if (c.y > maxY) maxY = c.y;
      n++;
    });
    if (!n) return { x: 0, y: 0, w: 100, h: 56 };
    if (typeof fx === 'number') {
      minX = Math.min(minX, fx); maxX = Math.max(maxX, fx);
      minY = Math.min(minY, fy); maxY = Math.max(maxY, fy);
    }
    var ASPECT = 16 / 9;
    /* 下限 40：取景太紧时连墙都进不来，观众看不出「这是哪个房间」。
       高光镜头至少要能看见一面墙和一条走廊。 */
    var w = Math.max(maxX - minX + 16, (maxY - minY + 13) * ASPECT, 52);
    var h = w / ASPECT;
    var cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
    return { x: cx - w / 2, y: cy - h / 2, w: w, h: h };
  }

  function unitSvg(c, isFocus, labPx) {
    var x = c.x, y = c.y;
    var lp = (labPx || 1.2).toFixed(2);
    if (c.s === 'op') {
      return '<g class="aar-u op' + (c.d ? ' down' : '') + (isFocus ? ' focus' : '') + '">' +
        '<circle class="aar-halo" cx="' + x + '" cy="' + y + '" r="2.1"/>' +
        '<circle class="aar-core" cx="' + x + '" cy="' + y + '" r="1.15"/>' +
        (c.l && isFocus ? '<text class="aar-lab" style="font-size:' + lp + 'px" x="' + x + '" y="' + (y - 2.35) +
          '" text-anchor="middle">' + esc(c.l) + '</text>' : '') +
        '</g>';
    }
    return '<g class="aar-u en' + (isFocus ? ' focus' : '') + '">' +
      '<polygon class="aar-core" points="' +
      x + ',' + (y - 1.3) + ' ' + (x + 1.3) + ',' + y + ' ' + x + ',' + (y + 1.3) + ' ' + (x - 1.3) + ',' + y + '"/>' +
      '</g>';
  }

  function frameSvg(h, mission) {
    var box = frameOf(h.cast, h.fx, h.fy);
    var vb = box.x.toFixed(1) + ' ' + box.y.toFixed(1) + ' ' + box.w.toFixed(1) + ' ' + box.h.toFixed(1);
    var out = '<svg class="aar-svg" viewBox="' + vb + '" preserveAspectRatio="xMidYMid slice">';
    out += '<defs>' +
      '<pattern id="aarGrid" width="6" height="6" patternUnits="userSpaceOnUse">' +
        '<path d="M6 0H0V6" fill="none" stroke="rgba(150,172,130,.13)" stroke-width="0.22"/>' +
      '</pattern></defs>';
    /* 楼层轮廓：有 layout 就画真墙，没有就画一个框 */
    var lay = null;
    try {
      var floors = (mission && mission.floors) || [];
      lay = (floors[h.f || 0] && floors[h.f || 0].layout) || (mission && mission.layout) || null;
    } catch (e) { lay = null; }

    /* 网格只铺在室内：铺满整张画布的话，屋内屋外一样亮，
       读者分不清这条线是墙还是背景格。 */
    var gr = (lay && lay.room) || box;
    out += '<rect x="' + gr.x + '" y="' + gr.y + '" width="' + gr.w + '" height="' + gr.h + '" fill="url(#aarGrid)"/>';

    if (lay && lay.room) {
      var r = lay.room;
      out += '<rect class="aar-room" x="' + r.x + '" y="' + r.y + '" width="' + r.w + '" height="' + r.h + '"/>';
      (lay.walls || []).forEach(function (w) {
        out += '<rect class="aar-wall" x="' + w.x + '" y="' + w.y + '" width="' + w.w + '" height="' + w.h + '"/>';
      });
    }

    /* 焦点锁定框：四角括号，收缩一圈 */
    if (typeof h.fx === 'number' && typeof h.fy === 'number') {
      var s = 3.4, k = 1.25;
      var x0 = h.fx - s, x1 = h.fx + s, y0 = h.fy - s, y1 = h.fy + s;
      out += '<path class="aar-lock" d="' +
        'M' + x0 + ',' + (y0 + k) + 'V' + y0 + 'H' + (x0 + k) +
        'M' + (x1 - k) + ',' + y0 + 'H' + x1 + 'V' + (y0 + k) +
        'M' + x1 + ',' + (y1 - k) + 'V' + y1 + 'H' + (x1 - k) +
        'M' + (x0 + k) + ',' + y1 + 'H' + x0 + 'V' + (y1 - k) + '"/>';
    }

    /* 单位：焦点最近的先画，保证它压在最上面 */
    var focusId = null, focusD = 1e9;
    if (typeof h.fx === 'number') {
      h.cast.forEach(function (c, i) {
        var d = Math.abs(c.x - h.fx) + Math.abs(c.y - h.fy);
        if (d < focusD) { focusD = d; focusId = i; }
      });
    }
    var labPx = Math.max(0.9, box.w * 0.030);
    h.cast.forEach(function (c, i) {
      if (i !== focusId) out += unitSvg(c, false, labPx);
    });
    if (focusId != null) out += unitSvg(h.cast[focusId], true, labPx);

    out += '</svg>';
    return out;
  }

  /**
   * 挂载回放卡。返回 true 表示确实渲染了（有高光数据）。
   * host: 容器元素；stats.highlights: engine 采集的四条；mission: 用于画墙。
   */
  function mount(host, stats, mission) {
    if (!host) return false;
    var list = (stats && stats.highlights) || [];
    if (!list.length) return false;

    var total = list.length;
    var idx = 0;
    var timer = null;

    var wrap = document.createElement('div');
    wrap.className = 'aar-film';
    wrap.innerHTML =
      '<div class="aar-head">' +
        '<span class="aar-kicker">TACTICAL REPLAY</span>' +
        '<span class="aar-title">作战回放</span>' +
        '<span class="aar-idx"><b>01</b>/' + pad(total) + '</span>' +
        '<button class="aar-skip" type="button">跳过</button>' +
      '</div>' +
      '<div class="aar-stage">' +
        '<div class="aar-view"></div>' +
        '<div class="aar-tag"></div>' +
        '<div class="aar-ticks"></div>' +
      '</div>';
    host.appendChild(wrap);

    var view = wrap.querySelector('.aar-view');
    var tag = wrap.querySelector('.aar-tag');
    var idxEl = wrap.querySelector('.aar-idx b');
    var ticksEl = wrap.querySelector('.aar-ticks');
    var skip = wrap.querySelector('.aar-skip');

    ticksEl.innerHTML = list.map(function (h, i) {
      return '<i data-i="' + i + '"' + (i === 0 ? ' class="on"' : '') + '></i>';
    }).join('');

    function paint(i) {
      var h = list[i];
      var meta = KIND[h.k] || { lab: h.k, tone: '', mark: '·' };
      view.innerHTML = frameSvg(h, mission);
      tag.className = 'aar-tag ' + meta.tone;
      tag.innerHTML =
        '<span class="at-mark">' + meta.mark + '</span>' +
        '<span class="at-lab">' + esc(meta.lab) + '</span>' +
        '<span class="at-t">' + fmt(h.t) + '</span>' +
        '<span class="at-n">' + esc((h.cast || []).filter(function (c) { return c.s === 'op'; }).length) +
          ' 人在场</span>';
      if (idxEl) idxEl.textContent = pad(i + 1);
      var ts = ticksEl.querySelectorAll('i');
      for (var k = 0; k < ts.length; k++) {
        ts[k].className = k <= i ? 'on' : '';
      }
    }

    function stop() {
      if (timer) { clearInterval(timer); timer = null; }
      wrap.classList.add('done');
      if (skip) skip.textContent = '重播';
    }

    function play() {
      idx = 0;
      wrap.classList.remove('done');
      if (skip) skip.textContent = '跳过';
      paint(0);
      if (timer) clearInterval(timer);
      timer = setInterval(function () {
        idx++;
        if (idx >= total) { stop(); return; }
        paint(idx);
      }, 900);
    }

    if (skip) {
      skip.addEventListener('click', function (e) {
        e.stopPropagation();
        if (timer) stop();
        else play();
      });
    }

    /* 减少动效偏好：直接停在最后一帧，不做逐帧推进 */
    var calm = false;
    try {
      calm = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    } catch (e) { calm = false; }
    if (calm) {
      paint(total - 1);
      wrap.classList.add('done');
      if (skip) skip.textContent = '重播';
    } else {
      play();
    }

    wrap.destroy = function () { if (timer) clearInterval(timer); };
    return true;
  }

  var api = { mount: mount, KIND: KIND };
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.CQBAar = api;
})(typeof window !== 'undefined' ? window : this);

/* 新手引导（v3.5.5）：分步高亮真实界面。
   本文件只负责「遮罩 + 挖洞 + 气泡 + 步骤推进」，
   讲什么、切哪一屏、替玩家按哪个按钮，全部由 app.js 通过 define() 注入。
   这样引导层不反向依赖业务状态，也能被测试脚本单独驱动。 */
(function (root) {
  'use strict';

  var steps = [];
  var plan = [];
  var idx = -1;
  var running = false;
  var ui = null;
  var waitTimer = null;
  var scrollRaf = 0;
  var onFinish = null;

  function el(tag, cls) {
    var d = document.createElement(tag);
    if (cls) d.className = cls;
    return d;
  }

  function ensureUI() {
    if (ui) return ui;
    var r = el('div', 'tour-root');
    r.setAttribute('role', 'dialog');
    r.setAttribute('aria-modal', 'true');
    r.setAttribute('aria-label', '新手引导');
    var hole = el('div', 'tour-hole');
    var b = el('div', 'tour-bubble');
    b.innerHTML =
      '<div class="tb-head">' +
        '<span class="tb-count"></span>' +
        '<button class="tb-skip" type="button">跳过</button>' +
      '</div>' +
      '<h4 class="tb-title"></h4>' +
      '<p class="tb-body"></p>' +
      '<div class="tb-foot">' +
        '<button class="tb-prev" type="button">上一步</button>' +
        '<span class="tb-gap"></span>' +
        '<button class="tb-next" type="button">下一步</button>' +
      '</div>';
    r.appendChild(hole);
    r.appendChild(b);
    document.body.appendChild(r);

    ui = {
      root: r,
      hole: hole,
      bubble: b,
      count: b.querySelector('.tb-count'),
      title: b.querySelector('.tb-title'),
      body: b.querySelector('.tb-body'),
      prev: b.querySelector('.tb-prev'),
      next: b.querySelector('.tb-next'),
      skip: b.querySelector('.tb-skip')
    };

    ui.next.addEventListener('click', function () { stepForward(); });
    ui.prev.addEventListener('click', function () { stepBack(); });
    ui.skip.addEventListener('click', function () { finish(false); });
    return ui;
  }

  function resolveTarget(s) {
    var t = s.target;
    if (!t) return null;
    if (typeof t === 'function') {
      try { return t(); } catch (e) { return null; }
    }
    var list = String(t).split(',');
    for (var i = 0; i < list.length; i++) {
      var n = document.querySelector(list[i].replace(/^\s+|\s+$/g, ''));
      if (n) return n;
    }
    return null;
  }

  function viewport() {
    return {
      w: window.innerWidth || document.documentElement.clientWidth || 360,
      h: window.innerHeight || document.documentElement.clientHeight || 640
    };
  }

  /* 候选摆放顺序：能给数组，逐个试，第一个放得下的胜出 */
  function pickSide(s, rect, bw, bh, vw, vh) {
    var wish = s.side;
    if (!wish) wish = ['down', 'up'];
    if (typeof wish === 'string') wish = [wish];
    if (s.dock) return 'none';
    if (!rect) return 'none';
    var m = 14;
    for (var i = 0; i < wish.length; i++) {
      var side = wish[i];
      if (side === 'down' && rect.bottom + m + bh <= vh - 8) return 'down';
      if (side === 'up' && rect.top - m - bh >= 8) return 'up';
      if (side === 'left' && rect.left - m - bw >= 8) return 'left';
      if (side === 'right' && rect.right + m + bw <= vw - 8) return 'right';
      if (side === 'none' || side === 'center') return 'none';
    }
    /* 都不合适：按剩余空间挑最大的那一侧 */
    var space = {
      down: vh - rect.bottom - m,
      up: rect.top - m,
      left: rect.left - m,
      right: vw - rect.right - m
    };
    var best = 'down', bestV = -1e9;
    ['down', 'up', 'left', 'right'].forEach(function (k) {
      var need = (k === 'down' || k === 'up') ? bh : bw;
      var v = space[k] - need;
      if (v > bestV) { bestV = v; best = k; }
    });
    return best;
  }

  function place() {
    if (!running || !ui) return;
    var s = plan[idx];
    if (!s) return;
    var vp = viewport();
    var pad = typeof s.pad === 'number' ? s.pad : 8;
    var t = s.target ? resolveTarget(s) : null;
    var rect = null;
    if (t && t.getBoundingClientRect) {
      var r = t.getBoundingClientRect();
      if (r.width > 2 && r.height > 2) rect = r;
    }

    var b = ui.bubble;
    b.style.visibility = 'hidden';
    b.style.left = '0px';
    b.style.top = '0px';
    b.style.setProperty('--ax', '28px');
    /* wide：通栏条，用在「需要玩家自己点」的步骤——顶部一条把 modal 标题盖掉，
       候选卡完整露出来，比一个浮在中间的方块少挡一半操作区 */
    if (s.wide) {
      b.style.width = Math.max(240, vp.w - 20) + 'px';
      b.style.maxWidth = 'none';
    } else {
      b.style.width = 'auto';
      b.style.maxWidth = Math.min(s.width || 330, vp.w - 24) + 'px';
    }
    var bw = b.offsetWidth || 280;
    var bh = b.offsetHeight || 150;

    /* 高亮框 */
    if (rect && !s.noHole) {
      var x1 = Math.max(2, rect.left - pad);
      var y1 = Math.max(2, rect.top - pad);
      var x2 = Math.min(vp.w - 2, rect.right + pad);
      var y2 = Math.min(vp.h - 2, rect.bottom + pad);
      ui.hole.style.display = 'block';
      ui.hole.style.left = Math.round(x1) + 'px';
      ui.hole.style.top = Math.round(y1) + 'px';
      ui.hole.style.width = Math.round(x2 - x1) + 'px';
      ui.hole.style.height = Math.round(y2 - y1) + 'px';
    } else {
      ui.hole.style.display = 'none';
    }

    var side = pickSide(s, rect, bw, bh, vp.w, vp.h);
    var left, top;
    var margin = 14;

    if (s.dock) {
      left = Math.round((vp.w - bw) / 2);
      if (s.dock === 'top') {
        top = s.wide ? 10 : Math.round(Math.max(10, vp.h * 0.06));
      } else {
        top = Math.round(vp.h - bh - Math.max(14, vp.h * 0.04));
      }
    } else if (!rect) {
      left = Math.round((vp.w - bw) / 2);
      top = Math.round((vp.h - bh) / 2);
    } else if (side === 'down' || side === 'up') {
      left = Math.round(rect.left + rect.width / 2 - bw / 2);
      top = side === 'down'
        ? Math.round(rect.bottom + margin)
        : Math.round(rect.top - bh - margin);
    } else {
      top = Math.round(rect.top + rect.height / 2 - bh / 2);
      left = side === 'left'
        ? Math.round(rect.left - bw - margin)
        : Math.round(rect.right + margin);
    }

    /* 兜底夹到视口内，宁可贴边也不出屏 */
    if (left < 10) left = 10;
    if (left + bw > vp.w - 10) left = Math.max(10, vp.w - bw - 10);
    if (top < 10) top = 10;
    if (top + bh > vp.h - 10) top = Math.max(10, vp.h - bh - 10);

    if (rect) {
      var ax = rect.left + rect.width / 2 - left;
      ax = Math.max(20, Math.min(bw - 20, ax));
      b.style.setProperty('--ax', Math.round(ax) + 'px');
    }

    b.style.left = left + 'px';
    b.style.top = top + 'px';
    b.setAttribute('data-side', side);
    b.style.visibility = 'visible';
    b.classList.add('in');
    if (s.reserveTop) {
      document.documentElement.style.setProperty('--tour-top-clearance', (top + bh + 8) + 'px');
    } else {
      document.documentElement.style.removeProperty('--tour-top-clearance');
    }
  }

  function paint(s) {
    ensureUI();
    ui.count.textContent = (idx + 1) + ' / ' + plan.length;
    ui.title.textContent = s.title || '';
    ui.body.innerHTML = s.body || '';
    ui.prev.disabled = idx <= 0;
    ui.prev.style.visibility = idx <= 0 ? 'hidden' : 'visible';
    ui.next.textContent = s.nextLabel || (idx === plan.length - 1 ? '完成' : '下一步');
    ui.next.hidden = !!s.requireReady;
    ui.root.classList.toggle('pass', !!s.pass);
    ui.bubble.classList.toggle('wide', !!s.wide);
    ui.bubble.classList.remove('in');
  }

  function clearWait() {
    if (waitTimer) { clearInterval(waitTimer); waitTimer = null; }
  }

  function afterEnter(s) {
    if (!running || plan[idx] !== s) return;
    place();
    if (s.waitFor) {
      waitTimer = setInterval(function () {
        if (!running || plan[idx] !== s) { clearWait(); return; }
        var ok = false;
        try { ok = !!s.waitFor(); } catch (e) { ok = false; }
        if (!ok) return;
        clearWait();
        stepForward();
      }, 280);
    }
  }

  function go(i) {
    if (!running) return;
    clearWait();
    if (i >= plan.length) { finish(true); return; }
    if (i < 0) i = 0;
    idx = i;
    var s = plan[idx];
    paint(s);
    if (s.enter) {
      var called = false;
      var done = function () {
        if (called) return;
        called = true;
        afterEnter(s);
      };
      try { s.enter(done); } catch (e) { done(); }
      /* enter 里如果只是切屏/开弹层，DOM 已就绪；留一点余量给过渡动画 */
      setTimeout(done, 460);
    } else {
      afterEnter(s);
    }
  }

  function stepForward() {
    if (!running) return;
    var s = plan[idx];
    if (s && s.requireReady && !s.waitFor()) return;
    if (s && s.nextDo) {
      try { s.nextDo(); } catch (e) { /* 动作失败也要能继续往前 */ }
    }
    go(idx + 1);
  }

  function stepBack() {
    if (!running) return;
    var s = plan[idx];
    if (s && s.backDo) {
      try { s.backDo(); } catch (e) { /* ignore */ }
    }
    go(idx - 1);
  }

  function finish(completed) {
    if (!running) return;
    running = false;
    clearWait();
    document.documentElement.style.removeProperty('--tour-top-clearance');
    if (scrollRaf) { cancelAnimationFrame(scrollRaf); scrollRaf = 0; }
    if (ui && ui.root && ui.root.parentNode) ui.root.parentNode.removeChild(ui.root);
    ui = null;
    plan = [];
    idx = -1;
    if (onFinish) {
      var f = onFinish;
      onFinish = null;
      f(!!completed);
    }
  }

  function onScroll() {
    if (!running || scrollRaf) return;
    scrollRaf = requestAnimationFrame(function () {
      scrollRaf = 0;
      place();
    });
  }

  function onResize() {
    if (running) place();
  }

  function onKey(e) {
    if (!running) return;
    if (e.key === 'Escape') { finish(false); return; }
    if (e.key === 'ArrowRight' || e.key === 'Enter') { stepForward(); return; }
    if (e.key === 'ArrowLeft') { stepBack(); }
  }

  root.CQBTour = {
    define: function (list) {
      steps = Array.isArray(list) ? list.slice() : [];
      return root.CQBTour;
    },
    start: function (opts) {
      if (!steps.length) return false;
      opts = opts || {};
      if (running) finish(false);
      onFinish = typeof opts.onFinish === 'function' ? opts.onFinish : null;
      /* show() 为假的步骤直接不进本轮：例如已经招募过，就别再讲招募 */
      plan = steps.filter(function (s) {
        if (typeof s.show !== 'function') return true;
        try { return !!s.show(); } catch (e) { return false; }
      });
      if (!plan.length) { if (onFinish) onFinish(true); return false; }
      running = true;
      ensureUI();
      document.addEventListener('keydown', onKey);
      document.addEventListener('scroll', onScroll, true);
      window.addEventListener('resize', onResize);
      go(0);
      return true;
    },
    stop: function () { finish(false); },
    next: function () { stepForward(); },
    prev: function () { stepBack(); },
    refresh: function () { if (running) place(); },
    active: function () { return running; },
    index: function () { return idx; },
    total: function () { return plan.length; }
  };
})(window);

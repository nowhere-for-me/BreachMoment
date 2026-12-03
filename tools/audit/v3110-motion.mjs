/**
 * v3.11.0 界面动效验证：计划下达 / 层间转场 / 战报错峰 / 屏幕方向。
 * 全部走真实点击路径，不直接改类名——验证的是「接线」不是「样式存在」。
 * 另测一条 reduce-motion 路径：开系统减动效后必须跳过下达序列直接开打。
 */
import puppeteer from 'puppeteer-core';
import fs from 'fs';
import { PAGE_URL, LAUNCH } from '../lib/target.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const meta = fs.readFileSync('/tmp/meta.json', 'utf8');

let pass = 0, fail = 0;
const ok = (cond, label, extra) => {
  if (cond) { pass++; console.log('  ✓ ' + label); }
  else { fail++; console.log('  ✗ ' + label + (extra !== undefined ? '  → ' + JSON.stringify(extra) : '')); }
};

const browser = await puppeteer.launch(LAUNCH);

async function boot(opts) {
  const page = await browser.newPage();
  await page.setViewport({ width: 460, height: 920, deviceScaleFactor: 2 });
  const errs = [];
  page.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
  if (opts && opts.reduce) {
    await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  }
  await page.goto(PAGE_URL, { waitUntil: 'load' });
  await page.evaluate((m) => { localStorage.clear(); localStorage.setItem('breachMoment.meta.v1', m); }, meta);
  await page.reload({ waitUntil: 'load' });
  await sleep(700);
  return { page, errs };
}

const click = async (page, sel, wait) => {
  const hit = await page.evaluate((s) => {
    const e = document.querySelector(s);
    if (e) { e.click(); return true; }
    return false;
  }, sel);
  await sleep(wait === undefined ? 320 : wait);
  return hit;
};

/** 从落地页走到计划屏 */
async function toPlan(page) {
  await click(page, '#btn-start-action');
  await page.evaluate(() => { const b = document.querySelector('.tb-skip'); if (b) b.click(); });
  await sleep(300);
  await click(page, '[data-difficulty="standard"]', 380);
  for (const sel of ['#btn-deploy', '#btn-go', '#btn-launch', '.btn-go']) {
    if (await click(page, sel, 700)) break;
  }
  await sleep(500);
}

/* ============ 甲、计划下达序列 ============ */
{
  console.log('\n[1] 计划下达序列');
  const { page, errs } = await boot();
  await toPlan(page);
  const scrNow = await page.evaluate(() =>
    [...document.querySelectorAll('.screen')]
      .filter((e) => e.classList.contains('active')).map((e) => e.id)[0] || '');
  ok(scrNow === 'screen-plan', '进入计划屏', scrNow);

  /* 在页面内采样：点击那一刻起，每帧记录确认到的区块数 */
  await page.evaluate(() => {
    window.__s = [];
    const t0 = performance.now();
    const host = document.querySelector('#plan-body');
    const btn = document.querySelector('#btn-plan-go');
    const tick = () => {
      window.__s.push({
        t: Math.round(performance.now() - t0),
        n: document.querySelectorAll('.pc-order-ok').length,
        done: !!(host && host.classList.contains('pc-order-done')),
        btn: btn ? btn.textContent : '',
        scr: [...document.querySelectorAll('.screen')].filter((e) => e.classList.contains('active')).map((e) => e.id)[0] || ''
      });
      if (performance.now() - t0 < 1100) requestAnimationFrame(tick);
    };
    if (btn) btn.click();
    requestAnimationFrame(tick);
  });
  await sleep(1300);

  const s = await page.evaluate(() => window.__s);
  const total = await page.evaluate(() => document.querySelectorAll('.pc-row').length);
  const maxN = Math.max(...s.map((x) => x.n));
  const sawBtn = s.some((x) => x.btn.indexOf('下达中') >= 0);
  const sawDone = s.some((x) => x.done);
  const wentTac = s.some((x) => x.scr === 'screen-tac');
  const tTac = (s.find((x) => x.scr === 'screen-tac') || {}).t;

  ok(total >= 8, '计划屏有 ' + total + ' 条可确认决策', total);
  ok(maxN === total, '全部决策逐条点亮（' + maxN + '/' + total + '）', maxN);
  ok(sawBtn, '按钮进入「下达中…」态');
  ok(sawDone, '出现整屏收束态');
  ok(wentTac, '下达完成后进入战术屏');
  ok(tTac > 300 && tTac < 900, '下达总时长落在 300~900ms（实测 ' + tTac + 'ms）', tTac);
  /* 逐条而不是一次性全亮：中途某一帧必须出现 1~total-1 */
  ok(s.some((x) => x.n > 0 && x.n < total), '存在只亮了部分行的中间帧（确认是逐条）');
  ok(errs.length === 0, '无 JS 错误', errs.slice(0, 2));
  if (errs.length) console.log(errs.slice(0, 3).join('\n'));
  await page.close();
}

/* ============ 乙、层间转场 ============ */
{
  console.log('\n[2] 层间转场');
  const { page, errs } = await boot();
  await toPlan(page);
  await click(page, '#btn-plan-go', 1400);

  const multi = await page.evaluate(() => document.querySelectorAll('.tac-floor-btn').length);
  ok(multi >= 2, '本局是多层任务（' + multi + ' 层）', multi);

  if (multi >= 2) {
    /* 点第 2 层按钮：走的就是 floorChange → setViewFloor 同一条路径 */
    await page.evaluate(() => {
      const btns = document.querySelectorAll('.tac-floor-btn');
      btns[1].click();
    });
    /* 楼层号文字由 renderTacBar 在下一个 rAF 里写，必须等一帧才读得到 */
    await sleep(120);
    const r = await page.evaluate(() => {
      const g = document.querySelector('.tac-floor[data-floor="1"]');
      const fe = document.querySelector('#tac-floor');
      return {
        cls: g ? g.getAttribute('class') : '',
        anim: g ? getComputedStyle(g).animationName : '',
        dur: g ? getComputedStyle(g).animationDuration : '',
        flip: fe ? fe.getAttribute('class') : '',
        flipAnim: fe ? getComputedStyle(fe).animationName : '',
        label: fe ? fe.textContent : ''
      };
    });
    ok(/floor-enter/.test(r.cls), '新楼层 group 挂上 floor-enter', r.cls);
    ok(r.anim === 'floorEnter', 'CSS 动画已生效（animationName=' + r.anim + '）', r.anim);
    ok(r.dur === '0.3s', '时长 0.3s（克制口径）', r.dur);
    ok(/flip/.test(r.flip), '楼层号触发翻牌', r.flip);
    ok(r.flipAnim === 'floorFlipNo', '楼层号动画已生效（' + r.flipAnim + '）', r.flipAnim);

    /* 回到第 1 层也必须重播，不能因为类名还在就哑掉 */
    await sleep(420);
    await page.evaluate(() => {
      const btns = document.querySelectorAll('.tac-floor-btn');
      btns[0].click();
    });
    await sleep(120);
    const r2 = await page.evaluate(() => {
      const g = document.querySelector('.tac-floor[data-floor="0"]');
      return { cls: g ? g.getAttribute('class') : '', anim: g ? getComputedStyle(g).animationName : '' };
    });
    ok(/floor-enter/.test(r2.cls) && r2.anim === 'floorEnter', '切回第 1 层重播（未被类名残留吃掉）', r2);
  }
  ok(errs.length === 0, '无 JS 错误', errs.slice(0, 2));
  await page.close();
}

/* ============ 丙、战报错峰入场 ============ */
{
  console.log('\n[3] 战报错峰入场');
  const { page, errs } = await boot();
  await toPlan(page);
  await click(page, '#btn-plan-go', 1200);

  /* 快进钩子：同步跑完整局，直接落到战报 */
  const hasHook = await page.evaluate(() => !!(window.CQB_RT && window.CQB_RT.finishAll));
  ok(hasHook, '快进钩子可用');

  await page.evaluate(() => { if (window.CQB_RT) window.CQB_RT.finishAll(); });
  await sleep(700);
  /* 战斗结束不会自动跳战报，只亮出「查看战报」按钮 */
  const toReport = await page.evaluate(() => {
    const b = document.querySelector('#btn-to-report');
    if (b && !b.classList.contains('hidden')) { b.click(); return true; }
    return false;
  });
  ok(toReport, '结束后亮出并点击「查看战报」');
  await sleep(700);

  const d = await page.evaluate(() => {
    const scr = [...document.querySelectorAll('.screen')]
      .filter((e) => e.classList.contains('active')).map((e) => e.id)[0] || '';
    const els = [...document.querySelectorAll('#debrief-body .aar-in')];
    const info = els.map((e) => ({
      cls: e.className,
      i: getComputedStyle(e).getPropertyValue('--i').trim(),
      delay: getComputedStyle(e).animationDelay,
      name: getComputedStyle(e).animationName
    }));
    return { scr, n: els.length, info };
  });

  ok(d.scr === 'screen-debrief', '落到战报屏', d.scr);
  ok(d.n >= 5, '错峰元素数量 ' + d.n + '（结果卡 + 回放槽 + 页签 + 内容块）', d.n);
  ok(d.info.every((x) => x.name === 'aarIn'), '全部挂着 aarIn 动画', d.info.map((x) => x.name));
  const delays = d.info.map((x) => parseFloat(x.delay) * 1000);
  const increasing = delays.every((v, i) => i === 0 || v > delays[i - 1]);
  ok(increasing, '延迟严格递增（' + delays.join('/') + 'ms）', delays);
  ok(delays[delays.length - 1] <= 400, '末块延迟不超过 400ms（不拖读报告）', delays[delays.length - 1]);

  /* 切页签重渲染后不应该再播一次 */
  await page.evaluate(() => {
    const t = document.querySelector('[data-debrief-tab="roster"]');
    if (t) t.click();
  });
  await sleep(500);
  const after = await page.evaluate(() => document.querySelectorAll('#debrief-body .aar-in').length);
  ok(after === 0, '切页签后不重播（aar-in 数量归零）', after);

  ok(errs.length === 0, '无 JS 错误', errs.slice(0, 2));
  await page.close();
}

/* ============ 丁、屏幕方向感 ============ */
{
  console.log('\n[4] 屏幕转场方向');
  const { page, errs } = await boot();
  const navOf = () => page.evaluate(() => document.body.getAttribute('data-nav'));

  await click(page, '#btn-start-action', 600);
  ok(await navOf() === 'fwd', '落地页 → 大厅 为前进');
  await page.evaluate(() => { const b = document.querySelector('.tb-skip'); if (b) b.click(); });
  await sleep(300);

  /* 进独立页再返回，方向应该反过来 */
  const opened = await page.evaluate(() => {
    const b = document.querySelector('[data-open-roster]') || document.querySelector('#btn-roster');
    if (b) { b.click(); return true; }
    return false;
  });
  await sleep(500);
  let navNow = await navOf();
  ok(!opened || navNow === 'fwd', '大厅 → 角色池 为前进（' + navNow + '）', navNow);

  const back = await page.evaluate(() => {
    const b = document.querySelector('[data-overlay-back]');
    if (b) { b.click(); return true; }
    return false;
  });
  await sleep(500);
  navNow = await navOf();
  ok(!back || navNow === 'back', '角色池 → 大厅 为后退（' + navNow + '）', navNow);

  /* 入场动画确实挂在 active 屏上 */
  const anim = await page.evaluate(() => {
    const el = [...document.querySelectorAll('.screen')].filter((e) => e.classList.contains('active'))[0];
    return el ? getComputedStyle(el).animationName : '';
  });
  ok(anim === 'screenIn', '当前屏跑 screenIn（' + anim + '）', anim);
  ok(errs.length === 0, '无 JS 错误', errs.slice(0, 2));
  await page.close();
}

/* ============ 戊、reduce-motion 必须跳过 ============ */
{
  console.log('\n[5] 系统减动效路径');
  const { page, errs } = await boot({ reduce: true });
  await toPlan(page);

  const t0 = Date.now();
  await page.evaluate(() => { const b = document.querySelector('#btn-plan-go'); if (b) b.click(); });
  await sleep(120);

  const st = await page.evaluate(() => ({
    scr: [...document.querySelectorAll('.screen')].filter((e) => e.classList.contains('active')).map((e) => e.id)[0] || '',
    n: document.querySelectorAll('.pc-order-ok').length,
    btn: (document.querySelector('#btn-plan-go') || {}).textContent
  }));
  const dt = Date.now() - t0;

  ok(st.scr === 'screen-tac', '减动效下 120ms 内直接进战场（未播下达序列）', st);
  ok(st.n === 0, '未挂任何确认态类名', st.n);
  ok(st.btn === '执行计划', '按钮文案未被改成下达中', st.btn);
  ok(errs.length === 0, '无 JS 错误', errs.slice(0, 2));
  await page.close();
}

console.log('\n合计 ' + (pass + fail) + ' 项：' + pass + ' 通过 / ' + fail + ' 失败');
await browser.close();
process.exit(fail ? 1 : 0);

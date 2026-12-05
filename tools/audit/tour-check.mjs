/* v3.5.5 新手引导验收：
   1) 新档首次进入自动弹出，第 1 步指向「开始行动」
   2) 九步全部走完：招募 / 难度两步可点穿透，战斗步自动暂停
   3) 高亮框与目标元素对齐（误差 ≤ 3px）
   4) 结束后写 tourDone，二次进入不再自动弹
   5) 手册「重看新手引导」可重放
   用法：node tools/audit/tour-check.mjs [--shots] */
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';

const SHOTS = process.argv.includes('--shots');
const OUT = '/tmp/v355';
if (SHOTS) fs.mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const URL = process.env.BM_URL || 'http://127.0.0.1:8131/index.html';
let pass = 0, fail = 0;
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  PASS ' + label); }
  else { fail++; console.log('  FAIL ' + label + (extra ? ' → ' + extra : '')); }
}

const browser = await puppeteer.launch({
  executablePath: process.env.BM_CHROMIUM || '/usr/bin/google-chrome',
  headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu']
});

async function freshPage(vp) {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  await page.setViewport({ width: vp.w, height: vp.h, deviceScaleFactor: 2, isMobile: vp.w < 600, hasTouch: vp.w < 600 });
  await page.goto(URL, { waitUntil: 'load' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'load' });
  await sleep(1100);
  return page;
}

async function tourState(page) {
  return page.evaluate(() => {
    const root = document.querySelector('.tour-root');
    const b = document.querySelector('.tour-bubble');
    const hole = document.querySelector('.tour-hole');
    const title = document.querySelector('.tb-title');
    const body = document.querySelector('.tb-body');
    const count = document.querySelector('.tb-count');
    const next = document.querySelector('.tb-next');
    if (!root) return { on: false };
    const hr = hole && hole.style.display !== 'none' ? hole.getBoundingClientRect() : null;
    return {
      on: true,
      pass: root.classList.contains('pass'),
      title: title ? title.textContent.trim() : '',
      body: body ? body.textContent.trim().slice(0, 40) : '',
      count: count ? count.textContent.trim() : '',
      next: next ? next.textContent.trim() : '',
      hole: hr ? { left: hr.left, top: hr.top, w: hr.width, h: hr.height } : null,
      screen: document.body.getAttribute('data-screen'),
      paused: !!(window.__bmProbe && window.__bmProbe.paused)
    };
  });
}

/* 高亮框应覆盖目标（允许每边 3px 误差） */
async function holeCovers(page, selector, label) {
  const r = await page.evaluate((sel) => {
    const t = document.querySelector(sel);
    const hole = document.querySelector('.tour-hole');
    if (!t || !hole || hole.style.display === 'none') return null;
    const a = t.getBoundingClientRect();
    const b = hole.getBoundingClientRect();
    return { t: { l: a.left, t: a.top, r: a.right, b: a.bottom }, h: { l: b.left, t: b.top, r: b.right, b: b.bottom } };
  }, selector);
  if (!r) { ok(false, label + ' 高亮框存在'); return; }
  const okBox = r.h.l <= r.t.l + 3 && r.h.t <= r.t.t + 3 && r.h.r >= r.t.r - 3 && r.h.b >= r.t.b - 3;
  ok(okBox, label + ' 高亮框覆盖目标', JSON.stringify(r));
}

for (const vp of [{ tag: 'land', w: 915, h: 412 }, { tag: 'small-land', w: 568, h: 320 }]) {
  console.log('\n=== ' + vp.tag + ' ' + vp.w + 'x' + vp.h + ' ===');
  const page = await freshPage(vp);

  /* 1. 自动弹出 */
  let st = await tourState(page);
  ok(st.on, '新档首次进入自动弹出引导');
  ok(/^1 \//.test(st.count), '计数从 1 开始', st.count);
  ok(/一次行动/.test(st.title), '第 1 步标题正确', st.title);
  ok(st.screen === 'landing', '第 1 步在落地页', st.screen);
  await holeCovers(page, '#btn-start-action', '第 1 步');
  if (SHOTS && vp.tag === 'land') await page.screenshot({ path: OUT + '/tour-1-start.png' });

  /* 2. 下一步 → 初始招募 */
  await page.evaluate(() => document.querySelector('.tb-next').click());
  await sleep(900);
  st = await tourState(page);
  ok(/先挑 4 名干员/.test(st.title), '第 2 步是初始招募', st.title);
  ok(st.pass === true, '招募步开启穿透（可点候选卡）');
  const recruit = '#modal-root.open .recruit-list';
  const initialCount = await page.$$eval(`${recruit} [data-recruit-candidate]`, buttons => buttons.length);
  ok(initialCount === 0, '首次招募等待玩家揭晓');

  /* 3. 用真实点击检验提示条没有挡住窄横屏操作。 */
  for (let i = 0; i < 4; i++) {
    await page.locator(`${recruit} [data-reveal-batch]`).setTimeout(3000).click();
    const candidate = `${recruit} [data-recruit-candidate]:not(:disabled)`;
    await page.waitForSelector(candidate, { visible: true, timeout: 3000 });
    const count = await page.$$eval(candidate, buttons => buttons.length);
    ok(count === 3, `第 ${i + 1} 批揭晓 3 名候选`, String(count));
    if (SHOTS && i === 0) await page.screenshot({ path: OUT + '/tour-2-recruit-' + vp.tag + '.png' });
    const [first] = await page.$$(candidate);
    await first.click();
    const confirm = `${recruit} [data-recruit-confirm]:not(:disabled)`;
    await page.locator(confirm).setTimeout(3000).click();
  }
  await sleep(900);
  st = await tourState(page);
  ok(/难度/.test(st.title), '招募完成后自动进入难度步', st.title);
  ok(st.pass === true, '难度步开启穿透');
  const diffCount = await page.evaluate(() => document.querySelectorAll('[data-difficulty]').length);
  ok(diffCount >= 3, '难度卡片齐全', String(diffCount));
  if (SHOTS) await page.screenshot({ path: OUT + '/tour-3-diff-' + vp.tag + '.png' });

  /* 4. 选标准难度 → 大厅 */
  await page.evaluate(() => {
    const cards = [...document.querySelectorAll('[data-difficulty]')];
    const std = cards.find((c) => /标准/.test(c.textContent)) || cards[0];
    std.click();
  });
  await sleep(1200);
  st = await tourState(page);
  ok(st.screen === 'home', '选完难度进入大厅', st.screen);
  ok(/情报卡/.test(st.title), '第 4 步讲情报卡与出击', st.title);
  await holeCovers(page, '#btn-deploy', '第 4 步');
  if (SHOTS) await page.screenshot({ path: OUT + '/tour-4-lobby-' + vp.tag + '.png' });

  /* 5. 下一步打开队伍页，依次确认战前整备 */
  await page.evaluate(() => document.querySelector('.tb-next').click());
  await sleep(2400);
  st = await tourState(page);
  ok(st.screen === 'plan' && !!await page.$('[data-prep-step="0"][aria-current="step"]'), '准备出击打开队伍页', st.screen);
  ok(/确认出击/.test(st.title), '第 5 步讲确认出击', st.title);
  for (let step = 0; step < 3; step++) {
    await page.locator('#screen-plan.active #btn-plan-go').setTimeout(8000).click();
  }
  if (SHOTS) await page.screenshot({ path: OUT + '/tour-5-plan-' + vp.tag + '.png' });

  /* 6. 确认出击后自动进入观战指引 */
  const launch = page.locator('#screen-plan.active [data-prep-launch]').setTimeout(8000);
  const risk = await page.$('#screen-plan.active [data-prep-risk]');
  if (risk) await risk.click();
  await launch.click();
  await sleep(2800);
  st = await tourState(page);
  ok(st.screen === 'tac', '执行计划后进入战术屏', st.screen);
  ok(/暂停/.test(st.title), '第 6 步讲暂停', st.title);
  const paused = await page.evaluate(() => {
    const b = document.querySelector('#btn-pause');
    return b ? b.textContent.trim() === '继续' : null;
  });
  ok(paused === true, '战斗已自动暂停', String(paused));
  await holeCovers(page, '#btn-pause', '第 6 步');
  await page.evaluate(() => window.CQBTour && window.CQBTour.refresh());
  await sleep(200);
  if (SHOTS) await page.screenshot({ path: OUT + '/tour-6-pause-' + vp.tag + '.png' });

  /* 7. 计划执行条（v3.10.0：原来的「四行指令」换成了只读进度条） */
  await page.evaluate(() => document.querySelector('.tb-next').click());
  await sleep(800);
  st = await tourState(page);
  ok(/执行进度/.test(st.title), '第 7 步讲计划执行条', st.title);
  await holeCovers(page, '#tac-planbar', '第 7 步');
  if (SHOTS) await page.screenshot({ path: OUT + '/tour-7-planbar-' + vp.tag + '.png' });

  /* 8. 头顶意图 */
  await page.evaluate(() => document.querySelector('.tb-next').click());
  await sleep(700);
  st = await tourState(page);
  ok(/意图/.test(st.title), '第 8 步讲头顶意图', st.title);
  const intents = await page.evaluate(() => [...document.querySelectorAll('.tac-intent')].map((e) => e.textContent.trim()));
  ok(intents.length >= 1, '第 8 步时头顶确有意图标签', JSON.stringify(intents));
  if (SHOTS) await page.screenshot({ path: OUT + '/tour-8-intent-' + vp.tag + '.png' });

  /* 9. 收尾 → 恢复战斗 */
  await page.evaluate(() => document.querySelector('.tb-next').click());
  await sleep(500);
  st = await tourState(page);
  ok(/接下来交给你/.test(st.title), '第 9 步是收尾', st.title);
  ok(st.next === '开始战斗', '末步按钮文案正确', st.next);
  if (SHOTS) await page.screenshot({ path: OUT + '/tour-9-end-' + vp.tag + '.png' });
  await page.evaluate(() => document.querySelector('.tb-next').click());
  await sleep(600);
  st = await tourState(page);
  ok(!st.on, '点完好引导关闭');
  const resumed = await page.evaluate(() => {
    const b = document.querySelector('#btn-pause');
    return b ? b.textContent.trim() !== '继续' : null;
  });
  ok(resumed === true, '结束后战斗恢复（按钮回到「暂停」）', String(resumed));

  /* 9. 已看过：刷新不再自动弹 */
  await page.reload({ waitUntil: 'load' });
  await sleep(1300);
  st = await tourState(page);
  ok(!st.on, '二次进入不再自动弹');
  const done = await page.evaluate(() => {
    const raw = localStorage.getItem('breachMoment.settings.v1');
    return raw ? JSON.parse(raw).tourDone : null;
  });
  ok(done === true, 'tourDone 已落盘', String(done));

  await page.close();
}

/* 10. 手册重看入口（横屏一次） */
{
  console.log('\n=== 重看入口 ===');
  const page = await freshPage({ w: 915, h: 412 });
  await page.evaluate(() => { const b = document.querySelector('#btn-help'); if (b) b.click(); });
  await sleep(600);
  const hasBtn = await page.evaluate(() => !!document.querySelector('[data-start-tour]'));
  ok(hasBtn, '手册页有「重看新手引导」');
  await page.evaluate(() => document.querySelector('[data-start-tour]').click());
  await sleep(1200);
  const st = await tourState(page);
  ok(st.on && st.screen === 'landing', '重看会回到落地页并起第 1 步', st.screen + '/' + st.title);
  /* 跳过应写标记并关闭 */
  await page.evaluate(() => document.querySelector('.tb-skip').click());
  await sleep(300);
  const after = await tourState(page);
  ok(!after.on, '跳过关闭引导');
  await page.close();
}

/* 11. 引导中途旋转屏幕：气泡要跟着重算，不能跑出视口 */
{
  console.log('\n=== 旋转 ===');
  const page = await freshPage({ w: 915, h: 412 });
  await sleep(300);
  await page.setViewport({ width: 412, height: 915, deviceScaleFactor: 2 });
  await sleep(600);
  const r = await page.evaluate(() => {
    const b = document.querySelector('.tour-bubble');
    if (!b) return null;
    const x = b.getBoundingClientRect();
    return { l: x.left, t: x.top, r: x.right, b: x.bottom, vw: window.innerWidth, vh: window.innerHeight };
  });
  const rotatePrompt = await page.$eval('#landscape-required', el => getComputedStyle(el).display !== 'none');
  ok(rotatePrompt && !!r && r.l >= 0 && r.t >= 0 && r.r <= r.vw + 1 && r.b <= r.vh + 1, '竖屏提示旋转且引导位置仍在视口内', JSON.stringify(r));
  await page.setViewport({ width: 915, height: 412, deviceScaleFactor: 2 });
  await sleep(500);
  const r2 = await page.evaluate(() => {
    const b = document.querySelector('.tour-bubble');
    if (!b) return null;
    const x = b.getBoundingClientRect();
    return { r: x.right, b: x.bottom, vw: window.innerWidth, vh: window.innerHeight };
  });
  ok(!!r2 && r2.r <= r2.vw + 1 && r2.b <= r2.vh + 1, '转回横屏后气泡仍在视口内', JSON.stringify(r2));
  await page.close();
}

await browser.close();
console.log('\n=== 合计 ' + pass + ' PASS / ' + fail + ' FAIL ===');
process.exit(fail ? 1 : 0);

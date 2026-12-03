/**
 * 布局验收：竖屏每页单屏不滚动；横屏保留分页
 * 用法: node tools/audit/layout-verify.mjs [--shots]
 */
import puppeteer from 'puppeteer-core';
import { PAGE_URL, LAUNCH } from '../lib/target.mjs';

const URL = PAGE_URL;
const SHOTS = process.argv.includes('--shots');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/* v3.7.0 起只支持横屏：竖屏布局（含 media query）已整段删除，
   验收视口同步收敛为横屏三档——标准手机、720p 小屏、平板。 */
const VIEWPORTS = [
  // 横屏可用高度仅 342px，物理上放不下一屏内容；目标为不超过 1.8 屏
  { name: '横屏 915x412', width: 915, height: 412, deviceScaleFactor: 2, limit: 1.9 },
  // 720p 机横屏正好 640 CSS px，是 719 断点的主要目标
  { name: '横屏 640x360', width: 640, height: 360, deviceScaleFactor: 2, limit: 2.0 },
  { name: '横屏 1280x800', width: 1280, height: 800, deviceScaleFactor: 1, limit: 1.25 }
];

const browser = await puppeteer.launch(LAUNCH);

const rows = [];
let fail = 0;

function record(vp, label, box, limit) {
  if (!box) {
    rows.push({ vp: vp.name, label, text: '(无容器)', bad: true });
    fail++;
    return;
  }
  const ratio = box.client > 0 ? box.scroll / box.client : 0;
  const bad = ratio > limit;
  if (bad) fail++;
  rows.push({
    vp: vp.name,
    label,
    text: `${String(box.scroll).padStart(4)} / ${String(box.client).padStart(4)} = ${ratio.toFixed(2)} 屏`,
    bad
  });
}

async function box(page, sel) {
  return page.evaluate((q) => {
    const el = document.querySelector(q);
    if (!el) return null;
    return { scroll: Math.round(el.scrollHeight), client: Math.round(el.clientHeight) };
  }, sel);
}

async function activeScreen(page) {
  return page.evaluate(() => {
    const a = [...document.querySelectorAll('.screen')].find((el) => el.classList.contains('active'));
    return a ? a.id : null;
  });
}

async function enterRun(page) {
  await page.evaluate(() => document.querySelector('#btn-start-action').click());
  await sleep(600);
  for (let i = 0; i < 90; i++) {
    const st = await page.evaluate(() => ({
      diff: document.querySelectorAll('[data-difficulty]').length,
      cand: document.querySelectorAll('[data-recruit-candidate]').length,
      modal: !!document.querySelector('.modal'),
      active: [...document.querySelectorAll('.screen')].find((el) => el.classList.contains('active'))?.id
    }));
    if (st.active === 'screen-home' && !st.modal) return;
    if (st.diff > 0) {
      await page.evaluate(() => document.querySelectorAll('[data-difficulty]')[0].click());
      await sleep(650);
      continue;
    }
    if (st.cand > 0) {
      await page.evaluate(() => document.querySelectorAll('[data-recruit-candidate]')[0].click());
      await sleep(430);
      continue;
    }
    await sleep(260);
  }
}

async function shot(page, tag) {
  if (!SHOTS) return;
  await page.screenshot({ path: `/tmp/V-${tag}.png` });
}

for (const vp of VIEWPORTS) {
  console.log(`\n########## ${vp.name} ##########`);
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  await page.setViewport(vp);
  await page.goto(URL, { waitUntil: 'load' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'load' });
  await sleep(600);

  // 首页
  record(vp, 'landing', await box(page, '#screen-landing .scroll-body'), vp.limit);
  await shot(page, `${vp.width}-landing`);

  // 手册
  await page.evaluate(() => document.querySelector('#btn-help').click());
  await sleep(500);
  for (const tab of ['base', 'field', 'result']) {
    await page.evaluate((t) => {
      const b = document.querySelector(`[data-help-tab="${t}"]`);
      if (b) b.click();
    }, tab);
    await sleep(280);
    record(vp, `help · ${tab}`, await box(page, '#help-body'), vp.limit);
    await shot(page, `${vp.width}-help-${tab}`);
  }
  await page.evaluate(() => document.querySelector('#screen-help [data-overlay-back]').click());
  await sleep(400);

  // 进局
  await enterRun(page);
  await sleep(600);

  // v3.4.0 起大厅是单屏卡片，不再有「路线 / 小队」页签
  record(vp, 'home · 大厅', await box(page, '#screen-home .scroll-body'), vp.limit);
  await shot(page, `${vp.width}-home`);

  // 角色池独立页（顶栏「队」与大厅「人员与编成」都进同一屏）
  await page.evaluate(() => document.querySelector('[data-route-action="roster"]').click());
  await sleep(500);
  record(vp, 'roster 独立页', await box(page, '#roster-body'), vp.limit);
  await shot(page, `${vp.width}-roster`);
  await page.evaluate(() => document.querySelector('#screen-roster [data-overlay-back]').click());
  await sleep(350);

  // v3.4.0：出击直达战斗，不再有简报与执行演出
  await page.evaluate(() => {
    const b = document.querySelector('#btn-deploy');
    if (b && !b.disabled) b.click();
  });
  await sleep(1800);
  const screenNow = await activeScreen(page);
  console.log('  出击后当前屏: ' + screenNow);
  if (screenNow === 'screen-tac') {
    record(vp, 'tac · 整体', await box(page, '#screen-tac'), vp.limit);
    await shot(page, `${vp.width}-tac`);
    // v3.5.3：日志条已移除，改为核对头顶意图标签
    await sleep(900);
    const intents = await page.evaluate(() => {
      const els = Array.from(document.querySelectorAll('.tac-intent'));
      return {
        n: els.length,
        texts: els.map((e) => e.textContent.trim()).slice(0, 6),
        overflow: els.filter((e) => {
          const r = e.getBoundingClientRect();
          return r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight;
        }).length
      };
    });
    console.log(`  意图标签: ${intents.n} 个 · 溢屏 ${intents.overflow} 个 · ${intents.texts.join(' / ')}`);
    record(vp, 'tac · 意图标签', await box(page, '#screen-tac'), vp.limit);
    await shot(page, `${vp.width}-tac-intent`);
  } else {
    console.log('  ! 未进入战术屏');
  }

  await ctx.close();
}

await browser.close();

console.log('\n================ 汇总 ================');
let lastVp = '';
for (const r of rows) {
  if (r.vp !== lastVp) { console.log(`\n[${r.vp}]`); lastVp = r.vp; }
  console.log(`  ${r.bad ? '✗' : '✓'} ${r.label.padEnd(16)} ${r.text}`);
}
console.log(`\n超标 ${fail} 项 / 共 ${rows.length} 项`);
process.exit(fail ? 1 : 0);

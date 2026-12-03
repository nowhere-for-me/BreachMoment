/**
 * v3.5.4 截图：角色池重排后的技能块 + 队员详情弹层 + 大厅队卡
 * 用法: node tools/audit/v354-shots.mjs   （需先 npm run serve）
 */
import puppeteer from 'puppeteer-core';
import fs from 'fs';
import { PAGE_URL, LAUNCH } from '../lib/target.mjs';

const OUT = process.env.OUT || '/tmp/v354';
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const VIEWPORTS = [
  { tag: 'land', width: 915, height: 412 },
  { tag: 'port', width: 412, height: 915 }
];

const browser = await puppeteer.launch(LAUNCH);
let errors = 0;
let fail = 0;

function check(ok, msg) {
  if (ok) console.log('  OK   ' + msg);
  else { console.log('  FAIL ' + msg); fail++; }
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

for (const vp of VIEWPORTS) {
  console.log(`\n##### ${vp.tag} ${vp.width}x${vp.height} #####`);
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  await page.setViewport({ width: vp.width, height: vp.height, deviceScaleFactor: 2 });
  page.on('pageerror', (e) => { console.log('  PAGE EXC ' + e.message); errors++; });

  await page.goto(PAGE_URL, { waitUntil: 'load' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'load' });
  await sleep(600);
  await enterRun(page);
  await sleep(700);

  // 大厅：队卡上的「技能名 + 数值」
  await page.screenshot({ path: `${OUT}/${vp.tag}-home.png` });
  const lobbySkill = await page.evaluate(() => {
    const el = document.querySelector('.lc-skill');
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { text: el.textContent.trim(), clipped: el.scrollWidth > el.clientWidth + 1, w: Math.round(r.width) };
  });
  console.log('  大厅队卡技能行:', JSON.stringify(lobbySkill));
  check(!!lobbySkill && /[+−]|\d/.test(lobbySkill.text), '大厅队卡技能行带数值');

  // 角色池
  await page.evaluate(() => document.querySelector('[data-route-action="roster"]').click());
  await sleep(600);
  await page.screenshot({ path: `${OUT}/${vp.tag}-roster.png` });

  const cards = await page.evaluate(() => {
    const els = [...document.querySelectorAll('.char-card')];
    return els.map((el) => {
      const line = el.querySelector('.cs-line');
      const src = el.querySelector('.cs-src');
      return {
        skill: el.querySelector('.cs-head b')?.textContent.trim(),
        line: line ? line.textContent.trim() : null,
        src: src ? { text: src.textContent.trim(), clipped: src.scrollWidth > src.clientWidth + 1 } : null,
        overflowX: el.scrollWidth > el.clientWidth + 1
      };
    });
  });
  cards.forEach((c) => console.log('   卡片:', JSON.stringify(c)));
  check(cards.length >= 4, `卡片数 ${cards.length} ≥ 4`);
  check(cards.every((c) => c.line && /[+−%发血名秒]/.test(c.line)), '每张卡技能行都带数值');
  check(cards.every((c) => !c.overflowX), '卡片无横向溢出');

  // 详情弹层
  await page.evaluate(() => document.querySelector('.char-card').click());
  await sleep(500);
  await page.screenshot({ path: `${OUT}/${vp.tag}-detail.png` });
  const detail = await page.evaluate(() => {
    const m = document.querySelector('.modal');
    if (!m) return null;
    const facts = [...m.querySelectorAll('.cds-facts > div')].map((d) => d.textContent.trim());
    return {
      hasTitle: !!m.querySelector('.cd-id b'),
      desc: m.querySelector('.cds-desc')?.textContent.trim() || '',
      facts,
      traits: [...m.querySelectorAll('.cd-trait b')].map((b) => b.textContent.trim()),
      scrollable: m.scrollHeight > m.clientHeight + 1,
      overflowV: m.scrollHeight - m.clientHeight
    };
  });
  console.log('  详情:', JSON.stringify(detail));
  check(!!detail, '详情弹层打开');
  check(!!detail && detail.desc.length >= 8, '详情显示完整描述');
  check(!!detail && detail.facts.length >= 2, '详情列出效果/持续/充能');
  check(!!detail && detail.traits.length >= 1, '详情列出特质');
  if (detail && detail.overflowV > 0) console.log(`  ! 弹层需滚动 ${detail.overflowV}px（可接受，modal 自身可滚）`);

  await page.evaluate(() => document.querySelector('.modal [data-close]').click());
  await sleep(400);
  const closed = await page.evaluate(() => !document.querySelector('.modal-root.open'));
  check(closed, '关闭后弹层收起');

  await ctx.close();
}

console.log(`\n页面错误 ${errors} 条 · FAIL ${fail} 项 · 输出 ${OUT}`);
await browser.close();
process.exit(fail === 0 && errors === 0 ? 0 : 1);

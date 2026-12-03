import puppeteer from 'puppeteer-core';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome', headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu']
});

const A = [];
function ok(name, cond, detail) {
  A.push({ name, cond: !!cond, detail: detail || '' });
  console.log((cond ? '  PASS ' : '  FAIL ') + name + (detail ? '  ' + detail : ''));
}

for (const vp of [{ tag: 'land', w: 915, h: 412 }, { tag: 'port', w: 412, h: 915 }]) {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  await page.setViewport({ width: vp.w, height: vp.h, deviceScaleFactor: 2, isMobile: vp.w < 600, hasTouch: vp.w < 600 });
  await page.goto('http://127.0.0.1:8131/index.html', { waitUntil: 'load' });
  await page.evaluate(() => {
    localStorage.setItem('breachMoment.settings.v1', JSON.stringify({
      sound: false, theme: 'dark', tourDone: true, difficulty: 'standard',
      roster: { squadName: 'BR-04', names: {} }
    }));
  });
  await page.reload({ waitUntil: 'load' });
  await sleep(800);

  /* 落地页的「异常档案」入口直接开档案，不必先进大厅 */
  const opened = await page.evaluate(() => {
    const b = document.querySelector('[data-landing-archive]') || document.querySelector('#btn-archive');
    if (!b) return false;
    b.click();
    return true;
  });
  ok(vp.tag + ' 档案入口存在', opened);
  await sleep(600);

  const listStat = await page.evaluate(() => {
    const rows = [...document.querySelectorAll('.archive-row')];
    const modal = document.querySelector('.modal');
    const list = document.querySelector('.archive-list');
    return {
      count: rows.length,
      grades: [...new Set(rows.map(r => (r.className.match(/g-(\w+)/) || [])[1]))],
      scrollable: list ? list.scrollHeight > list.clientHeight + 1 : null,
      overflowX: modal ? modal.scrollWidth > modal.clientWidth + 2 : null,
      modalH: modal ? Math.round(modal.getBoundingClientRect().height) : 0,
      vh: window.innerHeight
    };
  });
  ok(vp.tag + ' 档案 16 条', listStat.count === 16, JSON.stringify(listStat));
  ok(vp.tag + ' 四档等级徽章都在', listStat.grades.length === 4, listStat.grades.join(','));
  ok(vp.tag + ' 弹层无横向溢出', listStat.overflowX === false, String(listStat.overflowX));
  await page.screenshot({ path: `/tmp/v360/archive-${vp.tag}.png` });

  /* 打开第二条（游移档）看详情 */
  await page.evaluate(() => {
    const rows = [...document.querySelectorAll('.archive-row')];
    if (rows[4]) rows[4].click();
  });
  await sleep(500);
  const detail = await page.evaluate(() => {
    const modal = document.querySelector('.modal');
    const m = modal ? modal.querySelectorAll('.ad-measures li') : [];
    const ax = modal ? modal.querySelectorAll('.annex') : [];
    const sealed = modal ? modal.querySelectorAll('.annex.sealed') : [];
    const body = modal ? modal.querySelector('.ad-body') : null;
    const r = modal ? modal.getBoundingClientRect() : null;
    return {
      measures: m.length, annex: ax.length, sealed: sealed.length,
      cols: body ? getComputedStyle(body).gridTemplateColumns : '',
      height: r ? Math.round(r.height) : 0,
      bottom: r ? Math.round(r.bottom) : 0,
      vh: window.innerHeight,
      overflowY: modal ? modal.scrollHeight > modal.clientHeight + 2 : null
    };
  });
  ok(vp.tag + ' 详情有 3 条收容措施', detail.measures === 3, JSON.stringify(detail));
  ok(vp.tag + ' 详情有 2 条附录', detail.annex === 2, String(detail.annex));
  ok(vp.tag + ' 未携带场次时附录未解锁', detail.sealed === 2, String(detail.sealed));
  ok(vp.tag + ' 详情在视口内', detail.bottom <= detail.vh + 1 || detail.overflowY === true,
    'bottom=' + detail.bottom + ' vh=' + detail.vh + ' scroll=' + detail.overflowY);
  await page.screenshot({ path: `/tmp/v360/archive-detail-${vp.tag}.png` });

  await ctx.close();
}

await browser.close();
const fail = A.filter(x => !x.cond).length;
console.log('\n=== ' + (fail ? 'FAIL ' + fail : '全部通过') + ' / ' + A.length + ' ===');
process.exit(fail ? 1 : 0);

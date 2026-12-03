import puppeteer from 'puppeteer-core';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox','--disable-dev-shm-usage','--disable-gpu'] });
const page = await browser.newPage();
const errs = [];
page.on('pageerror', e => errs.push(e.message));
await page.setViewport({ width: 412, height: 915 });
await page.goto('http://127.0.0.1:8131/index.html', { waitUntil: 'load' });
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: 'load' });
await sleep(700);
await page.evaluate(() => document.getElementById('btn-start-action').click());
await sleep(450);
for (let i = 0; i < 6; i++) {
  const st = await page.evaluate(() => {
    const m = document.querySelector('#modal-root');
    const open = m && m.classList.contains('open');
    const diffBtn = m && m.querySelector('[data-difficulty]');
    const batch = (m && m.querySelector('.modal-kicker + *, [class*="batch"]') || {}).textContent;
    return {
      open, diffBtn: !!diffBtn,
      body: m ? m.textContent.trim().slice(0, 60) : '',
      metaKeys: Object.keys(localStorage)
    };
  });
  console.log('step', i, JSON.stringify(st).slice(0, 220));
  if (st.diffBtn) {
    await page.evaluate(() => document.querySelector('#modal-root [data-difficulty="standard"]').click());
    await sleep(900);
    const after = await page.evaluate(() => {
      const meta = JSON.parse(localStorage.getItem('breachMoment.meta.v1') || '{}');
      return {
        screens: [...document.querySelectorAll('.screen.active')].map(s => s.id),
        modalOpen: document.querySelector('#modal-root').classList.contains('open'),
        runSaved: !!localStorage.getItem('breachMoment.run.v1'),
        metaRun: meta.runs || 0,
        charCount: (meta.characters || []).length,
        squadIds: (meta.squadIds || []).length,
        initialDone: !!meta.initialRecruitDone,
        pendingOffers: (meta.recruitOffers || []).filter(b => !b.claimed && !b.skipped).length,
        toast: (document.querySelector('#toast') || {}).textContent || ''
      };
    });
    console.log('after diff:', JSON.stringify(after));
    break;
  }
  if (!st.open) { console.log('modal closed unexpectedly'); break; }
  const r = await page.evaluate(() => {
    const m = document.querySelector('#modal-root');
    const btn = [...m.querySelectorAll('button')].find(b => /^招募$/.test(b.textContent.trim()) && !b.disabled);
    if (!btn) return 'no recruit btn';
    btn.click();
    return 'clicked';
  });
  console.log('  recruit:', r);
  await sleep(380);
}
console.log('errors:', errs.length ? errs : 'none');
await browser.close();

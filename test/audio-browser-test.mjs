import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const executablePath = process.env.CHROME_PATH;
if (!executablePath) throw new Error('Set CHROME_PATH to a local Chrome or Chromium executable.');
const assets = new URL('../app/src/main/assets/index.html', import.meta.url);
const serve = fileURLToPath(new URL('./step7-ui-serve.mjs', import.meta.url));
const server = spawn(process.execPath, [serve, '0'], { stdio: ['ignore', 'pipe', 'inherit'] });
const startupLine = () => new Promise((resolve, reject) => {
  let output = '';
  server.stdout.setEncoding('utf8');
  server.stdout.on('data', chunk => {
    output += chunk;
    const match = output.match(/http:\/\/127\.0\.0\.1:\d+\/index\.html/);
    if (match) resolve(match[0]);
  });
  server.once('error', reject);
  server.once('exit', code => reject(new Error(`Preview server exited with status ${code}.`)));
});
let browser;
try {
  const preview = await startupLine();
  const range = await fetch(new URL('audio/menu.mp3', preview), { headers: { Range: 'bytes=0-1023' } });
  assert.equal(range.status, 206);
  assert.equal(range.headers.get('content-type'), 'audio/mpeg');
  assert.match(range.headers.get('content-range'), /^bytes 0-1023\/\d+$/);
  assert.equal((await range.arrayBuffer()).byteLength, 1024);

  browser = await puppeteer.launch({
    executablePath,
    args: ['--no-sandbox', '--autoplay-policy=document-user-activation-required'],
  });
  for (const url of [preview, assets.href]) {
    const context = await browser.createBrowserContext();
    const page = await context.newPage();
    try {
      const touch = url === assets.href;
      await page.setViewport({ width: 915, height: 412, hasTouch: touch });
      const firstGesture = () => touch ? page.touchscreen.tap(20, 20) : page.mouse.click(20, 20);
      const press = selector => touch ? page.tap(selector) : page.click(selector);
      const toggleSound = async () => {
        if (!await page.$('.settings-modal')) await press('#screen-landing.active [data-open-settings]');
        await page.waitForSelector('#modal-root.open #btn-sound', { visible: true });
        await press('#modal-root.open #btn-sound');
      };
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      page.on('requestfailed', request => {
        const failure = request.failure();
        if (request.url().includes('/audio/') && failure?.errorText !== 'net::ERR_ABORTED') {
          errors.push(`${request.url()} ${failure?.errorText}`);
        }
      });
      await page.evaluateOnNewDocument(() => {
        const settingsKey = 'breachMoment.settings.v1';
        const settings = JSON.parse(localStorage.getItem(settingsKey) || '{}');
        settings.tourDone = true;
        localStorage.setItem(settingsKey, JSON.stringify(settings));
        const nativePlay = HTMLMediaElement.prototype.play;
        window.audioAttempts = [];
        HTMLMediaElement.prototype.play = function () {
          window.audioAttempts.push(this);
          return nativePlay.call(this);
        };
      });
      await page.goto(url, { waitUntil: 'load' });
      await page.waitForFunction(() => Boolean(window.CQBAudio));
      assert.equal(await page.evaluate(() => window.audioAttempts.length), 0);
      await page.evaluate(() => document.dispatchEvent(new MouseEvent('click', { bubbles: true })));
      assert.equal(await page.evaluate(() => window.audioAttempts.length), 0);
      await firstGesture();
      await page.waitForFunction(() => window.audioAttempts.some(el =>
        el.currentSrc.endsWith('/audio/menu.mp3') && el.loop && !el.paused && el.currentTime > 0.05));
      await page.evaluate(() => {
        CQBAudio.ambientOn();
        CQBAudio.shot('rifle');
      });
      await page.waitForFunction(() => window.audioAttempts.some(el =>
        el.currentSrc.endsWith('/audio/combat.mp3') && el.loop && !el.paused && el.currentTime > 0.05));
      await page.waitForFunction(() => window.audioAttempts.some(el =>
        el.currentSrc.endsWith('/audio/rifle.ogg') && el.currentTime > 0));
      await toggleSound();
      await page.waitForFunction(() => !CQBAudio.isEnabled());
      assert.ok(await page.evaluate(() => window.audioAttempts.every(el => el.paused)));
      const savedMute = () => JSON.parse(localStorage.getItem('breachMoment.settings.v1')).sound;
      assert.equal(await page.evaluate(savedMute), false, 'Sound toggle updates storage');
      if (!touch) {
        await page.reload({ waitUntil: 'load' });
        assert.equal(await page.evaluate(savedMute), false, 'Sound setting survives reload');
        await firstGesture();
        assert.equal(await page.evaluate(() => window.audioAttempts.length), 0);
      }
      await page.evaluate(() => CQBAudio.ambientOff());
      await toggleSound();
      await page.waitForFunction(() => window.audioAttempts.some(el =>
        el.currentSrc.endsWith('/audio/menu.mp3') && !el.paused && el.currentTime > 0.05));
      assert.deepEqual(errors, []);
      console.log(`Audio plays after activation and respects mute (${new URL(url).protocol} ${touch ? 'touch' : 'mouse, persistence checked'})`);
    } finally {
      await context.close();
    }
  }
} finally {
  if (browser) await browser.close();
  server.kill();
}

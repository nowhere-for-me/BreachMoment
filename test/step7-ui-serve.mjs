/** Serve the current game for Step 7 browser observation. Usage: node test/step7-ui-serve.mjs [port] */
import { readdir, readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname } from 'node:path';

const host = '127.0.0.1';
const portArg = process.argv[2] ?? '8137';
const port = Number(portArg);
if (!/^\d+$/.test(portArg) || port > 65535 || process.argv.length > 3) {
  console.error('Usage: node test/step7-ui-serve.mjs [port 0–65535]');
  process.exit(2);
}

const assets = new URL('../app/src/main/assets/', import.meta.url);
const sources = new URL('../app/src/js/', import.meta.url);
// Keep the classic script order aligned with tools/build.mjs.
const scriptFiles = [
  'audio.js', 'missions.js', 'tactics.js', 'generator.js', 'characters.js',
  'quips.js', 'engine.js', 'run.js', 'preparation.js', 'content-update.js', 'archive.js',
  'tacview.js', 'aar.js', 'tour.js', 'app.js',
];
const assetFiles = [
  'style.css', 'pixel.css', 'theme-light.css', 'title.css', 'battle-polish.css',
  'fonts/fusion-pixel-12px-zh_hans.woff2',
  'img/hero_breach_px.jpg',
  'img/portrait_a1_px.jpg', 'img/portrait_a2_px.jpg', 'img/portrait_a3_px.jpg',
  'img/portrait_a4_px.jpg', 'img/portrait_a5_px.jpg', 'img/portrait_white_knight_px.png',
  'img/scene_atrium_px.jpg', 'img/scene_belfry_px.jpg', 'img/scene_drydock_px.jpg',
  'img/scene_tinhouse_px.jpg', 'img/scene_ward_px.jpg', 'img/scene_whitenoise_px.jpg',
];
const mimeTypes = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
};

// Read only the explicitly listed paths. Request paths are used solely as map keys.
const routes = new Map();
try {
  const index = await readFile(new URL('index.html', assets), 'utf8');
  const bundleTag = /<script src="js\/app\.min\.js(?:\?[^"]*)?"><\/script>/g;
  if ([...index.matchAll(bundleTag)].length !== 1) {
    throw new Error('Expected exactly one app.min.js script tag in index.html.');
  }
  const tags = scriptFiles.map(file => `<script src="/js/${file}"></script>`).join('\n  ');
  const html = Buffer.from(index.replace(bundleTag, tags));
  routes.set('/index.html', html);
  for (const name of await readdir(new URL('audio/', assets))) {
    if (/^[a-z]+\.(mp3|ogg)$/.test(name)) assetFiles.push(`audio/${name}`);
  }
  for (const file of assetFiles) routes.set(`/${file}`, await readFile(new URL(file, assets)));
  for (const file of scriptFiles) routes.set(`/js/${file}`, await readFile(new URL(file, sources)));
} catch (error) {
  console.error(`[step7-ui] Could not load the game entry: ${error.message}`);
  process.exit(1);
}

const server = createServer((req, res) => {
  if (req.headers.host !== `${host}:${server.address().port}`) {
    res.writeHead(403).end();
    return;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }
  const pathname = req.url.split('?', 1)[0];
  const route = pathname === '/' ? '/index.html' : pathname;
  const body = routes.get(route);
  if (!body) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(req.method === 'HEAD' ? undefined : 'Resource is not on the Step 7 allowlist.\n');
    return;
  }
  const type = mimeTypes[extname(route)];
  const head = {
    'Content-Type': type,
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  };
  if (type.startsWith('audio/')) {
    head['Accept-Ranges'] = 'bytes';
    const range = req.headers.range && /^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
    if (range && req.method === 'GET') {
      const start = range[1] ? Number(range[1]) : Math.max(body.length - Number(range[2]), 0);
      const end = range[1] && range[2] ? Math.min(Number(range[2]), body.length - 1) : body.length - 1;
      if (start > end) {
        res.writeHead(416, { 'Content-Range': `bytes */${body.length}` }).end();
        return;
      }
      res.writeHead(206, {
        ...head,
        'Content-Range': `bytes ${start}-${end}/${body.length}`,
        'Content-Length': end - start + 1,
      });
      res.end(body.subarray(start, end + 1));
      return;
    }
  }
  res.writeHead(200, head);
  res.end(req.method === 'HEAD' ? undefined : body);
});

server.on('error', error => {
  console.error(`[step7-ui] Could not listen on ${host}:${port}: ${error.message}`);
  process.exitCode = 1;
});
server.listen(port, host, () => {
  console.log(`[step7-ui] http://${host}:${server.address().port}/index.html`);
  console.log(`[step7-ui] Loaded ${scriptFiles.length} source scripts and ${assetFiles.length} assets. Restart to load source edits.`);
  console.log('[step7-ui] Open in a fresh browser profile at 915×412 or 640×360. Follow or skip the tutorial, then recruit four operators, choose a difficulty, and complete the three preparation pages to launch combat.');
});

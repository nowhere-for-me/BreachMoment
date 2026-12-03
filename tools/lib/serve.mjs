/**
 * 巡检用的静态服务器（零依赖）。
 *
 * 以前每次都要手敲 `python3 -m http.server 8131 --directory app/src/main/assets`，
 * 端口记错就 ERR_CONNECTION_REFUSED。现在：
 *
 *   node tools/lib/serve.mjs          # http://127.0.0.1:8131
 *   node tools/lib/serve.mjs 9000     # 换端口
 *
 * 只服务 app/src/main/assets，与 APK 里的 assets 目录一一对应。
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../../app/src/main/assets');
const PORT = Number(process.argv[2] || process.env.PORT || 8131);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg'
};

const server = http.createServer((req, res) => {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  } catch (e) {
    res.writeHead(400).end('bad request');
    return;
  }
  if (pathname === '/') pathname = '/index.html';

  /* 目录穿越防护：拼完必须还在 ROOT 里 */
  const file = path.resolve(ROOT, '.' + pathname);
  if (!file.startsWith(ROOT + path.sep) && file !== ROOT) {
    res.writeHead(403).end('forbidden');
    return;
  }

  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('404 ' + pathname);
      return;
    }
    const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
    const head = {
      'Content-Type': type,
      'Cache-Control': 'no-store',
      'Accept-Ranges': 'bytes'
    };

    /* Range：WebView 播音频会发，缺了会整段重下 */
    const range = req.headers.range;
    if (range) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (m) {
        let start = m[1] === '' ? st.size - Number(m[2]) : Number(m[1]);
        let end = m[1] === '' || m[2] === '' ? st.size - 1 : Number(m[2]);
        start = Math.max(0, Math.min(start, st.size - 1));
        end = Math.max(start, Math.min(end, st.size - 1));
        res.writeHead(206, {
          ...head,
          'Content-Range': `bytes ${start}-${end}/${st.size}`,
          'Content-Length': end - start + 1
        });
        fs.createReadStream(file, { start, end }).pipe(res);
        return;
      }
    }

    res.writeHead(200, { ...head, 'Content-Length': st.size });
    if (req.method === 'HEAD') { res.end(); return; }
    fs.createReadStream(file).pipe(res);
  });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`静态服务已启动  http://127.0.0.1:${PORT}/index.html`);
  console.log(`根目录  ${ROOT}`);
  console.log('Ctrl+C 结束');
});

/**
 * 工具脚本的统一入口地址。
 *
 * v3.5.1：此前 30 个脚本各写各的端口（8123 / 8124 / 8131），
 * 起一个服务只能满足其中一批，跑另一个就 ERR_CONNECTION_REFUSED。
 * 现在统一从这里取，默认 8131，可用 AUDIT_URL / BENCH_URL 覆盖。
 *
 *   node tools/lib/serve.mjs            # 起服务（默认 8131）
 *   AUDIT_URL=http://127.0.0.1:9000 node tools/audit/exec-controls.mjs
 */
export const BASE = (process.env.AUDIT_URL || process.env.BENCH_URL || 'http://127.0.0.1:8131')
  .replace(/\/+$/, '');

export const PAGE_URL = /\/index\.html$/.test(BASE) ? BASE : `${BASE}/index.html`;

/** 浏览器实例的统一启动参数：容器里没有 sandbox，必须显式关闭。 */
export const LAUNCH = {
  executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome',
  headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu']
};

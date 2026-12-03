/**
 * 构建：把 8 个 IIFE 源码合并为单文件
 * - 消除 CommonJS 双模式分支，避免 esbuild 重复打包 missions.js
 * - 产物 target es2019，兼容 Android 7 以上 WebView
 */
import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
// 源码放在 assets 之外，避免连同 8 个未压缩文件一起打进 APK
const SRC_DIR = path.join(ROOT, 'app/src/js');
const ASSETS = path.join(ROOT, 'app/src/main/assets');
const OUT_DIR = path.join(ROOT, 'dist-web');

// 顺序即依赖顺序，不可调换
const ORDER = [
  'audio.js',
  'missions.js',
  'tactics.js',
  'generator.js',
  'characters.js',
  'quips.js',      /* v3.8.0 战术提示台词：纯内容层，engine 依赖它 */
  'engine.js',
  'run.js',
  'archive.js',    /* v3.15.0 档案馆内容层：纯数据，app.js 只读 */
  /* v3.5.3：log.js 不再进包——战斗日志 UI 已移除，app.js 不再引用 CQBLog。
     文件保留给 test/sim-test.js 核对事件文案完整性。 */
  'tacview.js',
  'aar.js',        /* v3.9.0 战后作战回放：纯渲染，不依赖引擎 */
  'tour.js',
  'app.js'
];

/* 目录里出现没纳入 ORDER 的源文件时报警：新文件忘加，构建出来就是缺功能的包 */
/* TEST_ONLY：有意不进包、但必须留在目录里的源文件（目前只有供测试用的日志文案层） */
const TEST_ONLY = ['log.js'];
const strays = fs.readdirSync(SRC_DIR)
  .filter((n) => n.endsWith('.js') && !n.endsWith('.min.js') &&
    ORDER.indexOf(n) < 0 && TEST_ONLY.indexOf(n) < 0);
if (strays.length) console.warn(`  ⚠ 未纳入构建: ${strays.join(', ')}`);

/** 把 `typeof module === 'object' && module.exports` 常量化为 false，让 DCE 移除 require 分支 */
const stripCjs = {
  name: 'strip-cjs',
  setup(build) {
    build.onLoad({ filter: /\.js$/ }, async (args) => {
      let code = await fs.promises.readFile(args.path, 'utf8');
      const before = code;
      code = code.replace(/typeof\s+module\s*===\s*['"]object['"]\s*&&\s*module\.exports/g, 'false');
      code = code.replace(/typeof\s+module\s*!==\s*['"]undefined['"]\s*&&\s*module\.exports/g, 'false');
      return { contents: code, loader: 'js', watchFiles: [args.path] };
    });
  }
};

const contents = ORDER.map((f) => {
  const abs = path.join(SRC_DIR, f);
  if (!fs.existsSync(abs)) throw new Error(`缺少源文件: ${f}`);
  let src = fs.readFileSync(abs, 'utf8');
  // 彻底改写 CommonJS 导出，只保留浏览器分支。
  // 否则 esbuild 会把这些文件判定为 CommonJS 模块，注入 wrapper 并引入箭头函数等现代语法。
  src = src.replace(
    /if\s*\(\s*typeof\s+module\s*===\s*['"]object['"]\s*&&\s*module\.exports\s*\)\s*\{\s*module\.exports\s*=\s*api;\s*\}\s*else\s*\{/g,
    '{'
  );
  src = src.replace(
    /if\s*\(\s*typeof\s+module\s*===\s*['"]object['"]\s*&&\s*module\.exports\s*\)\s*module\.exports\s*=\s*api;\s*else\s+/g,
    ''
  );
  // 依赖注入的三元写法：整段删除 require 分支
  src = src.replace(
    /\(\s*typeof\s+module\s*===\s*['"]object['"]\s*&&\s*module\.exports\s*\)\s*\?\s*require\([^)]*\)\s*:\s*/g,
    ''
  );
  src = src.replace(/typeof\s+module\s*===\s*['"]object['"]\s*&&\s*module\.exports/g, 'false');
  src = src.replace(/typeof\s+module\s*!==\s*['"]undefined['"]\s*&&\s*module\.exports/g, 'false');
  return `/* ==== ${f} ==== */\n` + src;
}).join('\n;\n');

const result = await esbuild.build({
  stdin: {
    contents,
    resolveDir: SRC_DIR,
    sourcefile: 'breach-bundle.js',
    loader: 'js'
  },
  bundle: false,
  write: false,
  target: 'es2015',
  minify: true,
  legalComments: 'none',
  logLevel: 'warning'
});

const out = result.outputFiles[0].contents;
fs.mkdirSync(OUT_DIR, { recursive: true });
fs.writeFileSync(path.join(OUT_DIR, 'app.min.js'), out);
// 直接落盘到 assets，供 WebView 加载
fs.mkdirSync(path.join(ASSETS, 'js'), { recursive: true });
fs.writeFileSync(path.join(ASSETS, 'js/app.min.js'), out);

// 同时产出一份未压缩版本，便于排查
const pretty = await esbuild.build({
  stdin: { contents, resolveDir: SRC_DIR, sourcefile: 'breach-bundle.js', loader: 'js' },
  bundle: false,
  write: false,
  target: 'es2015',
  minify: false,
  logLevel: 'warning'
});
fs.writeFileSync(path.join(OUT_DIR, 'app.js'), pretty.outputFiles[0].contents);

const rawSize = ORDER.reduce((a, f) => a + fs.statSync(path.join(SRC_DIR, f)).size, 0);
const minSize = out.length;
const kb = (n) => (n / 1024).toFixed(1) + ' KB';

console.log('===== 构建完成 =====');
console.log(`  源码合计   ${kb(rawSize)}`);
console.log(`  合并未压缩 ${kb(pretty.outputFiles[0].contents.length)}`);
console.log(`  压缩产物   ${kb(minSize)}  (${((1 - minSize / rawSize) * 100).toFixed(1)}% 缩减)`);
console.log(`  输出目录   ${path.relative(ROOT, OUT_DIR)}/  +  assets/js/app.min.js`);

// 校验产物可被 es2015 解析（Uint8Array 必须先按 UTF-8 解码，否则会得到逗号分隔的字节串）
const text = Buffer.from(out).toString('utf8');
await esbuild.transform(text, { target: 'es2015', loader: 'js' });
console.log('  语法校验   es2015 通过');

await esbuild.stop();

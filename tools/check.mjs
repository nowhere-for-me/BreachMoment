/**
 * 源码校验：语法可解析性 + 浏览器兼容性 + 基础卫生检查
 * 用法：node tools/check.mjs
 */
import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const JS_DIR = path.join(ROOT, 'app/src/js');
/* 自动收集源文件，别再维护手工清单：漏掉一个文件等于它从没被校验过。
   app.min.js 是构建产物，跳过。 */
const SOURCES = fs.readdirSync(JS_DIR)
  .filter((n) => n.endsWith('.js') && !n.endsWith('.min.js'))
  .sort()
  .map((n) => path.join(JS_DIR, n));

let failed = 0;
const rows = [];

for (const file of SOURCES) {
  const name = path.basename(file);
  if (!fs.existsSync(file)) {
    console.log(`  ✗ ${name} 缺失`);
    failed++;
    continue;
  }
  const code = fs.readFileSync(file, 'utf8');
  const lines = code.split('\n').length;
  const kb = (Buffer.byteLength(code) / 1024).toFixed(1);

  // 1) 能否被 es2015 解析（Android 7 WebView 上限）
  let syntax = 'ok';
  try {
    await esbuild.transform(code, { loader: 'js', target: 'es2015' });
  } catch (e) {
    syntax = 'parse-fail';
    failed++;
    console.log(`  ✗ ${name} 语法错误: ${e.message.split('\n')[0]}`);
  }

  // 2) 浏览器不兼容语法（源码层，直接进 WebView 的部分）
  const bad = [];
  if (/\?\./.test(code)) bad.push('可选链');
  if (/\?\?/.test(code)) bad.push('空值合并');
  if (/\basync\s+function|\bawait\s/.test(code)) bad.push('async/await');
  if (/\.\.\.[A-Za-z_$]/.test(code)) bad.push('展开运算符');
  if (/\.at\(/.test(code)) bad.push('Array.at');
  if (/Object\.hasOwn\(/.test(code)) bad.push('Object.hasOwn');

  // 3) 卫生检查
  const logs = (code.match(/console\.log\(/g) || []).length;
  const todos = (code.match(/TODO|FIXME|XXX/g) || []).length;

  rows.push({ name, lines, kb, syntax, bad, logs, todos });
}

console.log('文件                行数    体积    语法   兼容   console  TODO');
for (const r of rows) {
  const name = r.name.padEnd(18);
  const compat = r.bad.length ? `⚠ ${r.bad.join(',')}` : '✓';
  console.log(`${name} ${String(r.lines).padStart(6)} ${String(r.kb).padStart(7)}KB  ${r.syntax.padEnd(5)}  ${compat.padEnd(6)} ${String(r.logs).padStart(6)} ${String(r.todos).padStart(5)}`);
}

const totalLines = rows.reduce((a, r) => a + r.lines, 0);
const totalKb = rows.reduce((a, r) => a + Number(r.kb), 0).toFixed(1);
console.log(`\n合计 ${totalLines} 行 / ${totalKb} KB`);

const totalLogs = rows.reduce((a, r) => a + r.logs, 0);
if (totalLogs > 0) console.log(`提示：源码含 ${totalLogs} 处 console.log，发布版会被构建压缩保留`);

await esbuild.stop();
if (failed) process.exit(1);

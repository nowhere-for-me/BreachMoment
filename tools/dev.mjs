/**
 * Portable build/check entry point; no automatic downloads or source changes.
 * Prefer an explicit ESBUILD_BINARY_PATH, then the project installation.
 * If the handoff contains another architecture, use an exact-version binary
 * from ~/.cache/breachmoment-devtools (outside Android shared storage).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const scripts = { check: 'tools/check.mjs', build: 'tools/build.mjs' };
const task = process.argv[2];
if (!Object.hasOwn(scripts, task)) {
  console.error('Usage: node tools/dev.mjs <check|build>');
  process.exit(2);
}

const env = { ...process.env };
try {
  const esbuild = require('esbuild');
  esbuild.transformSync('var ready = true;', { target: 'es2015' });
} catch (error) {
  if (env.ESBUILD_BINARY_PATH) {
    console.error('Explicit ESBUILD_BINARY_PATH failed; it will not be silently replaced.');
    console.error(error.message);
    process.exit(1);
  }
  const pkg = require('esbuild/package.json');
  const platformPackage = `@esbuild/${process.platform}-${process.arch}`;
  const cache = path.join(os.homedir(), '.cache/breachmoment-devtools');
  const bin = path.join(cache, 'node_modules', platformPackage,
    process.platform === 'win32' ? 'esbuild.exe' : 'bin/esbuild');
  const version = fs.existsSync(bin) ? spawnSync(bin, ['--version'], { encoding: 'utf8' }) : null;
  if (!version || version.error || version.status !== 0 || version.stdout.trim() !== pkg.version) {
    console.error(`esbuild ${pkg.version} for ${process.platform}/${process.arch} is not executable.`);
    console.error('Install dependencies for this platform, or set ESBUILD_BINARY_PATH.');
    console.error(`On Linux shared storage, install outside /sdcard with:\n` +
      `npm install --prefix "${cache}" --ignore-scripts --no-bin-links --no-audit --no-fund --save-exact ${platformPackage}@${pkg.version}`);
    console.error(error.message);
    process.exit(1);
  }
  env.ESBUILD_BINARY_PATH = bin;
  console.log(`[dev] esbuild ${pkg.version}: ${process.platform}/${process.arch} cache`);
}

const child = spawnSync(process.execPath,
  [path.join(root, scripts[task]), ...process.argv.slice(3)],
  { cwd: root, env, stdio: 'inherit' });
if (child.error) console.error(child.error.message);
process.exit(child.status ?? 1);

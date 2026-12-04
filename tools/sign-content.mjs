import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHash, createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const [packPath, notesPath, keyPath, outputDir] = process.argv.slice(2);
if (process.argv.length !== 6) {
  console.error('Usage: node tools/sign-content.mjs <pack.json> <notes.txt> <private-key.pem> <new-output-dir>');
  process.exit(2);
}

try {
  const UPDATE = require('../app/src/js/content-update.js');
  global.CQB_DATA = require('../app/src/js/missions.js');
  const { SPECIALS } = require('../app/src/js/run.js');
  const source = JSON.parse(readFileSync(packPath, 'utf8'));
  const notes = readFileSync(notesPath, 'utf8').trim();
  const privateKey = createPrivateKey(readFileSync(keyPath));
  const publicKey = createPublicKey(privateKey);
  if (publicKey.asymmetricKeyType !== 'rsa' || publicKey.asymmetricKeyDetails.modulusLength < 2048) {
    throw new Error('需要至少 2048 位的 RSA 发布密钥');
  }

  const hash = bytes => createHash('sha256').update(bytes).digest('hex');
  function envelope(value) {
    const bytes = Buffer.from(JSON.stringify(value), 'utf8');
    return JSON.stringify({
      payload: bytes.toString('base64'),
      signature: sign('sha256', bytes, privateKey).toString('base64')
    });
  }
  const bridge = {
    verify(raw) {
      const { payload, signature } = JSON.parse(raw);
      const bytes = Buffer.from(payload, 'base64');
      if (!verify('sha256', bytes, publicKey, Buffer.from(signature, 'base64'))) return '';
      return JSON.stringify({ payload: bytes.toString('utf8'), sha256: hash(bytes) });
    }
  };
  const pack = envelope(source);
  const validated = UPDATE.verifyPack(bridge, pack, SPECIALS.map(sp => sp.id));
  if (!validated) throw new Error('内容包不符合协议或大小限制');
  const manifest = envelope({ kind: 'breachmoment-content-manifest', protocol: 1,
    revision: validated.content.revision, bytes: Buffer.byteLength(pack), sha256: validated.hash, notes });
  if (!UPDATE.verifyManifest(bridge, manifest)) throw new Error('清单不符合协议或大小限制');

  const dest = resolve(outputDir);
  mkdirSync(dest);
  writeFileSync(resolve(dest, 'content-pack.json'), pack, { flag: 'wx' });
  writeFileSync(resolve(dest, 'content-manifest.json'), manifest, { flag: 'wx' });
  console.log(`Release tag: content-v${validated.content.revision}`);
  console.log(`Public key (contentPublicKey): ${publicKey.export({ type: 'spki', format: 'der' }).toString('base64')}`);
} catch (err) {
  console.error(`生成内容发布文件失败。${err.message}`);
  process.exitCode = 1;
}

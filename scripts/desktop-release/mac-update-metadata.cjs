const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { createReadStream } = require('node:fs');
const requireDesktop = require('node:module').createRequire(path.resolve(__dirname, '../../apps/desktop/package.json'));
const { buildBlockMap } = requireDesktop('app-builder-lib/out/targets/blockmap/blockmap');
const { serializeToYaml } = requireDesktop('builder-util');
async function hashFile(file) {
  const h256 = crypto.createHash('sha256'), h512 = crypto.createHash('sha512');
  let size = 0;
  for await (const chunk of createReadStream(file)) { size += chunk.length; h256.update(chunk); h512.update(chunk); }
  return { size, sha256: h256.digest('hex'), sha512: h512.digest('base64') };
}

// Inputs must be the final, signed/notarized bytes; nothing here changes them.
async function generate(version, zip, dmg, out) {
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) throw Error('Invalid version');
  if (!zip.endsWith('.zip') || !dmg.endsWith('.dmg')) throw Error('Expected ZIP and DMG');
  const inputs = [zip, dmg].map(p => path.resolve(p));
  const names = inputs.map(p => path.basename(p));
  if (names.some(n => !/^[A-Za-z0-9._-]+$/.test(n))) throw Error('Unsafe artifact name');
  out = path.resolve(out);
  await fs.mkdir(out, { recursive: true });
  const files = [];
  const sums = [];
  for (let i = 0; i < inputs.length; i++) {
    const source = inputs[i];
    const before = await hashFile(source);
    if (!before.size) throw Error('Empty artifact');
    const { sha512, sha256 } = before;
    const map = path.join(out, names[i] + '.blockmap');
    const info = await buildBlockMap(source, 'gzip', map);
    if (info.sha512 !== sha512 || info.size !== before.size) throw Error('Artifact changed during generation');
    files.push({ url: names[i], sha512, size: before.size });
    sums.push(`${sha256}  ${names[i]}`);
  }
  const metadata = { version, files, path: names[0], sha512: files[0].sha512, releaseDate: new Date().toISOString() };
  await fs.writeFile(path.join(out, 'latest-mac.yml'), serializeToYaml(metadata, false, true));
  await fs.writeFile(path.join(out, 'SHA256SUMS-mac.txt'), sums.join('\n') + '\n');
}
if (require.main === module) {
  if (process.argv.length !== 6) { console.error('Usage: node mac-update-metadata.cjs VERSION FINAL.zip FINAL.dmg OUTPUT_DIR'); process.exit(2); }
  generate(...process.argv.slice(2)).catch(e => { console.error(e); process.exitCode = 1; });
}
module.exports = { generate };

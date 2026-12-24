// Points /get/mac at ONE concretely checked DMG, and nothing else.
//   node scripts/set_mac_dmg.mjs --dmg <file.dmg> --version 0.3.29 --date 2026-12-05 --expect-sha256 <sha from the approved native acceptance record> [--root <apps/website copy>] [--out <dir>]
// It reads the real file (SHA-256, bytes), then rewrites only: the "mac" entry, MAC_DMG and the "checksums" entry in
// worker/release-map.mjs, the DMG line in src/data/release-sums.json, the DMG file name and the "mac" facts in
// src/config.mjs. Windows, Linux, Android, the ZIP and every feed stay as they are. It uploads nothing: /get/mac
// leads to this DMG in the public GitHub release v<version>, so it has to be there under its name (npm run check:downloads).
// --out gets the new SHA256SUMS.txt and a list with both R2 keys, for a person with bucket rights.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync, statSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const arg = (n) => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : undefined; };
const root = resolve(arg('root') || new URL('..', import.meta.url).pathname.replace(/^\/(\w:)/, '$1'));
const expect = (arg('expect-sha256') || '').toLowerCase();
const dmgPath = arg('dmg'), version = arg('version'), date = arg('date'), out = arg('out');
if (!dmgPath || !/^\d+\.\d+\.\d+$/.test(version || '') || !/^\d{4}-\d{2}-\d{2}$/.test(date || '')) throw new Error('need --dmg, --version x.y.z and --date YYYY-MM-DD');
const bytes = statSync(dmgPath).size;
if (bytes < 1_000_000) throw new Error('refusing a DMG under 1 MB: a placeholder never goes into the map');
const sha = createHash('sha256').update(readFileSync(dmgPath)).digest('hex');
// The size floor is no proof of a signature or notarization: only the SHA-256 of the DMG that passed the approved native acceptance counts.
if (!/^[a-f0-9]{64}$/.test(expect) || expect !== sha) throw new Error('DMG SHA-256 does not match --expect-sha256 (the approved acceptance record): refusing');
const name = `Autark-${version}-mac-universal-notarized.dmg`;
const key = `v${version}/notarized-${sha.slice(0, 16)}.dmg`;

// release-sums.json: replace the DMG line in place (order is the order of SHA256SUMS.txt)
const sumsFile = join(root, 'src/data/release-sums.json');
const old = JSON.parse(readFileSync(sumsFile, 'utf8'));
const sums = Object.fromEntries(Object.entries(old).map(([k, v]) => (/-mac-universal-notarized\.dmg$/.test(k) ? [name, sha] : [k, v])));
if (!(name in sums)) throw new Error('no DMG line in release-sums.json to replace');
writeFileSync(sumsFile, JSON.stringify(sums, null, 2) + '\n');
const sumsText = Object.entries(sums).map(([n, s]) => `${s}  ${n}\n`).join('');
const sumsKey = `v${version}/SHA256SUMS-${createHash('sha256').update(sumsText).digest('hex').slice(0, 16)}-filename-v3.txt`;

// release-map.mjs
const mapFile = join(root, 'worker/release-map.mjs');
const map = (await import(pathToFileURL(mapFile).href + '?t=' + Date.now())).default;
const dmg = { key, name, bytes };
const next = { ...map, mac: dmg, checksums: { key: sumsKey, name: 'SHA256SUMS.txt', bytes: Buffer.byteLength(sumsText) } };
writeFileSync(mapFile, `// Reviewed download mapping. The Mac DMG is manual and separate (${version}); every other id is unchanged.\nexport default ${JSON.stringify(next, null, 2)};\n\n// The Mac DMG of this release, or null. It has no /get/ id of its own: only "mac" above can lead to it.\nexport const MAC_DMG = ${JSON.stringify(dmg, null, 2)};\n`);

// config.mjs: DMG file name and the "mac" facts only
const cfgFile = join(root, 'src/config.mjs');
let cfg = readFileSync(cfgFile, 'utf8');
const before = cfg;
cfg = cfg.replace(/macDmg: '[^']*'/, `macDmg: '${name}'`);
cfg = cfg.replace(/("mac": \{\s*"version": ")[^"]*("[,\s]*"date": ")[^"]*("[,\s]*"sizeMb": )\d+/, `$1${version}$2${date}$3${Math.round(bytes / 1e6)}`);
if (cfg === before) throw new Error('config.mjs did not change');
writeFileSync(cfgFile, cfg);

if (out) {
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'SHA256SUMS.txt'), sumsText);
  writeFileSync(join(out, 'UPLOAD-LIST.txt'), `${key}\t${bytes}\t${sha}\t(the DMG itself, never overwrite)\n${sumsKey}\t${Buffer.byteLength(sumsText)}\t(SHA256SUMS.txt in this folder)\n`);
}
console.log(JSON.stringify({ key, name, bytes, sha, sumsKey }, null, 2));

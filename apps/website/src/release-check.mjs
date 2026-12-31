import map, { MAC_DMG } from '../worker/release-map.mjs';
import { release } from './config.mjs';
import { createHash } from 'node:crypto';

// Fail before writing anything if the release map and the facts that the site advertises diverge.
export function validateRelease(rel, plan = map, dmg = MAC_DMG) {
  const { files, macDownload } = release;
  for (const [id, file, facts] of [
    ['windows', files.windows, rel.windows],
    ['mac', macDownload.file, rel.mac],
    ['mac-zip', files.macZip, rel.macZip || rel.mac],
    ['linux', files.linux, rel.linux],
    ['linux-deb', files.linuxDeb, rel.linuxDeb],
    ['android', files.android, rel.android],
    ['android-lite', files.android, rel.android],
    ['android-full', files.android, rel.android],
  ]) {
    const object = plan[id];
    if (!object || object.name !== file || !(object.key.endsWith('/' + file) || (id === 'mac' && file === files.macDmg && object.key.endsWith('/notarized-' + rel.sums?.[file]?.slice(0, 16) + '.dmg')))  || !Number.isSafeInteger(object.bytes) || object.bytes <= 0 ||
        !facts?.version || !/^\d{4}-\d{2}-\d{2}$/.test(facts.date) || !Number.isInteger(facts.sizeMb) || !/^[a-f0-9]{64}$/.test(rel.sums?.[file] || '')) {
      throw new Error(`Invalid website release entry: ${id} (check the release map, release facts and SHA-256)`);
    }
  }
  const sums = plan.checksums;
  // A new checksum file is keyed by the hash of its own text, so a change to any line gives a new key and never overwrites an old one.
  const sumsText = Object.entries(rel.sums || {}).map(([n, s]) => `${s}  ${n}\n`).join('');
  const ownHash = createHash('sha256').update(sumsText).digest('hex').slice(0, 16);
  if (!(sums?.key.endsWith('/SHA256SUMS.txt') || sums?.key.endsWith('/SHA256SUMS-notarized-' + rel.sums?.[files.macDmg]?.slice(0, 16) + '-filename-v2.txt') || sums?.key.endsWith('/SHA256SUMS-' + ownHash + '-filename-v3.txt')) || sums.name !== 'SHA256SUMS.txt' || !Number.isSafeInteger(sums.bytes) || sums.bytes <= 0) {
    throw new Error('Invalid website release entry: checksums');
  }
  for (const [a, b] of [...(macDownload.file === files.macZip ? [['mac', 'mac-zip']] : []), ['android', 'android-lite'], ['android', 'android-full']]) {
    if (plan[a].key !== plan[b].key || plan[a].bytes !== plan[b].bytes) throw new Error(`Release map aliases differ: ${a}, ${b}`);
  }
  // The DMG can be stored and listed in the checksums while /get/mac still serves the ZIP, but never only one of the two.
  const listed = rel.sums[files.macDmg];
  // The DMG sits in the folder of its own version, which may be newer than the ZIP's.
  const prefix = `v${rel.mac.version}/`;
  if (dmg ? dmg.name !== files.macDmg || ![prefix + files.macDmg, prefix + 'notarized-' + listed?.slice(0, 16) + '.dmg'].includes(dmg.key) || !Number.isSafeInteger(dmg.bytes) || dmg.bytes <= 0 || !/^[a-f0-9]{64}$/.test(listed || '') : listed !== undefined) {
    throw new Error('MAC_DMG in the release map and the DMG line in release-sums.json do not match');
  }
  if (macDownload.file === files.macDmg && (plan.mac.key !== dmg?.key || plan.mac.bytes !== dmg.bytes)) throw new Error('/get/mac serves the DMG but is not the stored MAC_DMG');
}

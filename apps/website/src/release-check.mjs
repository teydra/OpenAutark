import map from '../worker/release-map.mjs';
import { release } from './config.mjs';

// Fail before writing anything if the R2 map and the facts that the site advertises diverge.
export function validateRelease(rel, plan = map) {
  const { files, macDownload } = release;
  for (const [id, file, facts] of [
    ['windows', files.windows, rel.windows],
    ['mac', macDownload.file, rel.mac],
    ['mac-zip', files.macZip, rel.mac],
    ['linux', files.linux, rel.linux],
    ['android', files.android, rel.android],
    ['android-lite', files.android, rel.android],
    ['android-full', files.androidFull, rel.android],
  ]) {
    const object = plan[id];
    if (!object || object.name !== file || !object.key.endsWith('/' + file) || !Number.isSafeInteger(object.bytes) || object.bytes <= 0 ||
        !facts?.version || !/^\d{4}-\d{2}-\d{2}$/.test(facts.date) || !Number.isInteger(facts.sizeMb) || !/^[a-f0-9]{64}$/.test(rel.sums?.[file] || '')) {
      throw new Error(`Invalid website release entry: ${id} (check the R2 map, release facts and SHA-256)`);
    }
  }
  const sums = plan.checksums;
  if (!sums?.key.endsWith('/SHA256SUMS.txt') || sums.name !== 'SHA256SUMS.txt' || !Number.isSafeInteger(sums.bytes) || sums.bytes <= 0) {
    throw new Error('Invalid website release entry: checksums');
  }
  for (const [a, b] of [...(macDownload.file === files.macZip ? [['mac', 'mac-zip']] : []), ['android', 'android-lite']]) {
    if (plan[a].key !== plan[b].key || plan[a].bytes !== plan[b].bytes) throw new Error(`R2 aliases differ: ${a}, ${b}`);
  }
}

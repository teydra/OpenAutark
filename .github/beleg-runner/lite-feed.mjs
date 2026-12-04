import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const origin = 'https://github.com/teydra/OpenAutark/releases';
export const targetSha = '05df7d4b3294560a43c7e1b42002135a7f918dd3602ef9d87a32405455c8e24c';
export const baseSha = '5b35df52b86b9743d08a8890b8a293e95038809d2adffa626f2d6e9cb42e78c0';
const targetSigner = '2132acbbdef9e40be07647b82c2d2282f3ae04ef51e99633bb9c8d3fe2001c95';
export async function feedGate(phase, out) {
  const snapshot = { checkedUtc: new Date().toISOString(), reachable: false, matches: false };
  try {
    const res = await fetch(origin + '/latest/download/latest-android-lite.json',
      { signal: AbortSignal.timeout(20000), headers: { 'cache-control': 'no-cache' } });
    if (res.ok) {
      const d = await res.json();
      const safe = (v, re) => typeof v === 'string' && re.test(v) ? v : null;
      Object.assign(snapshot, {
        reachable: true, versionCode: Number.isSafeInteger(d.versionCode) ? d.versionCode : null,
        versionName: safe(d.versionName, /^\d{1,4}\.\d{1,4}\.\d{1,4}$/),
        sha256: safe(d.sha256, /^[0-9a-f]{64}$/),
        lite: d.channel === 'lite',
        targetAsset: d.url === origin + '/download/v0.3.28/autark-android-lite.apk',
        targetSigner: d.signer === targetSigner,
        targetSize: d.bytes === 6353668,
      });
      snapshot.matches = snapshot.versionCode === 31 && snapshot.versionName === '0.3.28' && snapshot.sha256 === targetSha
        && snapshot.lite && snapshot.targetAsset && snapshot.targetSigner && snapshot.targetSize;
    }
  } catch { /* Do not print raw payload, redirects or network error. */ }
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'feed-' + phase + '.json'), JSON.stringify(snapshot, null, 2));
  if (!snapshot.matches) throw new Error('Public Lite feed unreachable or no longer 0.3.28');
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const phase = process.argv[2];
  if (!['before', 'after'].includes(phase)) process.exit(1);
  try {
    await feedGate(phase, join(process.env.RUNNER_TEMP, 'public-evidence'));
    console.log('Expected Lite 0.3.28 feed verified.');
  } catch {
    console.error('Public Lite feed unreachable or different; no valid 0.3.28 conclusion.');
    process.exitCode = 1;
  }
}

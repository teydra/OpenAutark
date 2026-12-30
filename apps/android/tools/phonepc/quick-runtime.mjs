// A runtime whose OpenAI is on this machine, for moon-key.mjs. The product has no switch for that address, and none may come (live-runtime.mjs
// says why). So the proof changes it in its own copy of the built runtime, and stops when the address or the quick press's own check of the
// host is not there any more: then a press would go to the real service, or to nobody.
// Owns: these two places and that copy. Never: the product's own archive.
// Run: node quick-runtime.mjs <folder of an unpacked runtime, with app/>   (voice/live-apk.sh packs it into the app after that)

import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const QUICK_PORT = 20_993; // built into the copy, and the same number on the phone by adb reverse
const PLACES = [
  ['the service’s address', /https:\/\/api\.openai\.com\/v1(?=["'`])/g, `http://127.0.0.1:${QUICK_PORT}/v1`], // shared/model/providers-connect.ts, engines/http/common.ts
  ['the host a quick press insists on', /(\.hostname\s*===?\s*)(["'`])api\.openai\.com\2/g, '$1$2127.0.0.1$2'], // moonwalk/ask-quick.ts
];

/** Both places in every script under `folder`/app; says how often each was found. */
export function leadHere(folder) {
  const found = PLACES.map(() => 0);
  for (const entry of readdirSync(path.join(folder, 'app'), { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !/\.[cm]?js$/.test(entry.name) || entry.parentPath.includes('node_modules')) continue;
    const file = path.join(entry.parentPath, entry.name), was = readFileSync(file, 'utf8');
    let now = was;
    PLACES.forEach(([, place, here], at) => { found[at] += [...now.matchAll(place)].length; now = now.replace(place, here); });
    if (now !== was) writeFileSync(file, now);
  }
  const gone = PLACES.filter((_, at) => !found[at]).map(([name]) => name);
  if (gone.length) throw new Error(`the runtime has changed; not found: ${gone.join(', ')}`);
  return PLACES.map(([name], at) => `${name}: ${found[at]}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (!process.argv[2]) { console.error('usage: node quick-runtime.mjs <folder of an unpacked runtime>'); process.exit(2); }
  for (const line of leadHere(path.resolve(process.argv[2]))) console.log(`leads here now: ${line}`);
}

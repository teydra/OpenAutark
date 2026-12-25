// A runtime whose ChatGPT is on this machine, for voice.mjs --live. The product has no switch for these addresses, and none may come: it
// would be a door through which a login could be sent somewhere else. So the proof changes them in its own copy of the built runtime, and
// stops when one of them is not there any more or an unknown one has come: then the call would go to the real service.
// Owns: which addresses these are, that copy, and the stand-in for the program `codex` on the office PC. Never: the product's own archive.
// Run: node live-runtime.mjs <folder of an unpacked runtime, with app/>   (voice/live-apk.sh packs it into the app after that)

import { chmodSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const LIVE_PORT = 20_991; // built into the copy, and the same number on the phone by adb reverse
const HERE = `127.0.0.1:${LIVE_PORT}`;
const ADDRESSES = [ // everything a call or a plan login is sent to: calls/voice/live-webrtc.ts, voice/plan-transcribe.ts, engines/lean-codex.ts
  ['https://chatgpt.com/backend-api/codex/realtime/calls', `http://${HERE}/backend-api/codex/realtime/calls`],
  ['wss://api.openai.com/v1/live/', `ws://${HERE}/v1/live/`],
  ['https://api.openai.com/v1/live/sessions', `http://${HERE}/v1/live/sessions`], // the same voice with a key of one's own: none is set here, and the stand-in knows no such path
  ['https://chatgpt.com/backend-api/transcribe', `http://${HERE}/backend-api/transcribe`],
  ['https://chatgpt.com/backend-api/codex/responses', `http://${HERE}/backend-api/codex/responses`],
];

/** Every address in every script under `folder`/app; says how often each was found. */
export function leadHere(folder) {
  const found = new Map(ADDRESSES.map(([address]) => [address, 0])), left = [];
  for (const entry of readdirSync(path.join(folder, 'app'), { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !/\.[cm]?js$/.test(entry.name) || entry.parentPath.includes('node_modules')) continue;
    const file = path.join(entry.parentPath, entry.name), was = readFileSync(file, 'utf8');
    let now = was;
    for (const [address, here] of ADDRESSES) { const parts = now.split(address); found.set(address, found.get(address) + parts.length - 1); now = parts.join(here); }
    for (const [other] of now.matchAll(/(?:https|wss):\/\/(?:chatgpt\.com\/backend-api|api\.openai\.com\/v1\/live\/)[^\s'"`]*/g)) left.push(`${entry.name}: ${other}`);
    if (now !== was) writeFileSync(file, now);
  }
  const gone = [...found].filter(([, times]) => !times).map(([address]) => address);
  if (gone.length || left.length) throw new Error(`the runtime's ChatGPT addresses have changed; not found: ${gone.join(', ') || 'none'}; unknown: ${left.join(', ') || 'none'}`);
  return [...found].map(([address, times]) => `${address}: ${times}`);
}

/** A folder for the front of the office PC's PATH with a `codex` in it that signs in with `login` (inventedLogin().file). */
export function codexIn(folder, login) {
  mkdirSync(folder, { recursive: true });
  const kept = path.join(folder, 'login.json'), program = path.join(folder, 'codex');
  writeFileSync(kept, JSON.stringify(login, null, 2));
  writeFileSync(program, `#!/bin/sh\nexec '${process.execPath}' '${fileURLToPath(new URL('./voice/live-codex.mjs', import.meta.url))}' '${kept}' "$@"\n`);
  chmodSync(program, 0o755);
  return folder;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (!process.argv[2]) { console.error('usage: node live-runtime.mjs <folder of an unpacked runtime>'); process.exit(2); }
  for (const line of leadHere(path.resolve(process.argv[2]))) console.log(`leads here now: ${line}`);
}

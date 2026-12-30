// Whether the packaged app's own Node reaches the public relays, run once on each side (ELECTRON_RUN_AS_NODE, bundled
// as build.mjs bundles the runtime): the two find each other over the finder of runtime/devices/lines.ts, and it counts
// the relay names inside the runtime bundle of the package. No screen dials a relay by itself, so this asks directly.
// Owns: that one exchange. Never: a pairing, a device, anything stored.
//
//   probe.mjs <root hex> <own place hex> <other place hex>   prints one JSON line

import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { openFinder } from '../../src/runtime/devices/lines.ts';
import relays from '../../src/shared/link/find/relays-v1.json' with { type: 'json' };

const bytes = (text: string) => Uint8Array.from(Buffer.from(text, 'hex'));
const [root = '', mine = '', theirs = ''] = process.argv.slice(2);

const runtime = readFileSync(path.join(path.dirname(process.execPath), 'resources', 'app.asar', 'app', 'runtime.mjs'), 'utf8');
const listed = relays.filter((host) => runtime.includes(host)).length;

let heard = 0;
let sent = 0;
let first = 0;
const started = Date.now();
const finder = openFinder({ warn: () => undefined }, Uint8Array.from(randomBytes(32)));
const way = finder.way({ root: bytes(root), mine: bytes(mine), theirs: bytes(theirs), takes: ['hello'], read: () => { heard++; first ||= Date.now(); } });
const hello = (): void => {
  void way.send({ t: 'hello', n: randomBytes(16).toString('hex'), relays: 1 }).then((left) => { if (left) sent++; });
};

const done = (): void => {
  console.log(`@@${JSON.stringify({ listed, relays: relays.length, sent, heard, open: finder.state().open.length, stands: way.stands(), seconds: first ? Math.round((first - started) / 1000) : null })}`);
  finder.stop();
  process.exit(0);
};

hello();
setInterval(() => {
  hello();
  // The other side may have started later: it keeps being told for a while after it was heard here.
  if (first && Date.now() - first > 20_000) done();
}, 4_000);
setTimeout(done, 150_000);

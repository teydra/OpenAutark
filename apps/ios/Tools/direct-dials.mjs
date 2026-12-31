// Only the direct connection, again and again: the desktop's own client finds a company by its ID at the real meeting server, opens the
// data channel and closes it. It asks to join nothing, so it uses up no join. Prints outcomes, no address and no ID.
// usage: node direct-dials.mjs <apps/desktop folder> <setup.json with id and link> <how many>
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [desk, setup, times = '6'] = process.argv.slice(2);
const load = (p) => import(pathToFileURL(resolve(desk, 'src', p)).href);
const { RelayClient } = await load('runtime/devices/rendezvous/relay-client.ts');
const { generateEd25519, rawPublic, signEd25519 } = await load('runtime/devices/keys.ts');
const { DEFAULT_RELAY } = await load('shared/model/relay.ts');
const { id, link } = JSON.parse(readFileSync(setup, 'utf8').replace(/^\uFEFF/, ''));
const company = link?.split('#')[1];
const none = () => undefined;
const log = { debug: none, info: none, warn: none, error: none };
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

let ok = 0;
for (let i = 1; i <= Number(times); i++) {
  const keys = generateEd25519();
  let step = 'server', started = Date.now(), line;
  const client = new RelayClient({
    identity: { publicKey: rawPublic(keys.publicKey), sign: (d) => signEd25519(keys.privateKey, d) }, log,
    events: { changed: none, presence: none, incoming: (s) => s.close(), pair: async () => ({}) },
  });
  try {
    client.configure(DEFAULT_RELAY);
    for (let k = 0; client.state().status !== 'connected'; k++) { if (k > 300) throw new Error('no server'); await pause(100); }
    step = 'find';
    const [entry] = await client.find(id, undefined, company ? { company } : undefined);
    if (!entry) throw new Error('not found');
    const peer = await client.intros.take(entry.fp, entry.box);
    step = 'direct'; started = Date.now();
    const socket = await client.intros.dial(peer.fp, peer.pub);
    ok++;
    line = `ok in ${Date.now() - started} ms`;
    socket.close();
  } catch (error) {
    line = `FAILED at ${step} after ${Date.now() - started} ms (${String(error.details?.code ?? error.message).replace(/[^a-z _().]/gi, '').slice(0, 60)})`;
  }
  console.log(`REVIEWER-E2E dial ${i} at ${new Date(started).toISOString().slice(11, 19)}: ${line}`);
  client.stop();
  await pause(4000);
}
console.log(`REVIEWER-E2E dials: ${ok} of ${times} connected`);
process.exit(0);

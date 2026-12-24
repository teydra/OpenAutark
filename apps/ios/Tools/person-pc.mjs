// The PCs of the talk about My ID (RealPersonInteropTests.swift): the desktop's own code (apps/desktop/src/runtime/person) in folders of
// its own in the temp folder, and the REAL meeting server's code (services/remote-relay) with its numbers in memory, put together by the
// helpers of the desktop's own tests (apps/desktop/test/unit/person). Nothing is built and nothing under apps/desktop is changed.
// The Swift test asks for something by a file and gets a file back, one after the other, so no port and no window is needed:
//   <out-dir>/ask-<n>.json     {do: "starts", name: "Office", …}
//   <out-dir>/answer-<n>.json  {ok: …} or {error: "…"}
//   <out-dir>/ready            it is there; <out-dir>/stop: everything ends and every folder of it goes
// Both folders' contents are made up for one run. What it prints names only what was asked: no number, no key.
// The own network is this machine alone (127.0.0.1), at the port the app uses.
//
// usage: node person-pc.mjs <checkout-root> <out-dir>     (Node 24; `ws` where apps/desktop finds it)
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

if (!process.argv[2] || !process.argv[3]) { console.error('usage: node person-pc.mjs <checkout-root> <out-dir>'); process.exit(2); }
const desktop = path.join(path.resolve(process.argv[2]), 'apps', 'desktop');
const out = path.resolve(process.argv[3]);
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const code = (...parts) => import(pathToFileURL(path.join(desktop, ...parts)).href);
const tests = (name) => code('test', 'unit', 'person', name);
const { home, press, until } = await tests('homes.ts');
const { meetingServer, stranger } = await tests('meeting-server.ts');
const { Near } = await code('src', 'runtime', 'person', 'near.ts');
const { fingerprintOf, fromB64url } = await code('src', 'runtime', 'devices', 'keys.ts');

const ends = [];
const t = { after: (end) => ends.push(end) }; // all that the desktop's helpers ask of a test
const homes = new Map();
const at = await meetingServer(t);

const NOWHERE = 'ws://127.0.0.1:9';
const timers = { set: (run, ms) => setTimeout(run, ms), clear: (timer) => clearTimeout(timer) };
/** The own network of each PC, by its name: where it listens is known only once it does. */
const nets = new Map();
const own = (name) => (hear) => {
  const net = new Near({ clock: { now: Date.now }, timers, may: async () => true, bind: '127.0.0.1', targets: () => ['127.0.0.1'] }, hear);
  nets.set(name, net);
  return net;
};
/** Which ways a PC has: the meeting server, the own network. */
const ways = (name, { server = true, near = false }) => ({ relay: { url: server ? at.url : NOWHERE, random: () => 0 }, near: near ? own(name) : undefined });
const the = (name) => { const one = homes.get(name); if (!one) throw new Error(`there is no ${name}`); return one; };
const said = (one, words) => one.lines.some((line) => words.some((word) => word && line.includes(word)));

const does = {
  server: () => ({ url: at.url }),
  /** What the server holds: the state of each number, and whether one of `words` stands in its log. */
  holds: ({ words = [] }) => ({ states: [...at.records.values()].map(({ state }) => state), said: at.lines.some((line) => words.some((word) => line.includes(word))) }),
  starts: async ({ name, ...which }) => {
    const one = await home(t, name, at, ways(name, which));
    homes.set(name, one);
    await one.service.start();
    return {};
  },
  /** Autark on this PC ends and starts again, with other ways. */
  restarts: async ({ name, ...which }) => { await the(name).restart(ways(name, which)); return {}; },
  rests: ({ name }) => { the(name).stop(); return {}; },
  /** What its page shows, what only its store knows, and where it listens in the own network; `words`: whether one of them stands in its log. */
  tells: async ({ name, words = [] }) => {
    const one = the(name);
    const { me, root } = one.pc.store.look();
    return { page: await one.get(), me, root, door: nets.get(name)?.places()[0], said: said(one, words) };
  },
  /** Lets a device in that gave its word, and gives the list it gets for that. Joining's own talk comes later; here the services rest. */
  letsIn: async ({ name, key, join, sig }) => {
    const one = the(name);
    one.stop();
    await one.pc.speak();
    const entry = one.pc.speaker.letIn({ key, join, sig });
    const given = typeof entry === 'object' ? one.pc.speaker.give(key) : undefined;
    one.pc.speaker.release();
    await one.restart();
    if (!given || !('list' in given)) throw new Error(`not let in: ${JSON.stringify(entry)}`);
    return { list: given.list };
  },
  /** A new key of this PC and its word for the device `by`. */
  asksIn: async ({ name, root, by }) => {
    const one = the(name);
    one.stop();
    await one.pc.speak({ anew: true });
    if (one.pc.is === 'in') one.pc.speaker.leave();
    const key = await one.pc.speaker.newKey();
    const join = randomBytes(16).toString('base64url');
    const word = one.pc.speaker.joinBy({ root, by, join });
    if (typeof word === 'string') throw new Error(`no word: ${word}`);
    return { key, join, sig: word.sig };
  },
  joined: async ({ name, list }) => {
    const one = the(name);
    const is = one.pc.speaker.joined(list);
    one.pc.speaker.release();
    await one.restart();
    return { is };
  },
  removes: async ({ name, key }) => {
    const { service } = the(name);
    const asked = service.falls(key);
    return { asked, removed: await service.remove({ key, asked, mine: [] }, press()) };
  },
  /** Somebody who knows a number and is not in: what the server says about it, and what a tunnel to `to` comes to. */
  stranger: async ({ number, to }) => {
    const other = await stranger(t, at.url);
    return { found: await other.ask({ t: 'find', id: number }), opened: await other.ask({ t: 'open', to: fingerprintOf(fromB64url(to)), e: 'x', es: 'y' }) };
  },
};

const put = (name, value) => { writeFileSync(path.join(out, `${name}.new`), value); renameSync(path.join(out, `${name}.new`), path.join(out, name)); };
const stop = path.join(out, 'stop');
put('ready', '');
console.log('ready');

for (let n = 1, end = Date.now() + 15 * 60_000; !existsSync(stop) && Date.now() < end;) {
  const ask = path.join(out, `ask-${n}.json`);
  if (!existsSync(ask)) { await new Promise((resolve) => setTimeout(resolve, 10)); continue; }
  const { do: what, ...rest } = JSON.parse(readFileSync(ask, 'utf8'));
  let answer;
  try {
    if (!Object.hasOwn(does, what)) throw new Error('that is not known here');
    answer = { ok: await does[what](rest) };
  } catch (error) { answer = { error: String(error?.message ?? error) }; }
  console.log(`${n} ${what} ${rest.name ?? ''} ${answer.error ? 'failed' : 'done'}`);
  put(`answer-${n}.json`, JSON.stringify(answer));
  n += 1;
}
for (const one of homes.values()) one.stop();
for (const end of ends.reverse()) try { await end(); } catch (error) { console.error(`at the end: ${error?.code ?? error?.name}`); }
rmSync(out, { recursive: true, force: true, maxRetries: 5 });
process.exit(0);

// The phone's pairing (relay/find/Pairing) against the PC's own (runtime/devices/typed.ts), 29.12.2026: a new device, a friend and a
// company, by number, QR code and join code, each of the two on either side; over small relays and by /pair on this PC alone. Real
// time, real sockets, no server of anybody. PairWithPc.java is the phone; its relays are dialed by both.
// usage: node --test-force-exit apps/android/test/relay/find/with-pc-pair.mjs <java> <classpath> [<repo>]
//   classpath: PairWithPc and what it needs, with BouncyCastle; repo: where node_modules is, when not here
// Owns: the scripts and every check. Never: a second way to pair; what a word holds comes from test/link-vectors/proof-v2.json.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';

const [java, classpath, repo] = process.argv.slice(2);
if (!java || !classpath) { console.error('usage: node --test-force-exit <this file> <java> <classpath> [<repo>]'); process.exit(2); }
const desk = path.join(path.resolve(repo ?? path.join(import.meta.dirname, '../../../../..')), 'apps/desktop');
const desktop = (file) => import(pathToFileURL(path.join(desk, file)).href);
const { WebSocket } = createRequire(path.join(desk, 'package.json'))('ws');
const { Pairing, PAIR_PATH } = await desktop('src/runtime/devices/typed.ts');
const { Finder } = await desktop('src/shared/link/find/finder.ts');
const { qrText, readQr } = await desktop('src/shared/link/find/links.ts');
const { addOf, addText, digitsSecret } = await desktop('src/shared/link/typed/proof.ts');
const { hex, random } = await desktop('src/shared/bytes.ts');
const { key } = await desktop('test/unit/person/people.ts');

const timers = { set: (run, ms) => setTimeout(run, ms), clear: (timer) => clearTimeout(timer) };
const vectors = JSON.parse(readFileSync(path.join(desk, 'test/link-vectors/proof-v2.json'), 'utf8'));
const RIGHT = '4071';

async function until(what, holds, ms = 60_000) {
  for (const end = Date.now() + ms; Date.now() < end;) {
    const found = await holds();
    if (found) return found;
    await new Promise((done) => { setTimeout(done, 100); });
  }
  assert.fail(`it did not come: ${what}`);
}

// ---------------------------------------------------------------- the phone

const child = spawn(java, ['-Xmx200m', '-cp', classpath, 'com.teydralab.autark.android.relay.find.PairWithPc'], { stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true });
const waiting = new Map();
let commands = 0;
createInterface({ input: child.stdout }).on('line', (line) => {
  const { n, broken, ...answer } = JSON.parse(line), { what, done, fail } = waiting.get(n);
  waiting.delete(n);
  if (broken) fail(new Error(`${what}: ${broken}`)); else done(answer);
});
const tell = (what, phone, more = {}) => new Promise((done, fail) => {
  const n = commands++;
  waiting.set(n, { what, done, fail });
  child.stdin.write(`${JSON.stringify({ n, do: what, phone, ...more })}\n`);
});
let phones = 0;

async function phoneSide() {
  const name = `phone ${phones++}`;
  const { relays, at } = await tell('open', name);
  return {
    relays, at,
    hush: (ms) => tell('hush', name, { ms }),
    listen: (how) => tell('listen', name, how),
    ask: async (how) => (await tell('ask', name, { places: [], ...how })).q,
    enter: async (q, digits) => (await tell('enter', name, { q, digits })).entered,
    decline: (q) => tell('decline', name, { q }),
    state: () => tell('state', name),
    close: () => tell('close', name),
  };
}

// ---------------------------------------------------------------- the PC, with the same words

async function pcSide(relays, hush) {
  const state = { asked: [], over: [], met: [], kept: [], backs: [], wrongs: [], came: 0, gone: 0, sent: 0 };
  const world = {
    timers, now: () => Date.now(), date: async () => Math.floor(Date.now() / 1000), report: (error) => { state.fault = String(error); },
    dial(host, on) {
      const ws = new WebSocket(relays[host], { perMessageDeflate: false });
      ws.on('open', on.open);
      ws.on('message', (data) => on.text(String(data)));
      ws.on('pong', on.pong);
      ws.on('close', on.close);
      ws.on('error', () => {});
      return {
        send: (text) => { if (text.startsWith('["EVENT"')) state.sent++; if (ws.readyState === WebSocket.OPEN) ws.send(text); },
        ping: () => { if (ws.readyState === WebSocket.OPEN) ws.ping(); },
        close: () => ws.terminate(),
      };
    },
  };
  const finder = new Finder(world, Object.keys(relays), random(32));
  const pairing = new Pairing({ timers, now: () => Date.now(), finding: { way: (spec) => finder.way(spec), seconds: () => finder.seconds(), onChange: () => () => {} } });
  const http = createServer();
  http.on('upgrade', (request, socket, head) => { if (request.url === PAIR_PATH && pairing.upgrade(request, socket, head, () => { state.gone++; })) state.came++; });
  await new Promise((done) => { http.listen(0, '127.0.0.1', done); });
  const met = ({ taker, session, q }) => state.met.push({ id: taker.id, key: taker.key, join: session.join, session: hex(session.session), q: hex(q) });
  let listening;
  return {
    at: `127.0.0.1:${http.address().port}`,
    async listen({ root, takes, me, id, chain, answer, list, hush: lost }) {
      const to = root.person ? { number: root.person, whose: 'person' } : root.company ? { number: root.company, whose: 'company' } : root.qr ? { qr: readQr(root.qr).value } : { code: root.code };
      listening = await pairing.listen({
        root: to, takes, places: 3, me: { key: me.pub, sign: me.sign }, who: () => ({ id, chain }),
        async admit(asked, mine, on) {
          met(on);
          if (lost) await hush(lost);
          if (asked.want !== 'device') return answer;
          const { taker, session: { join } } = on;
          return { ...answer, list: [...list, addOf(taker, mine.key, join, me.sign(addText(taker.id, taker.key, mine.key, join)), mine.joinSig)] };
        },
        back: (note) => { state.backs.push(note); },
        changed: () => { if (listening) state.asked = listening.desk.list(); },
        came: () => {},
        over: (_asked, end) => { state.over.push(end.ok ? 'in' : end.why); },
      });
    },
    async ask({ want, number, digits, qr, code, me, about, back, places = [], hush: lost }) {
      const read = qr && readQr(qr);
      const asking = await pairing.ask({
        want, kind: 'pc', to: number ? { number, digits } : read ? { qr: read.value, fingerprint: read.fingerprint } : { code }, places,
        me: { key: me.pub, sign: me.sign }, about, wrong: (left) => { state.wrongs.push(left); },
        async keep(done, on) { met(on); state.kept.push(done); if (lost) await hush(lost); return back; },
      });
      void asking.end.then((end) => { state.end = end.ok ? 'in' : end.why; });
      return asking.q;
    },
    enter: (q, digits) => listening.desk.enter(q, digitsSecret(digits)),
    decline: (q) => listening.desk.decline(q),
    state: async () => ({ ...state, asked: listening?.desk.list() ?? [] }),
    close() { listening?.close(); pairing.stop(); finder.stop(); http.close(); http.closeAllConnections(); },
  };
}

// ---------------------------------------------------------------- a pairing

/** What both sides say, from the vectors: only the list of a new device is made for this pairing. */
function words(want) {
  const one = vectors.ceremonies.find((ceremony) => ceremony.want === want);
  const word = (from, w) => { const { w: _w, ...rest } = one.words.find((line) => line.from === from && line.word.w === w)?.word ?? {}; return rest; };
  const { proof: _p, key: _k, sig: _s, joinSig: _j, ...about } = word('asker', 'mine');
  const { id, chain } = word('taker', 'who');
  const { list, ...answer } = word('taker', 'done');
  const seed = (name) => { const me = key(name); return { me, seed: hex(me.seed) }; };
  const back = want === 'person' ? { back: { w: 'done', ...word('asker', 'done') } } : {};
  return {
    number: one.began.sought.number, fingerprint: new Uint8Array(Buffer.from(one.began.sought.fingerprint, 'hex')), code: one.began.last43,
    asks: { want, about, ...back, ...seed(one.asker) },
    takes: { takes: [want], id, chain, answer: want === 'device' ? answer : { ...answer, ...(list ? { list } : {}) }, ...(want === 'device' ? { list: list.slice(0, -1) } : {}), ...seed(one.taker) },
  };
}

const plain = ({ me: _me, ...how }) => how; // the phone gets the seed

/** `asker`: phone or pc. `by`: number, qr or code. `home`: the relays pass nothing, the two know the address. */
async function pair(t, { asker, want, by, digits = RIGHT, home = false, asks = {}, takes = {} }) {
  const phone = await phoneSide();
  const pc = await pcSide(phone.relays, phone.hush);
  t.after(async () => { pc.close(); await phone.close(); });
  if (home) await phone.hush(600_000);
  const [wants, lets] = asker === 'phone' ? [phone, pc] : [pc, phone];
  const say = words(want);
  const qr = by === 'qr' && qrText({ want, fingerprint: say.fingerprint, value: random(16), at: home ? [lets.at] : [] });
  const root = by === 'number' ? { [want === 'company' ? 'company' : 'person']: say.number } : qr ? { qr } : { code: say.code };
  const to = by === 'number' ? { number: say.number, digits } : root;
  const [listens, wanted] = [{ root, ...say.takes, ...takes }, { ...to, ...say.asks, places: home ? [lets.at] : [], ...asks }];
  await lets.listen(lets === phone ? plain(listens) : listens);
  const q = await wants.ask(wants === phone ? plain(wanted) : wanted);
  const heard = async () => (await lets.state()).asked.find((one) => one.q === q);
  return { phone, pc, wants, lets, q, heard, say };
}

/** Both sides are in, and hold the same. */
async function isIn({ wants, lets, q, say }, want) {
  const there = await until('the asker is in', async () => { const state = await wants.state(); return state.end && state; }, 100_000);
  assert.equal(there.end, 'in');
  const here = await until('the taker let it in', async () => { const state = await lets.state(); return state.over.length && state; });
  assert.deepEqual(here.over, ['in']);
  assert.deepEqual([there.kept.length, there.met.length, here.met.length], [1, 1, 1], 'kept once, let in once');
  assert.deepEqual(there.met, here.met, 'the same other side, session and join on both');
  assert.equal(here.met[0].q, q);
  const { w, list, ...done } = there.kept[0], { list: canned, ...answer } = say.takes.answer;
  assert.equal(w, 'done');
  assert.deepEqual(done, answer, 'every word as it was given');
  if (want === 'device') assert.deepEqual([list.length, list.at(-1).key], [say.takes.list.length + 1, say.asks.me.pub]);
  else assert.deepEqual(list, canned);
  if (want === 'person') await until('the friend\'s note went back', async () => (await lets.state()).backs.length === 1);
  return { there, here };
}

test('the phone and the PC pair', { concurrency: 4 }, async (all) => {
  all.after(() => { child.stdin.end(); });
  const jobs = [], only = process.env.ONLY ?? ''; // ONLY="phone asks": just those
  const run = (name, how, then) => { if (name.includes(only)) jobs.push(all.test(name, async (t) => then(await pair(t, how), how))); };
  for (const asker of ['phone', 'pc']) {
    const taker = asker === 'phone' ? 'pc' : 'phone';
    for (const want of ['device', 'person', 'company']) {
      run(`${asker} asks for ${want}, ${taker} types the right digits`, { asker, want, by: 'number' }, async (on) => {
        const asked = await until('the request', on.heard);
        assert.deepEqual([asked.want, asked.kind, asked.left], [want, asker === 'pc' ? 'pc' : 'phone', 3]);
        assert.equal(await on.lets.enter(on.q, RIGHT), 'right');
        await isIn(on, want);
      });
      run(`${asker} asks for ${want} with a scan`, { asker, want, by: 'qr' }, (on) => isIn(on, want));
    }
    run(`${asker} asks for company with a join code`, { asker, want: 'company', by: 'code' }, (on) => isIn(on, 'company'));
    for (const want of ['device', 'company']) {
      run(`${asker} asks for ${want}, wrong digits three times`, { asker, want, by: 'number' }, async (on) => {
        await until('the request', on.heard);
        const said = [];
        for (const digits of ['0000', '0001', '0002']) said.push(await on.lets.enter(on.q, digits));
        assert.deepEqual(said, ['wrong', 'wrong', 'over']);
        const there = await until('the asker hears it', async () => { const state = await on.wants.state(); return state.end && state; });
        const here = await on.lets.state();
        assert.deepEqual([there.end, there.wrongs, there.kept, there.met], ['wrong', [2, 1], [], []]);
        assert.deepEqual([here.over, here.met, here.asked], [['wrong'], [], []]);
      });
      run(`${asker} asks for ${want}, the last word gets lost for 12 seconds`, { asker, want, by: 'number', takes: { hush: 12_000 } }, async (on) => {
        await until('the request', on.heard);
        assert.equal(await on.lets.enter(on.q, RIGHT), 'right');
        await isIn(on, want);
      });
      run(`${asker} asks for ${want} at home, no relay passes anything on`, { asker, want, by: 'number', home: true }, async (on) => {
        const asked = await until('the request', on.heard);
        assert.equal(asked.home ?? asked.lane === 'home', true);
        assert.equal(await on.lets.enter(on.q, '9999'), 'wrong');
        assert.equal(await on.lets.enter(on.q, RIGHT), 'right');
        await isIn(on, want);
        await until('the socket ends', async () => { const { came, gone } = await on.lets.state(); return came === 1 && gone === 1; });
      });
    }
    run(`${asker} scans a friend's code at home`, { asker, want: 'person', by: 'qr', home: true }, (on) => isIn(on, 'person'));
    run(`${asker} asks a friend, and the note that goes back gets lost for 12 seconds`, { asker, want: 'person', by: 'number', asks: { hush: 12_000 } }, async (on) => {
      await until('the request', on.heard);
      assert.equal(await on.lets.enter(on.q, RIGHT), 'right');
      await isIn(on, 'person');
    });
  }
  run('a phone that is asked says nothing before the digits, nor when the person says no', { asker: 'pc', want: 'device', by: 'number' }, async (on) => {
    await until('the request', on.heard);
    await new Promise((done) => { setTimeout(done, 12_000); });
    await on.lets.decline(on.q);
    await new Promise((done) => { setTimeout(done, 3_000); });
    const [phone, pc] = [await on.phone.state(), await on.pc.state()];
    assert.ok(pc.sent > 0);
    assert.equal(phone.events, pc.sent, 'every event at the relays is the PC\'s own');
    assert.deepEqual([phone.over, phone.met], [['stopped'], []]);
  });
  await Promise.all(jobs);
});

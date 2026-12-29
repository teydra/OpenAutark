// A phone joins a company (relay/PairLanes) whose PC is the PC's own code (runtime/remote with its company, numbers and phones),
// 29.12.2026: by number, QR code and join code without our server; wrong digits, a no, a cancel; both ways at
// once; and a PC with an Autark from before. Real time, real sockets, no server of anybody. JoinWithPc.java is the phone.
// usage: node --experimental-transform-types --test-force-exit apps/android/test/relay/with-pc-company.mjs <java> <classpath> [<repo>]
//   classpath: JoinWithPc and what it needs, with BouncyCastle; repo: where the PC's code and node_modules are, when not here
// Owns: the scenes and every check. Never: a second way to join, or the ceremony's own proof (find/with-pc-pair.mjs).

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { after, test } from 'node:test';
import { pathToFileURL } from 'node:url';

const [java, classpath, repo] = process.argv.slice(2);
if (!java || !classpath) { console.error('usage: node --test-force-exit <this file> <java> <classpath> [<repo>]'); process.exit(2); }
const desk = path.join(path.resolve(repo ?? path.join(import.meta.dirname, '../../../..')), 'apps/desktop');
const desktop = (file) => import(pathToFileURL(path.join(desk, file)).href);
const { WebSocket } = createRequire(path.join(desk, 'package.json'))('ws');
const { Finder } = await desktop('src/shared/link/find/finder.ts');
const { random } = await desktop('src/shared/bytes.ts');
const { stopAll, World } = await desktop('test/unit/company/rig.ts');

async function until(what, holds, ms = 60_000) {
  for (const end = Date.now() + ms; Date.now() < end;) {
    const found = await holds();
    if (found) return found;
    await new Promise((done) => { setTimeout(done, 100); });
  }
  assert.fail(`it did not come: ${what}`);
}

// ---------------------------------------------------------------- the phone

const child = spawn(java, ['-Xmx200m', '-cp', classpath, 'com.teydralab.autark.android.relay.JoinWithPc'], { stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true });
const waiting = new Map();
let commands = 0, phones = 0;
createInterface({ input: child.stdout }).on('line', (line) => {
  const { n, broken, ...answer } = JSON.parse(line), { what, done, fail } = waiting.get(n);
  waiting.delete(n);
  if (broken) fail(new Error(`${what}: ${broken}`)); else done(answer);
});
const tell = (what, more = {}) => new Promise((done, fail) => {
  const n = commands++;
  waiting.set(n, { what, done, fail });
  child.stdin.write(`${JSON.stringify({ n, do: what, ...more })}\n`);
});
const { hosts } = await tell('hosts');

/** Somebody types, scans or pastes `code` on a phone. */
async function phone(code, server = false) {
  const name = `phone ${phones++}`;
  await tell('join', { phone: name, code, server });
  const state = () => tell('state', { phone: name });
  return {
    state,
    stored: (yes) => tell('stored', { phone: name, yes }),
    cancel: () => tell('cancel', { phone: name }),
    shows: async (start) => (await until(`"${start}" on the phone`, async () => (await state()).shown.find((one) => one.startsWith(start)))).slice(start.length + 1),
    ends: () => until('the phone is done', async () => { const now = await state(); return now.why || now.paired ? now : undefined; }),
  };
}

// ---------------------------------------------------------------- the company's PC

const timers = { set: (run, ms) => setTimeout(run, ms), clear: (timer) => clearTimeout(timer) };
const finders = [], devs = [];
const net = {
  time: { get at() { return Date.now(); }, timers },
  finder() {
    const finder = new Finder({
      timers, now: () => Date.now(), date: async () => Math.floor(Date.now() / 1000), report: (error) => { console.error('the PC reports', error); },
      dial(host, on) {
        const ws = new WebSocket(hosts[host], { perMessageDeflate: false });
        ws.on('open', on.open);
        ws.on('message', (data) => on.text(String(data)));
        ws.on('pong', on.pong);
        ws.on('close', on.close);
        ws.on('error', () => {});
        return {
          send: (text) => { if (ws.readyState === WebSocket.OPEN) ws.send(text); },
          ping: () => { if (ws.readyState === WebSocket.OPEN) ws.ping(); },
          close: () => ws.terminate(),
        };
      },
    }, Object.keys(hosts), random(32));
    finders.push(finder);
    return finder;
  },
};
const arrived = []; // the PCs our server's way brought something to
const http = createServer((request, response) => {
  let text = '';
  request.on('data', (part) => { text += part; });
  request.on('end', async () => {
    const dev = devs[Number(request.url.slice(1))];
    arrived.push(dev);
    response.end(JSON.stringify(await dev.remote.handle(JSON.parse(text), { address: 'relay:phone' })));
  });
});
await new Promise((done) => { http.listen(0, '127.0.0.1', done); });

/** A PC with a company of its own. `old`: an Autark from before the ways without the server. */
async function company(options = {}) {
  const dev = await new World({ net, apart: true, realNumbers: true }).add('Home', 'http://192.168.1.2:8100', options);
  devs.push(dev);
  const rows = () => dev.remote.state().incoming;
  return {
    dev, rows,
    number: dev.company.ids().companyId,
    row: () => until('a request on the PC', () => rows()[0]),
    phones: () => dev.repo.list().filter((one) => one.kind === 'phone' && one.status !== 'revoked').map(({ name, publicKey }) => `${name} ${publicKey}`),
    /** Our server knows this PC and brings it each request. */
    async online() {
      const { box } = await tell('server', { at: `http://127.0.0.1:${http.address().port}/${devs.indexOf(dev)}` });
      const pub = Buffer.from(dev.identity.publicKey).toString('base64url'), cert = dev.company.cert();
      const boxSig = Buffer.from(dev.identity.sign(Buffer.from(`wf-relay-v1|box|${box}`))).toString('base64url');
      await tell('found', { entries: JSON.stringify([{ pub, as: 1, box, boxSig, cert }]) });
    },
  };
}
/** What Accept in the row does. */
const accept = async (at) => at.dev.remote.decide((await at.row()).id, true, { byHand: true });

/** The phone holds the company, the PC holds the phone, and it is the same phone and company. */
async function isIn(at, joined) {
  const now = await joined.ends();
  assert.ok(now.paired, `the phone joined: ${now.why}`);
  assert.equal(now.paired.company, at.dev.company.cert().company);
  assert.ok(now.paired.sameKey);
  await joined.stored(true);
  await until('the phone on the PC', () => at.phones().includes(`Pixel 8 ${now.key}`));
  assert.equal(at.dev.repo.list().find((one) => one.publicKey === now.key).id, now.paired.deviceId, 'both call the phone by the same id');
  await until('no request left on the PC', () => at.rows().length === 0);
  return now;
}

after(async () => {
  for (const dev of devs) { dev.remote.stop(); dev.pairing?.stop(); }
  for (const finder of finders) finder.stop();
  stopAll();
  http.close();
  child.stdin.end();
});

// ---------------------------------------------------------------- without our server

test('the number: the phone\'s four digits typed on the PC, then Accept', async () => {
  const at = await company(), isa = await phone(at.number);
  const four = await isa.shows('digits');
  assert.match(four, /^\d{4}$/);
  assert.equal((await at.row()).typed, 'digits');
  assert.equal(await at.dev.remote.decide((await at.row()).id, true, { code: four }), 'accept');
  await isa.shows('right');
  const row = at.rows()[0];
  assert.deepEqual([row.typed, row.name, row.proposedName, row.deviceKind], ['accept', 'Pixel 8', 'Isa', 'phone'], 'now the row says who it is');
  assert.deepEqual(at.phones(), [], 'nobody is in before Accept');
  await accept(at);
  const now = await isIn(at, isa);
  assert.deepEqual(now.shown, [`digits ${four}`, 'right false']);
  assert.ok(at.dev.numbers.users().some(({ name }) => name === 'Isa'), 'the person is there too');
});

test('wrong digits: the PC says how many tries are left, then the right ones do', async () => {
  const at = await company(), isa = await phone(at.number);
  const four = await isa.shows('digits'), wrong = four === '1111' ? '2222' : '1111';
  await assert.rejects(async () => at.dev.remote.decide((await at.row()).id, true, { code: wrong }));
  assert.equal(at.rows()[0].left, 2);
  assert.equal((await isa.state()).why, undefined, 'the phone waits on');
  assert.equal(await at.dev.remote.decide(at.rows()[0].id, true, { code: four }), 'accept');
  await accept(at);
  await isIn(at, isa);
});

test('wrong three times: the phone hears why, and nobody is in', async () => {
  const at = await company(), isa = await phone(at.number);
  const four = await isa.shows('digits'), wrong = four === '1111' ? '2222' : '1111';
  const { id } = await at.row();
  for (let i = 0; i < 3; i++) await assert.rejects(async () => at.dev.remote.decide(id, true, { code: wrong }));
  assert.match((await isa.ends()).why, /typed there were wrong three times/);
  assert.deepEqual([at.phones(), at.rows()], [[], []]);
});

test('declined after the right digits: the phone hears it', async () => {
  const at = await company(), isa = await phone(at.number);
  const four = await isa.shows('digits'), { id } = await at.row();
  assert.equal(await at.dev.remote.decide(id, true, { code: four }), 'accept');
  await isa.shows('right');
  await at.dev.remote.decide(id, false);
  assert.equal((await isa.ends()).why, 'The other device declined.');
  assert.deepEqual([at.phones(), at.rows()], [[], []]);
});

// By design of the ceremony: before a right proof the PC tells nobody anything, so the phone goes on showing its digits and its hint.
test('declined before any digits: the request goes from the PC, the phone waits on', async () => {
  const at = await company(), isa = await phone(at.number);
  await isa.shows('digits');
  await at.dev.remote.decide((await at.row()).id, false);
  await new Promise((done) => { setTimeout(done, 5_000); });
  assert.deepEqual([at.phones(), at.rows()], [[], []], 'and it does not come back');
  assert.equal((await isa.state()).why, undefined);
  await isa.cancel();
});
test('the QR code: no digits, only Accept', async () => {
  const at = await company();
  const isa = await phone(await until('a QR code', () => at.dev.remote.qrText()));
  await isa.shows('right');
  assert.equal((await at.row()).typed, 'accept');
  await accept(at);
  assert.deepEqual((await isIn(at, isa)).shown, ['right true']);
});

test('a join code: neither digits nor Accept, and it works once', async () => {
  const at = await company(), { code } = await at.dev.remote.invite({ name: 'Isa' });
  const isa = await phone(code), now = await isIn(at, isa);
  assert.deepEqual([now.shown, now.asked], [[], false]);
  assert.ok(at.dev.numbers.users().some(({ name }) => name === 'Isa'));
  const second = await phone(code);
  assert.ok((await second.ends()).why, 'the second phone does not get in');
  assert.equal(at.phones().length, 1);
});

test('the phone cancels: the request goes from the PC', async () => {
  const at = await company(), isa = await phone(at.number);
  await at.row();
  await isa.cancel();
  await until('no request on the PC', () => at.rows().length === 0);
});

// ---------------------------------------------------------------- both ways at once

test('a PC that hears both ways shows one request, and four digits do', async () => {
  const at = await company();
  await at.online();
  const isa = await phone(at.number, true);
  const four = await isa.shows('digits');
  await at.row();
  await new Promise((done) => { setTimeout(done, 9_000); }); // our server's way has arrived by now too
  assert.ok(arrived.includes(at.dev), 'our server brought the request too');
  assert.equal(at.rows().length, 1, 'one phone, one row');
  assert.equal(await at.dev.remote.decide(at.rows()[0].id, true, { code: four }), 'accept');
  await accept(at);
  await isIn(at, isa);
  assert.equal(at.phones().length, 1);
});

test('an older PC, only over our server: its eight digits stand beside the four', async () => {
  const at = await company({ old: true });
  await at.online();
  const isa = await phone(at.number, true);
  const four = await isa.shows('digits'), eight = await isa.shows('older');
  assert.match(eight, /^\d{8}$/);
  assert.ok(eight.endsWith(four), 'they end in the four that stand on the screen');
  const row = await at.row();
  assert.deepEqual([row.digits, row.typed], [8, undefined], 'that PC asks for eight');
  await at.dev.remote.decide(row.id, true, { code: eight });
  await isIn(at, isa);
});

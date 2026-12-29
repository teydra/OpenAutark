// My ID by four digits, code and link, 29.12.2026: the phone's own code (PersonWithPc.java, on the JDK) and the PC's own code
// (apps/desktop's MyIdService) let each other in over public relays, without the server; with it, both ways at once; and with a PC of
// an older version. The relays live in the phone's process (relay/find/JoinAir.java), and the PC dials them.
//
// usage: node apps/android/test/person/with-pc-four.mjs <java> <classpath> [<repo>]   (see with-pc.mjs)
// Owns: these joins. Never: a relay, a server or an address outside this PC, or a key, a number or a digit in what it prints. Two
// digits through the server alone: with-pc-join.mjs and with-pc-lets-in.mjs.

import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { after, test } from 'node:test';
import { DESK, desktop, freePort, NOBODY, online, phone, PHONE, root, sees, SHELF } from './with-pc-lib.mjs';

const { press, until } = await desktop('test/unit/person/homes.ts');
const { digitsOf, entries, firstHome, isIn, joiningOf, LIMITS, newcomer, numberOf, typed } = await desktop('test/unit/person/joining-homes.ts');
const { meetingServer } = await desktop('test/unit/person/meeting-server.ts');
const { Pairing } = await desktop('src/runtime/devices/typed.ts');
const { Finder } = await desktop('src/shared/link/find/finder.ts');
const { readQr } = await desktop('src/shared/link/find/links.ts');
const { random } = await desktop('src/shared/bytes.ts');
const { WebSocket } = createRequire(path.join(root, 'apps/desktop/package.json'))('ws');

const ok = { ok: true };
const timers = { set: (run, ms) => setTimeout(run, ms), clear: (timer) => clearTimeout(timer) };
/** Everything under way has time to end; what must not happen would have happened by then. */
const quiet = () => new Promise((done) => { setTimeout(done, 3_000); });
/** Four digits that are wrong, also in their first two. */
const other = (digits) => [...digits].map((one) => (Number(one) + 1) % 10).join('');

/** What a PC of this version has besides the server: the relays of that phone. */
function pairing(t, hosts) {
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
  const finding = { way: (spec) => finder.way(spec), seconds: () => finder.seconds() ?? Math.floor(Date.now() / 1000), onChange: () => () => {} };
  const one = new Pairing({ finding, timers, now: Date.now });
  t.after(() => { one.stop(); finder.stop(); });
  return { pairing: one };
}

/** A phone of this version, and what a PC beside it needs. `server`: undefined, ours is gone for good. */
async function begins(t, server) {
  const port = await freePort(), mobile = phone(t, port);
  const { hosts } = await mobile.ask('air');
  await mobile.ask('start', { url: server?.url ?? NOBODY, own: PHONE, port, everybody: [DESK, SHELF] });
  return { mobile, air: () => pairing(t, hosts) };
}
/** The phone is in a My ID of its own. Its number stands at once; with a server it is waited for until that one took it, since older
 *  PCs ask there. */
async function first(t, server) {
  const { mobile, air } = await begins(t, server);
  assert.equal((await mobile.ask('first')).is, 'in');
  if (server) await until('the server took the number', () => [...server.records.values()].some(({ state }) => state === 'set up'), 15_000);
  return { mobile, air, number: await until('the phone has its number', async () => (await mobile.get()).number, 15_000) };
}
const pcCard = (name) => ({ card: () => ({ name, kind: 'pc' }) });

const joining = async (mobile) => (await mobile.ask('digits')).joining;
const digitsOn = (mobile) => until('the phone shows digits', async () => (await joining(mobile))?.digits, 25_000);
const phoneIsIn = (mobile) => until('the phone is in', async () => { const { is, joining: still } = await mobile.get(); return is === 'in' && !still; }, 25_000);
const asksPc = (desk, holds = () => true) => until('the PC asks', async () => { const { asking } = await desk.service.get({ window: true }); return asking && holds(asking) ? asking : undefined; }, 25_000);
const asksPhone = (mobile, holds = () => true) => until('the phone asks', async () => { const { asking } = await mobile.ask('digits'); return asking && holds(asking) ? asking : undefined; }, 25_000);
const onPc = (desk, digits) => desk.service.enter(digits, press());
const onPhone = (mobile, digits) => mobile.ask('enter', { digits });
const textOf = (mobile, what) => until(`the phone's ${what}`, async () => (await mobile.ask(what)).text ?? undefined, 15_000);

const phoneKeys = async (mobile) => (await mobile.ask('list')).entries.filter(({ key }) => key).map(({ key }) => key).sort();
const pcKeys = (desk) => entries(desk).filter(({ key }) => key).map(({ key }) => key).sort();
/** All of them hold the same list of `count` devices, each in it once, in one My ID, and nobody asks any more. `silent`: how long a
 *  request may still stand on a PC whose digits came second. The new device says nothing to it, so it leaves by its silence. */
async function together(mobile, desks, count, silent = 0) {
  await until('one list everywhere', async () => { const here = await phoneKeys(mobile); return here.length === count && desks.every((desk) => pcKeys(desk).join() === here.join()); }, 15_000);
  await quiet();
  const keys = await phoneKeys(mobile);
  assert.equal(new Set(keys).size, count, 'each device once');
  assert.equal(keys.length, count);
  const { root: mine } = await mobile.look();
  for (const desk of desks) {
    assert.ok(desk.pc.store.look().root === mine, 'one My ID');
    assert.ok(pcKeys(desk).join() === keys.join(), 'the same list');
    if (silent) await until('nobody asks the PC any more', async () => !(await desk.get()).asking, silent);
    assert.equal((await desk.get()).asking, undefined, 'nobody asks the PC any more');
  }
  assert.equal((await mobile.get()).asking, undefined, 'nobody asks the phone any more');
}
/** What was asked while both ways brought the request: never a second one, and always with four places. */
async function oneRequest(asking) {
  const seen = new Set();
  for (let i = 0; i < 40; i++) {
    const { count, digits } = await asking() ?? {};
    seen.add(`${count} ${digits}`);
    await new Promise((done) => { setTimeout(done, 100); });
  }
  assert.deepEqual([...seen], ['1 4']);
}

// ---------------------------------------------------------------- without the server: the four moments

test('a new phone, by the number: four digits on it, typed on the PC; a slip costs one try and the digits stay', { timeout: 120_000 }, async (t) => {
  const { mobile, air } = await begins(t);
  const desk = await firstHome(t, 'Desk', undefined, air());
  assert.deepEqual(await mobile.ask('join', { number: await numberOf(desk) }), ok);
  const digits = await digitsOn(mobile);
  assert.ok(/^[0-9]{4}$/.test(digits), 'four digits');
  const { count, kind, digits: places } = await asksPc(desk);
  assert.deepEqual({ count, kind, places }, { count: 1, kind: 'phone', places: 4 });
  assert.deepEqual(await onPc(desk, other(digits)), { no: 'no-match', left: 2 });
  assert.ok(await digitsOn(mobile) === digits, 'the same digits');
  assert.ok('ok' in await onPc(desk, digits));
  await phoneIsIn(mobile);
  await together(mobile, [desk], 2);
});

test('a new phone, by the PC\'s code: in, without digits and without a question', { timeout: 120_000 }, async (t) => {
  const { mobile, air } = await begins(t);
  const desk = await firstHome(t, 'Desk', undefined, air());
  const url = await until('the code', () => desk.service.codes.code());
  let asked = 0, digits = 0;
  assert.deepEqual(await mobile.ask('join', { url }), ok);
  await until('the phone is in', async () => {
    if ((await desk.get()).asking) asked++;
    const { is, joining: still } = await mobile.ask('digits');
    if (still?.digits) digits++;
    return is === 'in' && !still;
  }, 25_000);
  assert.deepEqual([asked, digits], [0, 0]);
  await together(mobile, [desk], 2);
});

test('a new phone, by the link copied on the PC: it waits for one yes there', { timeout: 120_000 }, async (t) => {
  const { mobile, air } = await begins(t);
  const desk = await firstHome(t, 'Desk', undefined, air());
  const url = await until('the link', () => desk.service.codes.link());
  assert.deepEqual(await mobile.ask('join', { url }), ok);
  const { tap } = await asksPc(desk, ({ tap: one }) => one);
  assert.equal(tap.name, 'Pocket', 'the PC says who asks');
  const now = await mobile.ask('digits');
  assert.equal(now.is, 'ask', 'not before the yes');
  assert.ok(now.joining && !now.joining.stop && !now.joining.digits, 'the phone waits');
  assert.ok('ok' in await desk.service.answer(tap.id, true, press()));
  await phoneIsIn(mobile);
  await together(mobile, [desk], 2);
});

test('the phone is in, a new PC by the number: it rings with four places, a slip costs one try, the right digits let it in', { timeout: 120_000 }, async (t) => {
  const { mobile, air, number } = await first(t);
  const desk = await newcomer(t, 'Desk', undefined, { ...pcCard('Desk'), ...air() });
  await desk.service.join({ number }, {}, press());
  const digits = await digitsOf(desk);
  assert.ok(/^[0-9]{4}$/.test(digits), 'four digits');
  const { count, kind, digits: places } = await asksPhone(mobile);
  assert.deepEqual({ count, kind, places }, { count: 1, kind: 'pc', places: 4 });
  assert.deepEqual(await onPhone(mobile, other(digits)), { no: 'no-match', left: 2 });
  assert.ok(await digitsOf(desk) === digits, 'the same digits');
  assert.equal((await onPhone(mobile, digits)).ok, true);
  await isIn(desk);
  await together(mobile, [desk], 2);
});

test('the phone is in and shows its code: the PC that reads it is in; by the copied link after one yes on the phone', { timeout: 120_000 }, async (t) => {
  const { mobile, air } = await first(t);
  const desk = await newcomer(t, 'Desk', undefined, { ...pcCard('Desk'), ...air() });
  await desk.service.join({ qr: readQr(await textOf(mobile, 'code')) }, {}, press());
  await isIn(desk);
  await together(mobile, [desk], 2);

  const shelf = await newcomer(t, 'Shelf', undefined, { ...pcCard('Shelf'), ...air() });
  await shelf.service.join({ qr: readQr(await textOf(mobile, 'link')) }, {}, press());
  const { tap } = await asksPhone(mobile, ({ tap: one }) => one);
  assert.equal(tap.name, 'Shelf', 'the phone says who asks');
  assert.equal((await shelf.get()).is, 'ask', 'not before the yes');
  assert.equal((await mobile.ask('own', { id: tap.id, yes: true })).ok, true);
  await isIn(shelf);
  assert.equal((await phoneKeys(mobile)).length, 3);
});

// ---------------------------------------------------------------- both ways at once

test('both ways at once, the phone is new: one request with four places on the PC, stored once, and a line stands', { timeout: 120_000 }, async (t) => {
  const server = await meetingServer(t, { limits: LIMITS });
  const { mobile, air } = await begins(t, server);
  const desk = await firstHome(t, 'Desk', server, air());
  assert.deepEqual(await mobile.ask('join', { number: await numberOf(desk) }), ok);
  const digits = await digitsOn(mobile);
  await asksPc(desk, ({ digits: places }) => places === 4);
  await oneRequest(async () => (await desk.get()).asking);
  assert.ok('ok' in await onPc(desk, digits));
  await phoneIsIn(mobile);
  await together(mobile, [desk], 2);
  for (const [who, one] of [['the phone', mobile], ['the PC', desk]]) { await sees(who, one, 'Desk,Pocket'); await online(who, one, 1); }
});

test('both ways at once, the phone is in: one request with four places on it, stored once, and a line stands', { timeout: 120_000 }, async (t) => {
  const server = await meetingServer(t, { limits: LIMITS });
  const { mobile, air, number } = await first(t, server);
  const desk = await newcomer(t, 'Desk', server, { ...pcCard('Desk'), ...air() });
  await desk.service.join({ number }, {}, press());
  const digits = await digitsOf(desk);
  await asksPhone(mobile, ({ digits: places }) => places === 4);
  await oneRequest(async () => (await mobile.get()).asking);
  assert.equal((await onPhone(mobile, digits)).ok, true);
  await isIn(desk);
  await together(mobile, [desk], 2);
  for (const [who, one] of [['the phone', mobile], ['the PC', desk]]) { await sees(who, one, 'Desk,Pocket'); await online(who, one, 1); }
});

test('two PCs answer a new phone in the same moment, one each way: one of them lets it in, and it is stored once everywhere', { timeout: 150_000 }, async (t) => {
  const server = await meetingServer(t, { limits: LIMITS });
  const { mobile, air } = await begins(t, server);
  const desk = await firstHome(t, 'Desk', server, air());
  const old = await newcomer(t, 'Old', server, pcCard('Old'));
  await typed(old, desk);
  assert.deepEqual(await mobile.ask('join', { number: await numberOf(desk) }), ok);
  const digits = await digitsOn(mobile);
  await Promise.all([asksPc(desk, ({ digits: places }) => places === 4), asksPc(old)]);
  const came = await Promise.all([onPc(desk, digits), onPc(old, digits.slice(0, 2))]);
  assert.equal(came.filter((one) => 'ok' in one).length, 1, JSON.stringify(came.map((one) => 'ok' in one ? 'ok' : one.no)));
  await phoneIsIn(mobile);
  await together(mobile, [desk, old], 3, 45_000);
});

test('the phone and an older PC answer a new PC in the same moment, one each way: one lets it in, and it is stored once everywhere', { timeout: 150_000 }, async (t) => {
  const server = await meetingServer(t, { limits: LIMITS });
  const { mobile, air, number } = await first(t, server);
  const old = await newcomer(t, 'Old', server, pcCard('Old'));
  await old.service.join({ number }, {}, press());
  const two = await digitsOf(old);
  await asksPhone(mobile);
  assert.equal((await onPhone(mobile, two)).ok, true);
  await isIn(old);
  const desk = await newcomer(t, 'Desk', server, { ...pcCard('Desk'), ...air() });
  await desk.service.join({ number }, {}, press());
  const digits = await digitsOf(desk);
  await Promise.all([asksPhone(mobile, ({ digits: places }) => places === 4), asksPc(old)]);
  const [here, there] = await Promise.all([onPhone(mobile, digits), onPc(old, digits.slice(0, 2))]);
  assert.equal([here.ok === true, 'ok' in there].filter(Boolean).length, 1, JSON.stringify([here.no ?? 'ok', there.no ?? 'ok']));
  await isIn(desk);
  await together(mobile, [old, desk], 3, 45_000);
});

// ---------------------------------------------------------------- a PC of an older version

test('an older PC lets the new phone in: the phone shows four, says that the first two are enough, and they are', { timeout: 120_000 }, async (t) => {
  const server = await meetingServer(t, { limits: LIMITS });
  const { mobile } = await begins(t, server);
  const old = await firstHome(t, 'Old', server);
  assert.deepEqual(await mobile.ask('join', { number: await numberOf(old) }), ok);
  const digits = await digitsOn(mobile);
  assert.ok(/^[0-9]{4}$/.test(digits), 'four digits');
  await asksPc(old);
  await until('the phone says that the other one is older', async () => (await joining(mobile))?.older === true, 15_000);
  assert.ok(await digitsOn(mobile) === digits, 'the same digits');
  assert.ok('ok' in await onPc(old, digits.slice(0, 2)));
  await phoneIsIn(mobile);
  await together(mobile, [old], 2);
});

test('an older PC is new: it shows two digits, and the phone that knows both ways takes two', { timeout: 120_000 }, async (t) => {
  const server = await meetingServer(t, { limits: LIMITS });
  const { mobile, number } = await first(t, server);
  const old = await newcomer(t, 'Old', server, pcCard('Old'));
  await old.service.join({ number }, {}, press());
  const digits = await digitsOf(old);
  assert.ok(/^[0-9]{2}$/.test(digits), 'two digits');
  assert.equal((await asksPhone(mobile)).digits, undefined, 'the field has two places');
  assert.equal((await onPhone(mobile, digits)).ok, true);
  await isIn(old);
  assert.equal(await joiningOf(old), undefined);
  await together(mobile, [old], 2);
});

after(() => { setTimeout(() => process.exit(), 1_000).unref(); });

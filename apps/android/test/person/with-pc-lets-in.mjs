// The real check of the phone that is in: a PC is the new device with its own code (apps/desktop's MyIdService), and the phone's own code
// (PersonWithPc.java, on the JDK) lets it in over WebRTC (introduced by services/remote-relay) and on the local network.
//
// usage: node apps/android/test/person/with-pc-lets-in.mjs <java> <classpath> [<repo>]   (see with-pc.mjs)
// Owns: these joins. Never: an external server (ICE uses local host addresses), or a key, a number or a digit in what it prints.

import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { DESK, desktop, freePort, near, NOBODY, online, phone, sees } from './with-pc-lib.mjs';

const { press, until } = await desktop('test/unit/person/homes.ts');
const { digitsOf, isIn, joiningOf, LIMITS, newcomer, stopOf, typed } = await desktop('test/unit/person/joining-homes.ts');
const { meetingServer } = await desktop('test/unit/person/meeting-server.ts');
const { others } = await desktop('test/unit/person/join-rig.ts');
const { readScan } = await desktop('src/shared/person/index.ts');

const ok = { ok: true };
/** A phone with a My ID of its own and its number. */
async function first(t, url, port) {
  const mobile = phone(t, port);
  await mobile.start(url);
  assert.equal((await mobile.ask('first')).is, 'in');
  const number = await until('the phone has its number', async () => (await mobile.get()).number, 15_000);
  return { mobile, number };
}
/** A PC that is in no My ID yet. */
const fresh = (t, server, more = {}, name = 'Desk') => newcomer(t, name, server, { card: () => ({ name, kind: 'pc' }), ...more });
const asking = async (mobile) => (await mobile.get()).asking;
const rings = (mobile) => until('one device asks the phone', async () => (await asking(mobile))?.count === 1, 25_000);
const silent = (mobile) => until('nobody asks the phone any more', async () => !(await asking(mobile)), 15_000);
/** What the phone answers to these digits, without the digits. */
const enters = async (mobile, digits) => { const answer = await mobile.ask('enter', { digits }); return answer.ok ? 'in' : answer.no; };
const keysOf = async (mobile) => (await mobile.ask('list')).entries.filter(({ key }) => key).map(({ key }) => key);
const codeOf = (mobile, holds = () => true) => until('the code on the phone', async () => {
  const code = readScan((await mobile.ask('code')).text ?? undefined);
  return code && holds(code) ? code : undefined;
}, 15_000);

async function meets(mobile, desk) {
  for (const [who, one] of [['the phone', mobile], ['the PC', desk]]) { await sees(who, one, 'Desk,Pocket'); await online(who, one, 1); }
  const { root } = await mobile.look();
  assert.ok(root === desk.pc.store.look().root, 'both stand in one My ID');
  assert.ok((await keysOf(mobile)).includes(desk.pc.store.look().me), 'the phone keeps the key of the PC');
}

test('typed: wrong digits let nobody in, the next request has a new try, and both meet', { timeout: 150_000 }, async (t) => {
  const server = await meetingServer(t, { limits: LIMITS });
  const { mobile, number } = await first(t, server.url, await freePort());
  const desk = await fresh(t, server);
  assert.equal((await desk.get()).is, 'ask');
  const before = (await keysOf(mobile)).length;
  await desk.service.join({ number }, {}, press());
  const wrong = await digitsOf(desk);
  await rings(mobile);
  const { kind, entry } = await asking(mobile);
  assert.equal(kind, 'pc', 'the phone says what asks');
  assert.equal(entry, undefined, 'only the page hears of the entry');
  assert.equal(await enters(mobile, others(wrong)), 'no-match');
  assert.equal(await stopOf(desk), 'no-match');
  assert.equal((await keysOf(mobile)).length, before, 'the list is as it was');
  assert.equal((await desk.get()).is, 'ask');
  await silent(mobile);

  await desk.service.joinAgain(press());
  const right = await digitsOf(desk);
  await rings(mobile);
  assert.equal(await enters(mobile, right), 'in');
  await isIn(desk);
  await meets(mobile, desk);
  assert.equal((await keysOf(mobile)).length, before + 1);
  assert.ok(await until('the PC has the number', async () => (await desk.get()).number, 15_000) === number, 'the same number on both');
  await silent(mobile);
  const { me } = await mobile.look();
  for (const line of [...desk.lines, ...server.lines]) assert.ok(![number, me].some((word) => line.includes(word)), 'a number or a key in a log');
});

test('scanned: the PC reads the code on the phone, and that code counts once', { timeout: 120_000 }, async (t) => {
  const server = await meetingServer(t, { limits: LIMITS });
  const { mobile } = await first(t, server.url, await freePort());
  const code = await codeOf(mobile);
  const desk = await fresh(t, server);
  await desk.service.join({ code }, {}, press());
  const digits = await digitsOf(desk);
  await rings(mobile);
  assert.equal((await asking(mobile)).scanned, true);
  assert.equal(await enters(mobile, digits), 'in');
  await isIn(desk);
  await meets(mobile, desk);

  const shelf = await fresh(t, server, {}, 'Shelf');
  await shelf.service.join({ code }, {}, press());
  await until('the second one is told so', async () => (await joiningOf(shelf))?.stop, 25_000);
  assert.equal((await joiningOf(shelf)).digits, undefined);
  assert.equal((await keysOf(mobile)).length, 2);
});

test('scanned, other digits: the phone lets nobody in, and a new code does', { timeout: 120_000 }, async (t) => {
  const server = await meetingServer(t, { limits: LIMITS });
  const { mobile } = await first(t, server.url, await freePort());
  const desk = await fresh(t, server);
  await desk.service.join({ code: await codeOf(mobile) }, {}, press());
  const wrong = await digitsOf(desk);
  await rings(mobile);
  assert.equal(await enters(mobile, others(wrong)), 'no-match');
  assert.equal(await stopOf(desk), 'no-match');
  assert.equal((await keysOf(mobile)).length, 1);
  await desk.service.join({ code: await codeOf(mobile) }, {}, press());
  const right = await digitsOf(desk);
  await rings(mobile);
  assert.equal(await enters(mobile, right), 'in');
  await isIn(desk);
  await meets(mobile, desk);
});

test('without the server: a scan goes through the own network alone', { timeout: 150_000 }, async (t) => {
  const server = await meetingServer(t, { limits: LIMITS });
  const port = await freePort();
  const { mobile } = await first(t, server.url, port);
  await mobile.ask('end');
  await server.close();
  await mobile.start(NOBODY);
  const code = await codeOf(mobile, ({ at }) => at.length > 0);
  const desk = await fresh(t, undefined, near(DESK, port));
  await desk.service.join({ code }, {}, press());
  const digits = await digitsOf(desk);
  await rings(mobile);
  assert.equal(await enters(mobile, digits), 'in');
  await isIn(desk);
  await meets(mobile, desk);
});

test('typed, and the phone is found both ways: it is one request there, and it lets the PC in', { timeout: 120_000 }, async (t) => {
  const server = await meetingServer(t, { limits: LIMITS });
  const port = await freePort();
  const { mobile, number } = await first(t, server.url, port);
  const here = near(DESK, port);
  let asked = false; // the phone answered on the own network and got the request there too
  const nearFind = (to, found) => here.nearFind(to, (one) => found({ ...one, ask: async (...words) => { const talk = await one.ask(...words); asked = true; return talk; } }));
  const desk = await fresh(t, server, { ...here, nearFind });
  await desk.service.join({ number }, {}, press());
  const digits = await digitsOf(desk);
  await rings(mobile);
  await until('the own network carried the request too', () => asked);
  await new Promise((done) => { setTimeout(done, 2_000); }); // the phone has read it by now
  await rings(mobile);
  assert.ok(await digitsOf(desk) === digits, 'the same two digits by both ways');
  assert.equal(await enters(mobile, digits), 'in');
  await isIn(desk);
  await meets(mobile, desk);
});

test('the person says no on the phone: the PC hears it, and its next request may come in', { timeout: 120_000 }, async (t) => {
  const server = await meetingServer(t, { limits: LIMITS });
  const { mobile, number } = await first(t, server.url, await freePort());
  const desk = await fresh(t, server);
  await desk.service.join({ number }, {}, press());
  await digitsOf(desk);
  await rings(mobile);
  assert.deepEqual(await mobile.ask('decline'), ok);
  assert.equal(await stopOf(desk), 'declined');
  await silent(mobile);
  await desk.service.joinAgain(press());
  const digits = await digitsOf(desk);
  await rings(mobile);
  assert.equal(await enters(mobile, digits), 'in');
  await isIn(desk);
  await meets(mobile, desk);
});

for (const ends of [false, true]) {
  test(`the server and direct channel go after the phone let it in${ends ? ', and the app ends' : ''}: once it is back, the PC gets its list with the same key`, { timeout: 150_000 }, async (t) => {
    const server = await meetingServer(t, { limits: LIMITS });
    const { mobile, number } = await first(t, server.url, await freePort());
    const desk = await fresh(t, server);
    await desk.service.join({ number }, {}, press());
    const digits = await digitsOf(desk);
    await rings(mobile);
    assert.deepEqual(await mobile.ask('enterAndStop', { digits }), ok); // written down, and nothing said yet
    mobile.disconnect();
    await server.close();
    assert.deepEqual(await mobile.ask('goOn'), ok);
    if (ends) await mobile.ask('end');
    assert.notEqual((await desk.get()).is, 'in', 'or this shows nothing');
    const { me } = await mobile.look();
    const [key, ...more] = (await keysOf(mobile)).filter((one) => one !== me);
    assert.ok(key && !more.length, 'the phone keeps one new device');
    await meetingServer(t, { limits: LIMITS, port: Number(new URL(server.url).port), records: server.records });
    if (ends) await mobile.start(server.url);
    await until('the PC is in', async () => { desk.service.wake(); await mobile.ask('wake'); return (await desk.get()).is === 'in'; }, 60_000);
    assert.ok(desk.pc.store.look().me === key, 'with the key the phone let in');
    assert.equal((await keysOf(mobile)).length, 2);
    await meets(mobile, desk);
  });
}

test('the phone and a PC of the person ring, the phone lets the new one in, and the PC stops', { timeout: 150_000 }, async (t) => {
  const server = await meetingServer(t, { limits: LIMITS });
  const { mobile, number } = await first(t, server.url, await freePort());
  const shelf = await fresh(t, server, {}, 'Shelf');
  await shelf.service.join({ number }, {}, press());
  const digits = await digitsOf(shelf);
  await rings(mobile);
  assert.equal(await enters(mobile, digits), 'in');
  await isIn(shelf);
  for (const [who, one] of [['the phone', mobile], ['Shelf', shelf]]) { await sees(who, one, 'Pocket,Shelf'); await online(who, one, 1); }

  const desk = await fresh(t, server);
  await desk.service.join({ number }, {}, press());
  const next = await digitsOf(desk);
  await rings(mobile);
  await until('the PC rings too', async () => (await shelf.get()).asking?.count === 1, 15_000);
  assert.equal(await enters(mobile, next), 'in');
  await isIn(desk);
  await until('the PC stops', async () => !(await shelf.get()).asking, 15_000);
  for (const [who, one] of [['the phone', mobile], ['Desk', desk], ['Shelf', shelf]]) await sees(who, one, 'Desk,Pocket,Shelf');

  // And the other way round: what the phone let in lets the next one in, and the phone hears of it.
  const tower = await fresh(t, server, {}, 'Tower');
  await typed(tower, shelf);
  // A new device knows the keys at once, and each name once it has a line to that device or to one that knows it.
  for (const [who, one] of [['the phone', mobile], ['Tower', tower]]) await sees(who, one, 'Desk,Pocket,Shelf,Tower');
});

after(() => { setTimeout(() => process.exit(), 1_000).unref(); });

// The real check of joining on Android: the phone is the new device with its own code (PersonWithPc.java, on the JDK), and the PC's own
// code (apps/desktop's MyIdService) lets it in over WebRTC (introduced by services/remote-relay) and on the local network.
//
// usage: node apps/android/test/person/with-pc-join.mjs <java> <classpath> [<repo>]   (see with-pc.mjs)
// The older scan code comes from a PC up to 28.12.2026 only: with <repo> on such a version its two joins run, else they are left out.
// What a newer PC shows: with-pc-four.mjs.
// Owns: these joins. Never: an external server (ICE uses local host addresses), or a key, a number or a digit in what it prints.

import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { DESK, desktop, freePort, names, near, NOBODY, online, phone, sees } from './with-pc-lib.mjs';

const { press, until } = await desktop('test/unit/person/homes.ts');
const { entries, firstHome, LIMITS, newcomer, numberOf, rings, typed } = await desktop('test/unit/person/joining-homes.ts');
const { meetingServer } = await desktop('test/unit/person/meeting-server.ts');
const { others } = await desktop('test/unit/person/join-rig.ts');
const { scanText } = await desktop('src/shared/person/index.ts');

/** A newer PC reads the older scan code and shows none (MyIdService.codes). */
const older = (t, desk) => typeof desk.service.openCode === 'function' || t.skip('this PC shows the newer code');
const joining = async (mobile) => (await mobile.ask('digits')).joining;
const digitsOn = (mobile) => until('the phone shows digits', async () => (await joining(mobile))?.digits, 25_000);
const stopOn = (mobile, ms = 25_000) => until('the phone says why it stopped', async () => (await joining(mobile))?.stop, ms);
const isIn = (mobile, ms = 25_000) => until('the phone is in', async () => { const { is, joining: still } = await mobile.get(); return is === 'in' && !still; }, ms);
/** What the desk answers to these digits, without the digits. */
const enters = async (desk, digits) => { const answer = await desk.service.enter(digits, press()); return 'ok' in answer ? 'in' : answer.no; };
const ok = { ok: true };

async function meets(mobile, desk) {
  for (const [who, one] of [['the phone', mobile], ['the PC', desk]]) { await sees(who, one, 'Desk,Pocket'); await online(who, one, 1); }
  const { root } = await mobile.look();
  assert.ok(root === desk.pc.store.look().root, 'both stand in one My ID');
}

test('typed: wrong digits let nobody in, the next request has a new try, and both meet', { timeout: 150_000 }, async (t) => {
  const server = await meetingServer(t, { limits: LIMITS });
  const desk = await firstHome(t, 'Desk', server);
  const number = await numberOf(desk);
  const mobile = phone(t, await freePort());
  await mobile.start(server.url);
  assert.equal((await mobile.get()).is, 'ask');
  assert.deepEqual(await mobile.ask('join', { number }), ok);
  const first = await digitsOn(mobile);
  assert.equal((await mobile.get()).joining.digits, undefined, 'only the window that asks for them gets the digits');
  await rings(desk);
  assert.equal(await enters(desk, others(first)), 'no-match');
  assert.equal(await stopOn(mobile), 'no-match');
  assert.equal(entries(desk).length, 1);
  assert.equal((await mobile.get()).is, 'ask');

  assert.deepEqual(await mobile.ask('again'), ok);
  const next = await digitsOn(mobile);
  await rings(desk);
  assert.equal(await enters(desk, next), 'in');
  await isIn(mobile);
  await meets(mobile, desk);
  assert.equal(entries(desk).length, 2);
  assert.ok(await until('the phone has the number', async () => (await mobile.get()).number, 15_000) === number, 'the same number on both');
  assert.equal((await desk.get()).asking, undefined);
  const { me } = await mobile.look();
  for (const line of [...desk.lines, ...server.lines]) assert.ok(![number, me].some((word) => line.includes(word)) && !/digit/i.test(line), 'a number, a key or digits in a log');
});

test('scanned: the digits show once the PC in the code has said that it is there', { timeout: 90_000 }, async (t) => {
  const server = await meetingServer(t, { limits: LIMITS });
  const desk = await firstHome(t, 'Desk', server);
  if (!older(t, desk)) return;
  await numberOf(desk);
  const mobile = phone(t, await freePort());
  await mobile.start(server.url);
  assert.deepEqual(await mobile.ask('join', { url: scanText(desk.service.openCode()) }), ok);
  assert.equal((await joining(mobile)).scanned, true);
  const digits = await digitsOn(mobile);
  await rings(desk);
  assert.equal(await enters(desk, digits), 'in');
  await isIn(mobile);
  await meets(mobile, desk);
});

test('without the server: typing needs it, a scan goes through the own network alone', { timeout: 150_000 }, async (t) => {
  const server = await meetingServer(t, { limits: LIMITS });
  const port = await freePort();
  const desk = await firstHome(t, 'Desk', server, near(DESK, port));
  if (!older(t, desk)) return;
  const number = await numberOf(desk);
  await server.close();
  await desk.restart({ ...near(DESK, port), relay: { url: NOBODY, random: () => 0 } });
  const shown = await until('the code names a place', () => { const code = desk.service.openCode(); return code?.at.length ? code : undefined; });
  const mobile = phone(t, port);
  await mobile.start(NOBODY);
  assert.deepEqual(await mobile.ask('join', { number }), ok);
  assert.equal(await stopOn(mobile, 40_000), 'offline');
  assert.deepEqual(await mobile.ask('join', { url: scanText(shown) }), ok);
  const digits = await digitsOn(mobile);
  await rings(desk);
  assert.equal(await enters(desk, digits), 'in');
  await isIn(mobile);
  await meets(mobile, desk);
});

test('typed, and the PC is found both ways: it is one request there, and it lets the phone in', { timeout: 90_000 }, async (t) => {
  const server = await meetingServer(t, { limits: LIMITS });
  const port = await freePort();
  const desk = await firstHome(t, 'Desk', server, near(DESK, port));
  const number = await numberOf(desk);
  const mobile = phone(t, port);
  await mobile.start(server.url);
  assert.deepEqual(await mobile.ask('join', { number }), ok);
  const digits = await digitsOn(mobile);
  await rings(desk);
  await new Promise((done) => { setTimeout(done, 4_000); }); // the own network's answers are in by now
  await rings(desk);
  assert.ok(await digitsOn(mobile) === digits, 'the same two digits by both ways');
  assert.equal(await enters(desk, digits), 'in');
  await isIn(mobile);
  await meets(mobile, desk);
});

for (const ends of [false, true]) {
  test(`the server and direct channel go after the PC let it in${ends ? ', and the app ends' : ''}: once it is back, the phone gets its list with the same key`, { timeout: 150_000 }, async (t) => {
    const server = await meetingServer(t, { limits: LIMITS });
    let gone, desk;
    desk = await firstHome(t, 'Desk', server, { card: () => {
      if (desk && entries(desk).length === 2 && !gone) {
        mobile.disconnect(); // stopping signalling alone no longer interrupts a live join
        gone = server.close();
      }
      return { name: 'Desk', kind: 'pc' };
    } });
    const mobile = phone(t, await freePort());
    await mobile.start(server.url);
    assert.deepEqual(await mobile.ask('join', { number: await numberOf(desk) }), ok);
    const digits = await digitsOn(mobile);
    await rings(desk);
    void desk.service.enter(digits, press()).catch(() => {});
    await until('the server is gone', () => gone !== undefined);
    await gone;
    if (ends) await mobile.ask('end');
    assert.notEqual((await mobile.look()).is, 'IN', 'or this shows nothing');
    const key = entries(desk).find(({ t: kind }) => kind === 'add').key;
    await meetingServer(t, { limits: LIMITS, port: Number(new URL(server.url).port), records: server.records });
    if (ends) await mobile.start(server.url);
    await until('the phone is in', async () => { await mobile.ask('wake'); return (await mobile.get()).is === 'in'; }, 60_000);
    assert.ok((await mobile.look()).me === key, 'with the key the PC let in');
    assert.equal(entries(desk).length, 2);
    await meets(mobile, desk);
  });
}

test('instead: the old My ID is left only once the new one let the phone in, and only when the person said so', { timeout: 150_000 }, async (t) => {
  const server = await meetingServer(t, { limits: LIMITS });
  const tower = await firstHome(t, 'Tower', server);
  const desk = await firstHome(t, 'Desk', server);
  const mobile = phone(t, await freePort());
  await mobile.start(server.url);
  assert.deepEqual(await mobile.ask('join', { number: await numberOf(tower) }), ok);
  const digits = await digitsOn(mobile);
  await rings(tower);
  assert.equal(await enters(tower, digits), 'in');
  await isIn(mobile);
  await sees('Tower', tower, 'Pocket,Tower');
  const { root: old, me } = await mobile.look();

  const number = await numberOf(desk);
  assert.ok((await mobile.ask('join', { number })).no, 'not without the word of the person');
  assert.deepEqual(await mobile.ask('join', { number, instead: true }), ok);
  const wrong = await digitsOn(mobile);
  await rings(desk);
  assert.equal(await enters(desk, others(wrong)), 'no-match');
  assert.equal(await stopOn(mobile), 'no-match');
  assert.equal(names(await mobile.get()), 'Pocket,Tower');
  assert.ok((await mobile.look()).root === old, 'it stays where it is');

  assert.deepEqual(await mobile.ask('join', { number, instead: true }), ok);
  const right = await digitsOn(mobile);
  await rings(desk);
  assert.equal(await enters(desk, right), 'in');
  await until('the phone is in the other one', async () => (await mobile.look()).root === desk.pc.store.look().root, 25_000);
  await meets(mobile, desk);
  assert.ok((await mobile.look()).me !== me, 'with a new key');
  await until('the old one hears that it left', async () => (await tower.get()).devices.some(({ name, left }) => name === 'Pocket' && left !== undefined), 25_000);
});

test('two devices of the person ring, one lets the phone in, and the other stops', { timeout: 90_000 }, async (t) => {
  const server = await meetingServer(t, { limits: LIMITS });
  const desk = await firstHome(t, 'Desk', server);
  const shelf = await newcomer(t, 'Shelf', server);
  await typed(shelf, desk);
  await sees('Desk', desk, 'Desk,Shelf');
  const mobile = phone(t, await freePort());
  await mobile.start(server.url);
  await until('both are at the server', async () => (await desk.get()).devices.every(({ here, online: on }) => here || on), 15_000);
  assert.deepEqual(await mobile.ask('join', { number: await numberOf(desk) }), ok);
  const digits = await digitsOn(mobile);
  await rings(desk);
  await rings(shelf);
  assert.equal(await enters(shelf, digits), 'in');
  await isIn(mobile);
  await until('the other one stops', async () => !(await desk.get()).asking);
  for (const [who, one] of [['the phone', mobile], ['Desk', desk], ['Shelf', shelf]]) await sees(who, one, 'Desk,Pocket,Shelf');
});

after(() => { setTimeout(() => process.exit(), 1_000).unref(); });

// Joining with whole devices against the meeting server's real code: what the person does, and what is left on both sides when
// it breaks off in the middle.

import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { test, type TestContext } from 'node:test';
import { SealedTalk } from '../../../src/runtime/person/join/sealed.ts';
import type { MyIdDeps } from '../../../src/runtime/person/service.ts';
import { others } from './join-rig.ts';
import { Air, codeOf } from './joining-air.ts';
import { digitsOf, entries, firstHome, isIn, joiningOf, knows, LIMITS, names, newcomer, numberOf, online, quick, rings, stopOf, typed } from './joining-homes.ts';
import { press, until, type Home } from './homes.ts';
import { meetingServer } from './meeting-server.ts';
import { seal } from './pcs.ts';

const NOBODYS = '123456782';

test('the number typed on the phone, two digits typed on the PC: it is in, and both meet', async (t) => {
  const server = await meetingServer(t, { limits: LIMITS });
  const office = await firstHome(t, 'Office', server);
  const phone = await newcomer(t, 'Pocket', server);
  assert.equal((await phone.get()).is, 'ask');
  await typed(phone, office);
  await online(office, 'Pocket');
  await online(phone, 'Office');
  await knows(phone, 'Office,Pocket');
  assert.equal(await numberOf(phone), await numberOf(office));
  assert.equal((await office.get()).asking, undefined);
});

test('an existing My ID still works when another profile cannot be checked, but this one must be clear', async (t) => {
  const server = await meetingServer(t, { limits: LIMITS });
  const office = await firstHome(t, 'Office', server);
  let incomplete: 'current' | 'other' = 'current';
  const laptop = await newcomer(t, 'Laptop', server, { profiles: () => ({ incomplete }) });
  const number = await numberOf(office);
  await assert.rejects(laptop.service.join({ number }, {}, press()), { code: 'unavailable' });
  assert.equal(laptop.pc.is, 'none');
  incomplete = 'other';
  await typed(laptop, office);
  await online(laptop, 'Office');
  assert.equal(await numberOf(laptop), number);
  assert.equal(server.records.size, 1);
});

test('neither number, digits nor the value of a code stand in any log, on no device and not at the server', async (t) => {
  const server = await meetingServer(t, { limits: LIMITS });
  const air = new Air(t);
  const office = await firstHome(t, 'Office', server, air.on('Office'));
  const phone = await newcomer(t, 'Pocket', server, air.on('Pocket'));
  const number = await numberOf(office);
  await phone.service.join({ number }, {}, press());
  const digits = await digitsOf(phone);
  await rings(office);
  assert.deepEqual(await office.service.enter(digits === '4711' ? '4712' : '4711', press()), { no: 'no-match', left: 2 });
  phone.service.joinCancel(press());
  const code = await codeOf(office);
  await phone.service.join({ qr: code }, {}, press());
  await isIn(phone);
  const lines = [...office.lines, ...phone.lines, ...server.lines].join('\n');
  assert.ok(server.lines.length);
  for (const secret of [number, Buffer.from(code.value).toString('base64url'), Buffer.from(code.value).toString('hex')]) assert.equal(lines.includes(secret), false);
  assert.equal(/digit/i.test(lines), false);
});

test('wrong digits: both sides say so, nobody is in, and the next request has a new try', async (t) => {
  const server = await meetingServer(t, { limits: LIMITS });
  const office = await firstHome(t, 'Office', server);
  const phone = await newcomer(t, 'Pocket', server);
  await phone.service.join({ number: await numberOf(office) }, {}, press());
  const digits = await digitsOf(phone);
  await rings(office);
  assert.deepEqual(await office.service.enter(others(digits), press()), { no: 'no-match' });
  assert.equal(await stopOf(phone), 'no-match');
  assert.equal(entries(office).length, 1);
  await phone.service.joinAgain(press());
  const next = await digitsOf(phone);
  await rings(office);
  assert.ok('ok' in await office.service.enter(next, press()));
  await isIn(phone);
});

test('Cancel there and Not me here', async (t) => {
  const server = await meetingServer(t, { limits: LIMITS });
  const office = await firstHome(t, 'Office', server);
  const phone = await newcomer(t, 'Pocket', server);
  const number = await numberOf(office);
  await phone.service.join({ number }, {}, press());
  await rings(office);
  phone.service.joinCancel(press());
  await until('it is gone here too', async () => !(await office.get()).asking);
  assert.equal((await phone.get()).joining, undefined);
  await phone.service.join({ number }, {}, press());
  await rings(office);
  await office.service.decline(press());
  assert.equal(await stopOf(phone), 'declined');
  assert.equal((await phone.get()).is, 'ask');
});

test('all own devices ring, the digits count on any of them, and the others stop', async (t) => {
  const server = await meetingServer(t, { limits: LIMITS });
  const office = await firstHome(t, 'Office', server);
  const laptop = await newcomer(t, 'Laptop', server);
  await typed(laptop, office);
  await online(office, 'Laptop');
  const phone = await newcomer(t, 'Pocket', server);
  await phone.service.join({ number: await numberOf(office) }, {}, press());
  const digits = await digitsOf(phone);
  await rings(office);
  await rings(laptop);
  assert.ok('ok' in await laptop.service.enter(digits, press()));
  await isIn(phone);
  await until('the other one stops', async () => !(await office.get()).asking);
  await knows(office, 'Laptop,Office,Pocket');
  await knows(phone, 'Laptop,Office,Pocket');
});

test('its own number is refused; another My ID is left only once the new one let it in, and only when the person said so', async (t) => {
  const server = await meetingServer(t, { limits: LIMITS });
  const office = await firstHome(t, 'Office', server);
  const tower = await firstHome(t, 'Tower', server);
  const laptop = await newcomer(t, 'Laptop', server);
  await typed(laptop, tower);
  await online(tower, 'Laptop');
  await assert.rejects(tower.service.join({ number: await numberOf(tower) }, { instead: true }, press()), /in this My ID already/);
  await assert.rejects(laptop.service.join({ number: await numberOf(office) }, {}, press()), /already has a My ID/);
  assert.equal((await laptop.get()).joining, undefined);
  await laptop.service.join({ number: await numberOf(office) }, { instead: true }, press());
  const digits = await digitsOf(laptop);
  assert.equal(laptop.pc.store.look().root, tower.pc.store.look().root);
  await rings(office);
  await office.service.enter(others(digits), press());
  await stopOf(laptop);
  assert.equal((await laptop.get()).is, 'in');
  assert.equal(await names(laptop), 'Laptop,Tower');
  await typed(laptop, office, { instead: true });
  await knows(laptop, 'Laptop,Office');
  assert.equal(laptop.pc.store.look().root, office.pc.store.look().root);
  await until('the old one hears that it left', async () => (await tower.get()).devices.some(({ name, left }) => name === 'Laptop' && left !== undefined));
});

test('the device that would let it in was removed, and it knows that from before: it stays in the My ID it is in', async (t) => {
  const server = await meetingServer(t, { limits: LIMITS });
  const office = await firstHome(t, 'Office', server);
  const old = await newcomer(t, 'Old', server);
  await typed(old, office);
  const laptop = await newcomer(t, 'Laptop', server);
  await typed(laptop, office);
  await knows(old, 'Laptop,Office,Old');
  const number = await numberOf(office);
  old.stop();
  assert.deepEqual(await office.service.remove({ key: old.pc.me, asked: [], mine: [] }, press()), { ok: true });
  await knows(laptop, 'Laptop,Office');
  office.stop();
  await laptop.service.first({ instead: true }, press());
  const { root } = laptop.pc.store.look();
  await old.restart(); // it was off, so it believes it is in
  await laptop.service.join({ number }, { instead: true }, press());
  const digits = await digitsOf(laptop);
  await rings(old);
  await old.service.enter(digits, press());
  assert.equal(await stopOf(laptop), 'removed');
  assert.equal((await laptop.get()).is, 'in');
  assert.equal(laptop.pc.store.look().root, root);
});

test('a number needs the internet, and a number nobody has finds nobody', async (t) => {
  const none = await newcomer(t, 'Pocket', undefined, { timers: { ...quick, set: (run, ms) => quick.set(run, ms === 10_000 ? 200 : ms) } });
  await none.service.join({ number: NOBODYS }, {}, press());
  assert.equal(await stopOf(none), 'offline');
  const server = await meetingServer(t, { limits: LIMITS });
  const lost = await newcomer(t, 'Laptop', server);
  await lost.service.join({ number: NOBODYS }, {}, press());
  assert.equal(await stopOf(lost), 'nobody');
  assert.equal((await lost.get()).is, 'ask');
});

test('five wrong in a row: typing rests for an hour, also after a restart, and a scan goes on', async (t) => {
  const server = await meetingServer(t, { limits: LIMITS });
  const office = await firstHome(t, 'Office', server);
  const phone = await newcomer(t, 'Pocket', server);
  const number = await numberOf(office);
  for (let i = 0; i < 5; i++) {
    await phone.service.join({ number }, {}, press());
    const digits = await digitsOf(phone);
    await rings(office);
    assert.deepEqual(await office.service.enter(others(digits), press()), { no: i < 2 ? 'no-match' : 'scan' }); // from the third on it offers the code
    assert.equal(await stopOf(phone), i < 4 ? 'no-match' : 'rest');
  }
  assert.equal((await office.get()).quiet, true);
  const air = new Air(t);
  await office.restart(air.on('Office'));
  await phone.restart(air.on('Pocket'));
  await phone.service.join({ number }, {}, press());
  assert.equal(await stopOf(phone), 'rest');
  const again = (await phone.get()).joining!.again!;
  assert.ok(again > Date.now() + 50 * 60_000 && again <= Date.now() + 60 * 60_000);
  assert.equal((await office.get()).asking, undefined);
  await phone.service.join({ qr: await codeOf(office) }, {}, press());
  await isIn(phone);
});

test('it breaks off before its word went out: neither is in, and the key that gave it is worth nothing', async (t) => {
  const server = await meetingServer(t, { limits: LIMITS });
  const office = await firstHome(t, 'Office', server);
  let phone: Home | undefined;
  let cut = true;
  phone = await newcomer(t, 'Pocket', server, {
    card: () => { if (cut && phone?.pc.store.look().joining?.by) { cut = false; phone.service.stop(); throw new Error('no power'); } return { name: 'Pocket', kind: 'phone' }; },
  });
  await phone.service.join({ number: await numberOf(office) }, {}, press());
  const digits = await digitsOf(phone);
  await rings(office);
  assert.deepEqual(await office.service.enter(digits, press()), { no: 'no-match' });
  const { key, by } = phone.pc.store.look().joining!;
  assert.ok(by);
  assert.equal(entries(office).length, 1);
  await phone.restart();
  assert.equal(await stopOf(phone), 'late');
  assert.equal(phone.pc.store.look().joining?.by, undefined);
  assert.notEqual(phone.pc.store.look().joining?.key, key);
  await typed(phone, office);
  assert.equal(entries(office).length, 2);
});

test('the same for a device that had left its old My ID for it: it is in none and says so, and the next try brings it in', async (t) => {
  const server = await meetingServer(t, { limits: LIMITS });
  const office = await firstHome(t, 'Office', server);
  const tower = await firstHome(t, 'Tower', server);
  let laptop: Home | undefined;
  let cut = false;
  laptop = await newcomer(t, 'Laptop', server, {
    card: () => { if (cut && laptop?.pc.store.look().joining?.by) { cut = false; laptop.service.stop(); throw new Error('no power'); } return { name: 'Laptop', kind: 'pc' }; },
  });
  await typed(laptop, tower);
  cut = true;
  await laptop.service.join({ number: await numberOf(office) }, { instead: true }, press());
  const digits = await digitsOf(laptop);
  await rings(office);
  assert.deepEqual(await office.service.enter(digits, press()), { no: 'no-match' });
  await laptop.restart();
  assert.equal(await stopOf(laptop), 'late');
  assert.equal((await laptop.get()).is, 'left', 'its screen tells from this that it is in none now');
  assert.equal(entries(office).length, 1);
  await typed(laptop, office);
  assert.equal(laptop.pc.store.look().root, office.pc.store.look().root);
  assert.equal(entries(office).length, 2);
});

test('it breaks off after the PC let it in: with the next start it is in, and stands in the list once', async (t) => {
  const server = await meetingServer(t, { limits: LIMITS });
  let phone: Home | undefined;
  let cut = 0;
  let office: Home | undefined;
  office = await firstHome(t, 'Office', server, { card: () => { if (!cut && office && entries(office).length === 2) { cut++; phone!.service.stop(); } return { name: 'Office', kind: 'pc' }; } });
  phone = await newcomer(t, 'Pocket', server);
  await phone.service.join({ number: await numberOf(office) }, {}, press());
  const digits = await digitsOf(phone);
  await rings(office);
  assert.ok('ok' in await office.service.enter(digits, press()));
  assert.equal(cut, 1);
  assert.equal(phone.pc.is, 'none');
  await phone.restart();
  await isIn(phone);
  await online(office, 'Pocket');
  assert.equal(entries(office).length, 2);
  await knows(phone, 'Office,Pocket');
});

/** The PC let the phone in, the phone ended before it had its list, and its key store does not open at the next start. */
async function letInAndSealed(t: TestContext) {
  const server = await meetingServer(t, { limits: LIMITS });
  let phone: Home | undefined;
  let office: Home | undefined;
  let cut = 0;
  office = await firstHome(t, 'Office', server, { card: () => { if (!cut && office && entries(office).length === 2) { cut++; phone!.service.stop(); } return { name: 'Office', kind: 'pc' }; } });
  phone = await newcomer(t, 'Pocket', server);
  await phone.service.join({ number: await numberOf(office) }, {}, press());
  const digits = await digitsOf(phone);
  await rings(office);
  assert.ok('ok' in await office.service.enter(digits, press()));
  const key = (office.pc.store.look().list ?? []).flatMap((entry) => entry.t === 'add' ? [entry.key] : [])[0]!;
  const locked = { is: true, asked: 0, first: '' };
  phone.pc.seal = { ...seal, open: async (sealed) => {
    const opened = await seal.open(sealed);
    locked.first ||= opened;
    if (locked.is && opened === locked.first) { locked.asked++; throw new Error('this key does not open'); }
    return opened;
  } };
  await phone.restart({ store: phone.pc.store });
  await until('it says so', async () => (await phone.get()).is === 'sealed');
  return { office, phone, locked, key };
}

test('the key store is locked at the start after the PC let it in: it waits, and comes in with the same key', async (t) => {
  const { office, phone, locked, key } = await letInAndSealed(t);
  await assert.rejects(() => phone.service.joinAgain(press()), /cannot be opened right now/, 'once more is the same join, so it is the same key');
  const { asked } = locked;
  await until('it tries again by itself', () => locked.asked > asked + 1);
  assert.equal((await phone.get()).is, 'sealed');
  locked.is = false;
  await isIn(phone);
  assert.equal(phone.pc.me, key);
  assert.equal(entries(office).length, 2);
  await online(office, 'Pocket');
});

test('a new key takes the place of one that does not open only when the person connects again', async (t) => {
  const { office, phone, key } = await letInAndSealed(t);
  await phone.service.join({ number: await numberOf(office) }, {}, press());
  const digits = await digitsOf(phone);
  await rings(office);
  assert.ok('ok' in await office.service.enter(digits, press()));
  await isIn(phone);
  assert.notEqual(phone.pc.me, key);
});

test('the server goes away after the PC let it in: once it is back, the new device gets its list', async (t) => {
  const server = await meetingServer(t, { limits: LIMITS });
  let gone: Promise<void> | undefined;
  let office: Home | undefined;
  office = await firstHome(t, 'Office', server, { card: () => { if (office && entries(office).length === 2) gone ??= server.close(); return { name: 'Office', kind: 'pc' }; } });
  const phone = await newcomer(t, 'Pocket', server);
  await phone.service.join({ number: await numberOf(office) }, {}, press());
  const digits = await digitsOf(phone);
  await rings(office);
  void office.service.enter(digits, press()).catch(() => {});
  await until('the server is gone', () => gone !== undefined);
  await gone;
  await meetingServer(t, { limits: LIMITS, port: Number(new URL(server.url).port), records: server.records });
  await until('it is in', async () => { phone.service.wake(); return (await phone.get()).is === 'in'; }, 25_000);
  assert.equal(entries(office).length, 2);
  await knows(phone, 'Office,Pocket');
});

test('while the digits stand on this window, another process does not get the lock; after that it does', async (t) => {
  const server = await meetingServer(t, { limits: LIMITS });
  const office = await firstHome(t, 'Office', server);
  const tower = await firstHome(t, 'Tower', server);
  await numberOf(tower);
  await tower.service.join({ number: await numberOf(office) }, { instead: true }, press());
  await digitsOf(tower);
  const wanted = `${tower.pc.store.notes}.wanted`;
  writeFileSync(wanted, '');
  await new Promise((resolve) => setTimeout(resolve, 400));
  assert.ok(existsSync(wanted));
  assert.ok((await joiningOf(tower))?.digits);
  tower.service.joinCancel(press());
  await until('it hands over', () => !existsSync(wanted));
});

for (const state of ['wait for the server', 'are tried'] as const) {
  test(`while the digits typed on this window ${state}, another process does not get the lock; after that it does`, async (t) => {
    const server = await meetingServer(t, { limits: LIMITS });
    let there: (() => void) | undefined;
    let word: (() => void) | undefined;
    const timers: MyIdDeps['timers'] = { ...quick, set: (run, ms) => quick.set(run, ms === 30_000 ? 30_001 : ms) }; // time enough to look
    const office = await firstHome(t, 'Office', server, { timers: { ...timers, set: (run, ms) => {
      if (ms !== 15_000) return timers.set(run, ms);
      there = run; // the server has this device for so long
      return timers.set(() => {}, 60_000);
    } } });
    const phone = await newcomer(t, 'Pocket', server, { timers });
    await phone.service.join({ number: await numberOf(office) }, {}, press());
    const digits = await digitsOf(phone);
    await rings(office);
    if (state === 'are tried') {
      there!();
      const { say } = SealedTalk.prototype;
      t.mock.method(SealedTalk.prototype, 'say', function held(this: SealedTalk, said: Parameters<typeof say>[0]) {
        if (said.t === 'join') word = () => say.call(this, said); else say.call(this, said);
      });
    }
    const entered = office.service.enter(digits, press());
    const entry = async () => (await office.service.get({ window: true })).asking?.entry;
    await until('they do', async () => (state === 'are tried' ? word && (await entry())?.checking : (await entry())?.waiting));
    const wanted = `${office.pc.store.notes}.wanted`;
    writeFileSync(wanted, '');
    await new Promise((resolve) => setTimeout(resolve, 400));
    assert.ok(existsSync(wanted));
    rmSync(wanted);
    (state === 'are tried' ? word! : there!)();
    assert.ok('ok' in await entered);
    await isIn(phone);
    writeFileSync(wanted, '');
    await until('it hands over', () => !existsSync(wanted));
  });
}

test('an agent joins for the person like a press, and what everybody but the window is told holds no digits', async (t) => {
  const server = await meetingServer(t, { limits: LIMITS });
  const office = await firstHome(t, 'Office', server);
  const phone = await newcomer(t, 'Pocket', server);
  await phone.service.join({ number: await numberOf(office) }, {}, press('Ida'));
  await digitsOf(phone);
  const { joining } = await phone.get();
  assert.ok(joining?.until);
  assert.equal('digits' in joining, false);
  assert.equal(existsSync(phone.pc.store.notes) && readFileSync(phone.pc.store.notes, 'utf8').includes('digits'), false);
});

test('no joining word without a press, and nothing but digits of 0 to 9, two or four', async (t) => {
  const office = await firstHome(t, 'Office', undefined);
  const no = { by: 'window' } as never;
  await assert.rejects(office.service.join({ number: NOBODYS }, { instead: true }, no));
  await assert.rejects(office.service.joinAgain(no));
  assert.throws(() => office.service.joinCancel(no));
  await assert.rejects(office.service.enter('47', no));
  await assert.rejects(office.service.decline(no));
  for (const digits of ['4', '474', '४७', '4a', '']) await assert.rejects(office.service.enter(digits, press()), /four digits/);
});

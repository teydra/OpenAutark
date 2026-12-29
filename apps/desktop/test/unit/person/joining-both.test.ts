// A new device and one that is in, each with the way through the meeting server, the way without it, or both (My ID, joining): they
// find each other whatever the other one knows, the person sees one request, and the new one stands in the list once. And a crowd
// of strangers at her number, who can hold up the digits, but not the code.
// A device without `pairing` is one of before 29.12.2026: two digits, through the server.
// Owns: these assertions only. The old way alone: joining-calls.test.ts; the new one alone: joining-found.test.ts.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { press, until, type Home } from './homes.ts';
import { Air, codeOf } from './joining-air.ts';
import { digitsOf, entries, firstHome, isIn, joiningOf, knows, LIMITS, names, newcomer, numberOf, quick, rings, typed } from './joining-homes.ts';
import { meetingServer } from './meeting-server.ts';
import { key } from './people.ts';

/** How often each key was added to the list this device holds. */
const added = (one: Home): number[] => {
  const counts = new Map<string, number>();
  for (const entry of entries(one)) if (entry.t === 'add') counts.set(entry.key, (counts.get(entry.key) ?? 0) + 1);
  return [...counts.values()];
};
/** Whom these digits let in there, by its name. */
const lets = async (one: Home, digits: string): Promise<unknown> => {
  const entered = await one.service.enter(digits, press());
  return 'ok' in entered ? entered.name : entered;
};
/** Everything that is under way has time to end; what must not happen would have happened by then. */
const quiet = () => new Promise((resolve) => setTimeout(resolve, 1_500));

test('an older version is new: it shows two digits, and the PC that knows both ways takes them', async (t) => {
  const server = await meetingServer(t, { limits: LIMITS });
  const air = new Air(t);
  const office = await firstHome(t, 'Office', server, air.on('Office'));
  const phone = await newcomer(t, 'Phone', server);
  await phone.service.join({ number: await numberOf(office) }, {}, press());
  const digits = await digitsOf(phone);
  assert.match(digits, /^[0-9]{2}$/);
  await rings(office);
  assert.equal((await office.get()).asking?.digits, undefined, 'the field has two places');
  assert.equal(await lets(office, digits), 'Phone');
  await isIn(phone);
  await knows(office, 'Office,Phone');
  assert.deepEqual(added(office), [1]);
});

test('an older version lets a new PC in: that one shows four digits, says that the first two are enough, and they are', async (t) => {
  const server = await meetingServer(t, { limits: LIMITS });
  const air = new Air(t);
  const old = await firstHome(t, 'Old', server);
  const laptop = await newcomer(t, 'Laptop', server, air.on('Laptop'));
  await laptop.service.join({ number: await numberOf(old) }, {}, press());
  const digits = await digitsOf(laptop);
  assert.match(digits, /^[0-9]{4}$/);
  await rings(old);
  await until('it says that the other one is older', async () => (await joiningOf(laptop))?.older === true);
  assert.equal(await digitsOf(laptop), digits, 'the digits stay the same');
  assert.equal(await lets(old, digits.slice(0, 2)), 'Laptop');
  await isIn(laptop);
  await knows(laptop, 'Laptop,Old');
  assert.deepEqual([added(old), added(laptop)], [[1], [1]]);
});

test('both know both ways: one request with four places, and the new PC stands in the list once', async (t) => {
  const server = await meetingServer(t, { limits: LIMITS });
  const air = new Air(t);
  const office = await firstHome(t, 'Office', server, air.on('Office'));
  const laptop = await newcomer(t, 'Laptop', server, air.on('Laptop'));
  await laptop.service.join({ number: await numberOf(office) }, {}, press());
  const digits = await digitsOf(laptop);
  await rings(office);
  const seen = new Set<string>();
  for (let i = 0; i < 30; i++) { // while the old request arrives as well
    const { count, digits: places } = (await office.get()).asking ?? {};
    seen.add(`${count} ${places}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.deepEqual([...seen], ['1 4']);
  assert.equal(await lets(office, digits), 'Laptop');
  await isIn(laptop);
  await quiet();
  assert.equal((await office.get()).asking, undefined, 'the old request went with it');
  assert.deepEqual([await names(office), await names(laptop)], ['Laptop,Office', 'Laptop,Office']);
  assert.deepEqual([added(office), added(laptop)], [[1], [1]]);
});

test('two of her devices answer in the same moment, one each way: the new PC is stored once, everywhere', async (t) => {
  const server = await meetingServer(t, { limits: LIMITS });
  const air = new Air(t);
  const office = await firstHome(t, 'Office', server, air.on('Office'));
  const old = await newcomer(t, 'Old', server);
  await typed(old, office);
  await knows(old, 'Office,Old');
  const laptop = await newcomer(t, 'Laptop', server, air.on('Laptop'));
  await laptop.service.join({ number: await numberOf(office) }, {}, press());
  const digits = await digitsOf(laptop);
  await Promise.all([rings(office), rings(old)]);
  const came = await Promise.all([office.service.enter(digits, press()), old.service.enter(digits.slice(0, 2), press())]);
  assert.equal(came.filter((one) => 'ok' in one).length, 1, JSON.stringify(came));
  await isIn(laptop);
  for (const one of [office, old, laptop]) await knows(one, 'Laptop,Office,Old');
  await quiet();
  for (const one of [office, old, laptop]) {
    assert.deepEqual([await names(one), added(one)], ['Laptop,Office,Old', [1, 1]]);
    assert.equal((await one.get()).asking, undefined);
  }
});

test('a hundred strangers ask at her number: one request on the screen, no digits tried, and her code still lets her own PC in', async (t) => {
  const air = new Air(t);
  const office = await firstHome(t, 'Office', undefined, air.on('Office'));
  const number = await numberOf(office);
  const crowd = await Promise.all(Array.from({ length: 100 }, (_, i) => {
    const me = key(`stranger ${i}`);
    return air.on(`Stranger ${i}`).pairing!.ask({
      to: { number, digits: '0000' }, want: 'device', kind: 'pc', me: { key: me.pub, sign: me.sign },
      about: { dev: { name: `Stranger ${i}`, kind: 'pc', pub: me.pub } }, keep: async () => { assert.fail('a stranger came in'); },
    });
  }));
  await rings(office);
  await until('it is crowded', async () => (await office.get()).asking?.full);
  await quiet();
  assert.equal((await office.get()).asking?.count, 1);
  assert.deepEqual(await office.service.enter('0000', press()), { no: 'full' }, 'even digits that would be right are not tried');
  const laptop = await newcomer(t, 'Laptop', undefined, { ...air.on('Laptop'), timers: quick });
  await laptop.service.join({ qr: await codeOf(office) }, {}, press());
  // A hundred devices in this one process read each other's requests, which keeps it busy with her PC switched off as well.
  for (let i = 0; i < 300 && (await laptop.get()).is !== 'in'; i++) await new Promise((resolve) => setTimeout(resolve, 150));
  await isIn(laptop);
  assert.deepEqual([await names(office), added(office)], ['Laptop,Office', [1]]);
  for (const one of crowd) one.stop();
});

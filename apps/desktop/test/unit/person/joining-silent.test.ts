// A device that is in a My ID and joins another one while nobody speaks for it here: its key there does not open, was made on
// another machine, or another Autark on this PC holds it. It leaves the old My ID when its key can say so, and only for a list.

import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import type { MyIdDeps } from '../../../src/runtime/person/service.ts';
import { press, until, type Home } from './homes.ts';
import { digitsOf, entries, firstHome, isIn, joiningOf, knows, LIMITS, names, newcomer, numberOf, online, quick, rings, stopOf, typed } from './joining-homes.ts';
import { meetingServer } from './meeting-server.ts';
import { seal } from './pcs.ts';

type Why = 'sealed' | 'copied';

/** The laptop is in the tower's My ID and wants to go to the office's. `cut`: where Autark on the laptop ends in the middle. */
async function between(t: TestContext) {
  const server = await meetingServer(t, { limits: LIMITS });
  const at: { office?: Home; laptop?: Home; cut?: 'before its word' | 'after it was let in' } = {};
  const ends = (): void => { delete at.cut; at.laptop!.stop(); };
  const isLetIn = (): boolean => {
    const key = at.laptop!.pc.store.look().joining?.key;
    return entries(at.office!).some((entry) => entry.t === 'add' && entry.key === key);
  };
  const office = at.office = await firstHome(t, 'Office', server, {
    card: () => { if (at.cut === 'after it was let in' && isLetIn()) ends(); return { name: 'Office', kind: 'pc' }; },
  });
  const tower = await firstHome(t, 'Tower', server);
  const laptop = at.laptop = await newcomer(t, 'Laptop', server, {
    card: () => { if (at.cut === 'before its word' && at.laptop!.pc.store.look().joining?.by) { ends(); throw new Error('no power'); } return { name: 'Laptop', kind: 'pc' }; },
  });
  await typed(laptop, tower);
  await online(tower, 'Laptop');
  const lock = { is: true, first: '' };
  /** From the next start on its key there does not speak. */
  const silent = async (why: Why): Promise<void> => {
    if (why === 'copied') laptop.pc.mark = 'another machine';
    else {
      laptop.pc.seal = { ...seal, open: async (sealed) => {
        const opened = await seal.open(sealed);
        lock.first ||= opened;
        if (lock.is && opened === lock.first) throw new Error('this key does not open');
        return opened;
      } };
    }
    await laptop.restart();
    await until('it says so', async () => (await laptop.get()).is === why);
  };
  /** The number typed on the laptop, its digits at the office. With `instead` it speaks for the My ID it leaves, maybe only since this
   *  request: its line to the tower stands before the digits are typed, as it does when a person types them. */
  const goes = async (one = laptop, options: { instead?: boolean } = {}, by = press()): Promise<void> => {
    await one.service.join({ number: await numberOf(office) }, options, by);
    const digits = await digitsOf(one);
    await rings(office);
    if (options.instead) await online(one, 'Tower');
    const entered = await office.service.enter(digits, press());
    assert.ok('ok' in entered, `not in: ${JSON.stringify(entered)}`);
  };
  const root = (one: Home) => one.pc.store.look().root;
  const heard = () => until('the old one hears that it left', async () => (await tower.get()).devices.some(({ name, left }) => name === 'Laptop' && left !== undefined));
  return { server, at, office, tower, laptop, lock, silent, goes, root, heard, old: laptop.pc.me };
}

for (const why of ['sealed', 'copied'] as const) {
  test(`its key there is ${why}: it comes in with a new one, and until then it says what is wrong with the old one`, async (t) => {
    const { office, laptop, silent, root, old } = await between(t);
    await silent(why);
    await laptop.service.join({ number: await numberOf(office) }, {}, press());
    const digits = await digitsOf(laptop);
    assert.equal((await laptop.get()).is, why);
    await rings(office);
    assert.ok('ok' in await office.service.enter(digits, press()));
    await isIn(laptop);
    await knows(laptop, 'Laptop,Office');
    assert.equal(root(laptop), root(office));
    assert.notEqual(laptop.pc.me, old);
    assert.equal(entries(office).length, 2);
    await online(office, 'Laptop');
  });

  test(`its key there is ${why}, and Autark ends after the other one let it in: with the next start it is in, listed once`, async (t) => {
    const { at, office, tower, laptop, silent, goes, root } = await between(t);
    await silent(why);
    at.cut = 'after it was let in';
    await goes();
    assert.equal(root(laptop), root(tower), 'without the list it is where it was');
    await laptop.restart();
    await isIn(laptop);
    assert.equal(root(laptop), root(office));
    assert.equal(entries(office).length, 2);
    await knows(laptop, 'Laptop,Office');
  });
}

test('its next look at the key comes while a request holds the lock: once that is cancelled it looks again, and speaks', async (t) => {
  const { tower, laptop, office, lock, silent, root } = await between(t);
  await silent('sealed');
  let look: (() => void) | undefined;
  await laptop.restart({ timers: { ...quick, set: (run, ms) => {
    if (look || ms !== 5_000) return quick.set(run, ms);
    look = run;
    return quick.set(() => {}, 60_000);
  } } });
  await until('it says so', async () => look && (await laptop.get()).is === 'sealed');
  await laptop.service.join({ number: await numberOf(office) }, {}, press());
  await digitsOf(laptop);
  look!();
  lock.is = false;
  await new Promise((resolve) => setTimeout(resolve, 50));
  laptop.service.joinCancel(press());
  await online(tower, 'Laptop'); // nobody looks at the laptop's screen, which would try the key as well
  assert.equal(root(laptop), root(tower));
});

test('its key opens again before the list came: it leaves the old My ID with it, once the list is there', async (t) => {
  const { at, office, tower, laptop, lock, silent, goes, root, heard } = await between(t);
  await silent('sealed');
  at.cut = 'after it was let in';
  await goes();
  office.stop();
  lock.is = false;
  await laptop.restart();
  await until('it asks for its list', async () => (await joiningOf(laptop))?.proved);
  assert.equal(await names(laptop), 'Laptop,Tower', 'nobody gave it a list yet');
  assert.equal((await tower.get()).devices.some(({ left }) => left !== undefined), false);
  await online(laptop, 'Tower'); // it speaks only since this start
  await office.restart();
  laptop.service.wake();
  await until('it is in', async () => { laptop.service.wake(); return root(laptop) === root(office); }, 20_000);
  await heard();
  await knows(laptop, 'Laptop,Office');
  assert.equal(entries(office).length, 2);
});

test('its key opens again, and the other one says it never let it in: it stays in the My ID it is in', async (t) => {
  const { at, office, tower, laptop, lock, silent, root, old } = await between(t);
  await silent('sealed');
  await laptop.service.join({ number: await numberOf(office) }, {}, press());
  const digits = await digitsOf(laptop);
  await rings(office);
  at.cut = 'before its word';
  assert.deepEqual(await office.service.enter(digits, press()), { no: 'no-match' });
  assert.ok(laptop.pc.store.look().joining?.by);
  lock.is = false;
  await laptop.restart();
  assert.equal(await stopOf(laptop), 'late');
  assert.equal(root(laptop), root(tower));
  assert.equal(laptop.pc.me, old);
  assert.equal(entries(office).length, 1);
  await online(tower, 'Laptop');
  assert.equal((await tower.get()).devices.some(({ left }) => left !== undefined), false);
});

test('its key opens again, and the one that let it in is removed there: for a list without that one it leaves nothing, and asks on', async (t) => {
  const { server, at, office, tower, laptop, lock, silent, goes, root, old } = await between(t);
  let given = 0;
  const garage = await newcomer(t, 'Garage', server, { card: () => { given++; return { name: 'Garage', kind: 'phone' }; } });
  await typed(garage, office);
  await online(office, 'Garage');
  await silent('sealed');
  at.cut = 'after it was let in';
  await goes();
  await until('the garage has heard of it', () => entries(garage).length === 3);
  office.stop();
  const asked = garage.service.falls(office.pc.me).map(({ key }) => key);
  assert.equal(asked.length, 1, 'the laptop, which the office let in');
  assert.deepEqual(await garage.service.remove({ key: office.pc.me, asked, mine: asked }, press()), { ok: true });
  lock.is = false;
  given = 0;
  await laptop.restart();
  await until('the garage gave its list twice', () => given > 1); // nobody wakes it: the same run goes on after the first one
  assert.deepEqual(laptop.lines.filter((line) => line.includes('joining stopped')), []);
  assert.deepEqual({ is: laptop.pc.is, me: laptop.pc.me, root: root(laptop) }, { is: 'in', me: old, root: root(tower) });
  await online(tower, 'Laptop');
  assert.equal((await tower.get()).devices.some(({ left }) => left !== undefined), false);
});

test('an agent joins from an Autark that does not speak on this PC: the other one hands over, and the old My ID hears that it left', async (t) => {
  const { office, laptop, goes, root, heard } = await between(t);
  const beside = laptop.beside();
  await beside.service.start();
  await until('it says whose window it is', async () => (await beside.get()).elsewhere);
  await goes(beside, { instead: true }, press('Ida'));
  await isIn(beside);
  assert.equal(root(laptop), root(office));
  await heard();
  assert.equal(entries(office).length, 2);
});

test('another Autark had the key at the start and is gone: joining takes it, and the old My ID hears that it left', async (t) => {
  const { office, laptop, goes, root, heard } = await between(t);
  laptop.stop();
  await laptop.pc.speak();
  await laptop.restart();
  assert.ok((await laptop.get()).elsewhere);
  laptop.pc.speaker.release();
  await goes(laptop, { instead: true });
  await isIn(laptop);
  assert.equal(root(laptop), root(office));
  await heard();
  assert.equal(entries(office).length, 2);
});

test('it says that its key does not open, and at the press it does: without the person\'s yes it stays where it is, and speaks', async (t) => {
  const { office, tower, laptop, lock, silent, root } = await between(t);
  // Its own next look comes late, so that the press is the first to open the key.
  const timers: MyIdDeps['timers'] = { ...quick, set: (run, ms) => quick.set(run, ms === 5_000 || ms === 30_000 ? 60_000 : ms) };
  await silent('sealed');
  await laptop.restart({ timers });
  assert.equal((await laptop.get()).is, 'sealed');
  lock.is = false;
  await assert.rejects(laptop.service.join({ number: await numberOf(office) }, {}, press()), /already has a My ID/);
  assert.equal(root(laptop), root(tower));
  assert.equal((await laptop.get()).is, 'in');
  assert.equal((await laptop.get()).joining, undefined);
  await online(tower, 'Laptop');
  assert.equal(entries(tower).length, 2);
});

test('a request that stopped does not keep a key that opens again from speaking: the menu tries it', async (t) => {
  const { office, tower, laptop, lock, silent, root } = await between(t);
  let later = 0;
  const timers: MyIdDeps['timers'] = { ...quick, set: (run, ms) => quick.set(run, ms === 5_000 || ms === 30_000 ? 60_000 : ms) };
  await silent('sealed');
  await laptop.restart({ timers, clock: { now: () => Date.now() + later } as MyIdDeps['clock'] });
  await laptop.service.join({ number: await numberOf(office) }, {}, press());
  await rings(office);
  await office.service.decline(press());
  assert.equal(await stopOf(laptop), 'declined');
  lock.is = false;
  later = 6_000;
  await until('it is in again', async () => (await laptop.get()).is === 'in');
  assert.equal(root(laptop), root(tower));
  await online(tower, 'Laptop');
});

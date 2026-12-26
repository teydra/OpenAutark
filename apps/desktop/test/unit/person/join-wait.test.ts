// Digits typed on a device that came to the server only a moment ago (My ID, joining, 24.12.2026): the person's new device may not have
// found it yet, so they wait until it has and are then tried once. What ends the wait uses up no try.

import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { Reach } from '../../../src/runtime/person/join/reach.ts';
import { reachedIn } from '../../link-vectors/person-line-meeting.ts';
import { asks, clockOf, deskOf, guesses, holds, word, type DeskRig } from './join-rig.ts';
import { until } from './homes.ts';
import { pc } from './pcs.ts';
import { fakeTimers } from './timers.ts';

const calm = () => new Promise((resolve) => setTimeout(resolve, 60));

/** A device that the server took a moment ago. */
async function justCame(t: TestContext): Promise<{ rig: DeskRig; reach: Reach }> {
  const one = await pc(t, 'laptop');
  await one.speaker.begin();
  const time = fakeTimers(Date.UTC(2026, 11, 24));
  const reach = new Reach({ clock: clockOf(time), timers: time.timers });
  t.after(() => reach.stop());
  const rig = await deskOf(t, one, time, 'pc', reach);
  reach.reached(true);
  return { rig, reach };
}
/** What becomes of an entry, without waiting for it. */
function entry(done: Promise<unknown>): { over: boolean; is?: unknown } {
  const one: { over: boolean; is?: unknown } = { over: false };
  void done.then((is) => { Object.assign(one, { over: true, is }); }, (is: unknown) => { Object.assign(one, { over: true, is }); });
  return one;
}

test('digits wait until fifteen seconds after it came to the server; then they are tried once, against all that ask by then', async (t) => {
  const { rig } = await justCame(t);
  const one = await asks(rig, { digits: '11' });
  await holds(rig, 1);
  rig.time.run(2_000);
  const typed = entry(rig.desk.enter('47'));
  await calm();
  rig.time.run(3_000);
  const two = await asks(rig, { digits: '22' });
  await holds(rig, 2);
  rig.time.run(9_999);
  await calm();
  assert.deepEqual([guesses(one), guesses(two), typed.over, rig.desk.state()?.count], [0, 0, false, 2]);
  rig.time.run(1);
  await Promise.all([word(one, 'answer'), word(two, 'answer')]);
  one.talk.end('no_match');
  two.talk.end('no_match');
  await until('the entry is over', () => typed.over);
  assert.deepEqual([typed.is, guesses(one), guesses(two)], [{ no: 'no-match' }, 1, 1]);
});

test('after the fifteen seconds nothing waits any more', async (t) => {
  const { rig } = await justCame(t);
  rig.time.run(15_000);
  const one = await asks(rig);
  await holds(rig, 1);
  entry(rig.desk.enter('47'));
  await word(one, 'answer');
  assert.equal(rig.time.at, Date.UTC(2026, 11, 24) + 15_000);
});

test('the new device ends it, or the person says no: the wait is over, and there was no try', async (t) => {
  for (const ends of ['cancel', 'decline'] as const) {
    const { rig } = await justCame(t);
    const one = await asks(rig);
    await holds(rig, 1);
    const typed = entry(rig.desk.enter('47'));
    await calm();
    if (ends === 'cancel') one.talk.end('cancelled'); else await rig.desk.decline();
    await until('the entry is over', () => typed.over);
    assert.deepEqual([typed.is, guesses(one), rig.time.at], [{ no: 'none' }, 0, Date.UTC(2026, 11, 24)]);
  }
});

test('the connection to the server is lost, or this part of the app stops: no try, also not when it is back at once', async (t) => {
  for (const ends of ['lost', 'stop'] as const) {
    const { rig, reach } = await justCame(t);
    const near = await asks(rig, { address: '192.168.1.66' });
    await holds(rig, 1);
    const typed = entry(rig.desk.enter('47'));
    await calm();
    if (ends === 'lost') { reach.reached(false); reach.reached(true); } else rig.desk.stop();
    await until('the entry is over', () => typed.over);
    assert.equal(guesses(near), 0);
    if (ends === 'lost') assert.deepEqual(typed.is, { no: 'none' });
    else assert.match(String(typed.is), /speaks for this device now/);
    if (ends === 'stop') continue;
    const again = entry(rig.desk.enter('47'));
    rig.time.run(14_999);
    await calm();
    assert.deepEqual([again.over, guesses(near)], [false, 0], 'the time counts from the new connection');
    rig.time.run(1);
    await word(near, 'answer');
  }
});

test('an entry still in the queue does not follow a new connection, and the line is not used', async (t) => {
  const { rig, reach } = await justCame(t);
  const one = await asks(rig, { address: '192.168.1.66' });
  await holds(rig, 1);
  rig.time.run(1_000);
  const line = { at: rig.time.at, body: '47' };
  const typed = entry(rig.desk.enter('47'));
  const said = entry(rig.desk.agentEnters('47', line));
  reach.reached(false);
  reach.reached(true);
  await until('both entries are over', () => typed.over && said.over);
  assert.deepEqual([typed.is, said.is], [{ no: 'none' }, { no: 'none' }]);
  assert.deepEqual([guesses(one), 'used' in line, rig.tries.onlyTyped], [0, false, false]);
});

test('without the server, digits go to the request on the own network alone', async (t) => {
  const { rig, reach } = await justCame(t);
  const [far, near] = [await asks(rig), await asks(rig, { address: '192.168.1.66' })];
  await holds(rig, 2);
  reach.reached(false);
  entry(rig.desk.enter('47'));
  await word(near, 'answer');
  await calm();
  assert.equal(guesses(far), 0);
});

test('a scanned code names this device: nothing waits', async (t) => {
  const { rig } = await justCame(t);
  const { value } = rig.desk.openCode();
  const one = await asks(rig, { scanned: value });
  await holds(rig, 1);
  entry(rig.desk.enter('47'));
  await word(one, 'answer');
  assert.equal(rig.time.at, Date.UTC(2026, 11, 24));
});

const waiting = (rig: DeskRig) => until('the entry is waiting', () => rig.desk.entry.waiting);

test('a scan ends a typed wait and its queue without trying any of those entries; a fresh pair goes to the scan at once', async (t) => {
  const { rig } = await justCame(t);
  const old = await asks(rig);
  await holds(rig, 1);
  const { value } = rig.desk.openCode();
  rig.tries.miss(); rig.tries.miss(); // one more miss would silence the desk
  const group = rig.desk.entry.group;
  const first = entry(rig.desk.enter(old.digits));
  const pending = await waiting(rig);
  const next = entry(rig.desk.enter(old.digits));
  const line = { at: rig.time.at + 1, body: old.digits };
  const said = entry(rig.desk.agentEnters(old.digits, line));
  const scan = await asks(rig, { scanned: value });
  await word(scan, 'here');
  await until('all three entries ended', () => first.over && next.over && said.over);
  assert.deepEqual([first.is, next.is, said.is], [{ no: 'none' }, { no: 'none' }, { no: 'none' }]);
  assert.deepEqual([guesses(old), guesses(scan), 'used' in line, rig.tries.onlyTyped, rig.desk.quiet], [0, 0, false, false, false]);
  assert.notEqual(rig.desk.entry.group, group);
  assert.equal(rig.desk.entry.waiting, undefined);
  rig.desk.cancelEntry(pending);
  entry(rig.desk.enter(scan.digits));
  await word(scan, 'answer');
  assert.deepEqual([guesses(old), guesses(scan), rig.time.at], [0, 1, Date.UTC(2026, 11, 24)]);
});

test('Cancel takes back just the waiting entry, not a second wait or an answer already in progress', async (t) => {
  const { rig } = await justCame(t);
  const one = await asks(rig);
  await holds(rig, 1);
  rig.tries.miss(); rig.tries.miss();
  const first = entry(rig.desk.enter(one.digits));
  const before = await waiting(rig);
  rig.desk.cancelEntry(before);
  await until('the entry ended', () => first.over);
  assert.deepEqual([first.is, guesses(one), rig.desk.state()?.count, rig.desk.quiet], [{ no: 'none' }, 0, 1, false]);
  const second = entry(rig.desk.enter(one.digits));
  const now = await waiting(rig);
  assert.notEqual(now, before);
  rig.desk.cancelEntry(before);
  assert.equal(rig.desk.entry.waiting, now);
  rig.time.run(15_000);
  assert.equal(rig.desk.entry.waiting, undefined, 'Cancel is gone at the deadline');
  rig.desk.cancelEntry(now);
  await word(one, 'answer');
  rig.desk.cancelEntry(now);
  assert.deepEqual([guesses(one), rig.desk.entry.checking, second.over, one.over], [1, true, false, false]);
  one.talk.end('no_match');
  await until('the try ended', () => second.over);
  assert.deepEqual(second.is, { no: 'no-match' });
});

test('a later full notice does not end a wait or spend a try', async (t) => {
  const { rig } = await justCame(t);
  const one = await asks(rig);
  await holds(rig, 1);
  const typed = entry(rig.desk.enter(one.digits));
  const pending = await waiting(rig);
  rig.desk.full();
  await until('the server places are full', () => rig.desk.state()?.full);
  assert.equal(rig.desk.entry.waiting, pending);
  assert.equal(typed.over, false);
  rig.time.run(15_000);
  await until('the entry ended', () => typed.over);
  assert.deepEqual([typed.is, guesses(one), rig.desk.entry.waiting], [{ no: 'full' }, 0, undefined]);
});

test('an agent enters digits that were said in those fifteen seconds: only when nobody asked after the line', async (t) => {
  for (const later of [false, true]) {
    const { rig } = await justCame(t);
    const one = await asks(rig);
    await holds(rig, 1);
    rig.time.run(1_000);
    const line = { at: rig.time.at, body: '47' };
    rig.time.run(1_000);
    const typed = entry(rig.desk.agentEnters('47', line));
    await calm();
    const two = later ? await asks(rig) : undefined;
    if (two) await holds(rig, 2);
    rig.time.run(13_000);
    if (!two) { await word(one, 'answer'); continue; }
    await until('the entry is over', () => typed.over);
    assert.deepEqual([typed.is, guesses(one), guesses(two)], [{ no: 'unsaid' }, 0, 0]);
  }
});

test('new devices find this one once the server said yes to its number, and not any more from the end of that connection on', async () => {
  assert.deepEqual(await reachedIn('the connection breaks: on the next one it is not to be found until `have` said yes again'), [
    { at: 0, is: false }, { at: 200, is: true }, { at: 5_000, is: false }, { at: 60_000, is: false }, { at: 60_200, is: true },
  ]);
});

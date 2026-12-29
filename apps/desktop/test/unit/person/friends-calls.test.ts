// The signals of a call between friends (runtime/person/friends: calls, board, notice): who hears a ring, who hears that it is over,
// what is worth nothing any more, and that the windows of the PC's other companies hear the same as the one that speaks.

import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import type { FriendCallStep } from '../../../src/shared/model/friends.ts';
import { device, has, Mail, nameOf, person, rowOf, type Device, type Person } from './friends-rig.ts';
import { key } from './people.ts';

/** Mia with A calls; Ben has C and D. */
function three(t: TestContext) {
  const mail = new Mail();
  const [mia, ben] = [person('M', 'Mia', 'R:A'), person('N', 'Ben', 'R:C C+D')];
  const [a, c, d] = [device(t, mail, mia, 'A'), device(t, mail, ben, 'C'), device(t, mail, ben, 'D')];
  has(a, rowOf(mia, 'A', ben, 'C'));
  for (const one of [c, d]) has(one, rowOf(ben, 'C', mia, 'A'));
  for (const one of [a, c, d]) one.speak();
  mail.flow();
  return { mail, mia, ben, a, c, d };
}
const step = (from: Device, friend: Person, what: FriendCallStep, more: Record<string, unknown> = {}, call = 'call_1') =>
  from.friends.ask('friendCall', { id: key(friend.root).pub, call, do: what, ...more });
/** The steps this device's screen was told: what, from which device, why. */
const told = (at: Device) => at.calls().map(({ do: what, device: from, why }) => [what, nameOf(from), why].filter(Boolean).join(' '));
const until = async (what: () => boolean, name: string) => {
  for (const end = Date.now() + 5_000; !what();) {
    if (Date.now() > end) throw new Error(`${name} did not come`);
    await new Promise((next) => setTimeout(next, 10));
  }
};

test('it rings on every device of the friend; one picks up, the others stop, and the sound goes to that one alone', async (t) => {
  const { mail, mia, ben, a, c, d } = three(t);
  await step(a, ben, 'ring');
  mail.flow();
  assert.deepEqual([told(c), told(d), c.notices, d.notices], [['ring A'], ['ring A'], ['Mia: is calling you'], ['Mia: is calling you']]);

  await step(c, mia, 'take', { to: key('A').pub });
  mail.flow();
  assert.deepEqual(told(a), ['take C']);
  await step(a, ben, 'end', { why: 'taken' });
  await step(a, ben, 'offer', { sdp: 'the offer', to: key('C').pub });
  mail.flow();
  await step(c, mia, 'answer', { sdp: 'the answer', to: key('A').pub });
  mail.flow();
  // C's own end is for the windows of its PC's other companies: they rang as well.
  assert.deepEqual([told(c), told(d), told(a)], [['ring A', 'end C taken', 'offer A'], ['ring A', 'end A taken'], ['take C', 'answer C']]);
  assert.deepEqual([a.calls().at(-1)!.sdp, c.calls().at(-1)!.sdp], ['the answer', 'the offer']);
  mail.time.run(120_000);
  assert.deepEqual([c.notices.length, d.notices.length], [1, 1], 'a call somebody answered is not missed');
});

test('declined on one device: the caller hears it, and it is quiet everywhere', async (t) => {
  const { mail, mia, ben, a, c, d } = three(t);
  await step(a, ben, 'ring');
  mail.flow();
  await step(d, mia, 'end', { why: 'declined' });
  mail.flow();
  assert.deepEqual(told(a), ['end D declined']);
  await step(a, ben, 'end', { why: 'declined' });
  mail.flow();
  assert.deepEqual([told(c), c.notices], [['ring A', 'end A declined'], ['Mia: is calling you']]);
  mail.time.run(60_000);
  assert.equal(d.notices.length, 1);
});

test('a ring nobody hears within half a minute is no call any more: it neither arrives late nor stands', async (t) => {
  const { mail, ben, a, c, d } = three(t);
  mail.off.add('C');
  await step(a, ben, 'ring');
  mail.flow();
  mail.time.run(31_000);
  mail.off.delete('C');
  mail.flow();
  assert.deepEqual([told(c), c.notices, told(d), d.notices], [[], [], ['ring A'], ['Mia: is calling you', 'Mia: Missed call']]);
  assert.deepEqual(mail.for('C'), []);
});

test('hung up before a device was reached: that device hears of no call', async (t) => {
  const { mail, ben, a, c, d } = three(t);
  mail.off.add('C');
  await step(a, ben, 'ring');
  mail.flow();
  await step(a, ben, 'end', { why: 'hung' });
  assert.deepEqual(mail.for('C'), ['call'], 'only the end waits');
  mail.off.delete('C');
  mail.flow();
  assert.deepEqual([told(c), c.notices], [['end A hung'], []]);
  assert.deepEqual([told(d), d.notices], [['ring A', 'end A hung'], ['Mia: is calling you', 'Mia: Missed call']]);
});

test('a window that opens while it rings hears the ring, and one that opens afterwards does not', async (t) => {
  const { mail, ben, a, c } = three(t);
  await step(a, ben, 'ring');
  mail.flow();
  await c.state();
  mail.time.run(1);
  assert.deepEqual(told(c), ['ring A', 'ring A']);
  await step(a, ben, 'end', { why: 'hung' });
  mail.flow();
  await c.state();
  mail.time.run(1);
  assert.deepEqual(told(c), ['ring A', 'ring A', 'end A hung']);
});

test('a step that comes twice is told once; nonsense is refused; a stranger\'s ring reaches nobody', async (t) => {
  const { mail, a, c } = three(t);
  const ring = { w: 'call', call: 'call_1', do: 'ring' };
  for (const id of ['x1', 'x2']) assert.equal(mail.says('A', 'C', ring, id), 'kept');
  for (const bad of [{ do: 'open' }, { call: 'a call' }, { call: '' }, { sdp: 'x' }, { do: 'offer' }, { do: 'offer', sdp: 'x'.repeat(60_001) }, { why: 'hung' }, { do: 'end', why: 'tired' }])
    assert.equal(mail.says('A', 'C', { ...ring, ...bad }), 'refused', JSON.stringify(bad).slice(0, 60));
  assert.equal(mail.says('X', 'C', { ...ring, call: 'call_2' }), 'refused');
  assert.deepEqual([told(c), c.notices.length], [['ring A'], 1]);
  await assert.rejects(step(a, person('N', 'Ben', 'R:C'), 'offer', { sdp: 'x', to: key('X').pub }), { code: 'not_found' });
});

test('another friend cannot end a ring that is not theirs', async (t) => {
  const { mail, mia, ben, a, c } = three(t);
  const ida = person('O', 'Ida', 'R:F');
  const f = device(t, mail, ida, 'F');
  has(f, rowOf(ida, 'F', ben, 'C'));
  has(c, rowOf(ben, 'C', ida, 'F'));
  f.speak(); c.friends.look();
  await step(a, ben, 'ring');
  mail.flow();
  await step(f, ben, 'end', { why: 'hung' });
  mail.flow();
  await c.state();
  mail.time.run(1);
  assert.equal(told(c).at(-1), 'ring A', 'it still stands');
  await step(c, mia, 'take');
  mail.flow();
  assert.deepEqual(told(a), ['take C']);
});

test('removed while it rings: it is over at once, and the next ring does not arrive', async (t) => {
  const { mail, mia, ben, a, c, d } = three(t);
  await step(a, ben, 'ring');
  mail.flow();
  await c.friends.ask('friendRemove', { id: key('M').pub });
  assert.deepEqual([told(c), c.notices], [['ring A', 'end A hung'], ['Mia: is calling you']]);
  mail.flow();
  assert.deepEqual(told(d), ['ring A', 'end A hung'], 'his other device heard it from the first');
  await step(a, ben, 'ring', {}, 'call_2');
  mail.flow();
  assert.deepEqual([told(c).length, told(d).length], [2, 2]);
  assert.equal(mail.says('A', 'D', { w: 'call', call: 'call_3', do: 'ring' }), 'refused');
  await assert.rejects(step(c, mia, 'ring'), { code: 'not_found' });
});

test('two companies on one PC: both windows ring, and when one picks up the other hears that it is over', async (t) => {
  const { mail, mia, ben, a, c } = three(t);
  const other = device(t, mail, ben, 'C', c, { call: (call, input) => c.friends.do(call, input) });
  await step(a, ben, 'ring');
  mail.flow();
  await until(() => other.calls().length > 0, 'the ring');
  assert.deepEqual([told(other), other.notices], [['ring A'], []], 'only the one that speaks shows a notice');
  assert.deepEqual((await other.state()).friends.map(({ name }) => name), ['Mia']);

  await step(c, mia, 'take', { to: key('A').pub });
  mail.flow();
  await until(() => told(other).at(-1) === 'end C taken', 'the end');
  assert.deepEqual(told(other), ['ring A', 'ring A', 'end C taken'], 'the second one because it asked for the friends meanwhile');

  // The other way round: the window that does not speak calls, and writes.
  await step(other, mia, 'ring', {}, 'call_2');
  await other.write(mia, 'From the other company');
  mail.flow();
  assert.deepEqual([told(a).at(-1), await a.chat(ben)], ['ring C', ['From the other company']]);
  await step(a, ben, 'take', { to: key('C').pub }, 'call_2');
  mail.flow();
  await until(() => told(other).at(-1) === 'take A', 'the answer');
  await until(() => other.events.some(({ event, data }) => event === 'myId.friendLine' && (data as { id: string }).id === key('M').pub), 'the line');
  assert.deepEqual(await other.chat(mia), ['me: From the other company']);
});

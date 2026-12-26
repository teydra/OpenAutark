// The accounts of local My ID lines and requests. The clock stands still and all lines stay inside the test.
// Owns: what one address costs the others. Never: opens a network socket.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { connectSecure } from '../../../src/runtime/devices/channel.ts';
import { fromB64url } from '../../../src/runtime/devices/keys.ts';
import { Knocks, type From } from '../../../src/runtime/person/knocks.ts';
import { Links, type LinksDeps } from '../../../src/runtime/person/links.ts';
import { BEGIN, device, fpOf, known, selfOf } from '../../link-vectors/person-line-base.ts';
import { socketPair } from '../devices/socket-pair.ts';
import { said } from './people.ts';
import { fakeTimers } from './timers.ts';

function street() {
  const time = fakeTimers(BEGIN);
  const knocks = new Knocks(time.now);
  const heard = (address: string, count: number, from: From = 'near') => {
    let n = 0;
    for (let i = 0; i < count; i++) if (knocks.take(from, address)) n++;
    return n;
  };
  return { time, knocks, heard };
}

test('one address: twenty now, one after 50 ms, never more than twenty in reserve', () => {
  const { heard, time } = street();
  assert.equal(heard('a', 21), 20);
  for (let i = 1; i < 50; i++) { time.run(1); assert.equal(heard('a', 1), 0); }
  time.run(1);
  assert.equal(heard('a', 2), 1);
  time.run(500);
  assert.equal(heard('a', 12), 10);
  time.run(60_000);
  assert.equal(heard('a', 21), 20);
});

test('a refused knock costs neither the next address nor the account that still has room', () => {
  const { heard, time, knocks } = street();
  assert.equal(heard('a', 101), 20);
  for (const address of ['b', 'c', 'd', 'e']) assert.equal(heard(address, 20), 20);
  assert.equal(heard('f', 21), 0);
  assert.equal(knocks.kept(), 5);
  for (let i = 1; i < 10; i++) { time.run(1); assert.equal(heard('f', 1), 0); }
  time.run(1);
  assert.equal(heard('f', 2), 1);
  time.run(190);
  assert.equal(heard('f', 20), 19);
  time.run(1_000);
  for (const address of ['a', 'b', 'c', 'd', 'e']) assert.equal(heard(address, 20), 20);
  assert.equal(heard('f', 1), 0);
});

test('the meeting server and this network never draw from one another', () => {
  for (const meetingFirst of [true, false]) {
    const { heard, time } = street();
    const meeting = () => assert.equal(heard('a', 21, 'meeting'), 20);
    if (meetingFirst) meeting();
    for (const address of ['a', 'b', 'c', 'd', 'e']) assert.equal(heard(address, 20), 20);
    assert.equal(heard('f', 1), 0);
    if (!meetingFirst) meeting();
    time.run(50);
    assert.equal(heard('b', 2, 'meeting'), 1);
    assert.equal(heard('a', 2), 1);
  }
});

test('all 256 addresses still count: the next draws only from the shared account until there is room', () => {
  const { heard, time, knocks } = street();
  for (let i = 0; i < 256; i++) {
    // When the clock is set back and restored, only the shared account sees both changes.
    if (i === 100 || i === 200) {
      time.at -= 1_000;
      assert.equal(heard('next', 1), 0);
      time.at += 1_000;
    }
    assert.equal(heard(String(i), 1), 1);
  }
  assert.equal(heard('0', 20), 19, 'the first account stayed');
  assert.equal(heard('next', 26), 25, 'the rest of the hundred');
  assert.equal(knocks.kept(), 256);
  time.run(1_000);
  assert.equal(heard('next', 21), 20);
  assert.equal(knocks.kept(), 1);
});

test('only full accounts are forgotten when a new one needs a place', () => {
  const { heard, time, knocks } = street();
  for (let i = 0; i < 257; i++) {
    assert.equal(heard(String(i), 1), 1);
    time.run(10);
  }
  assert.equal(knocks.kept(), 5);
  assert.equal(heard('256', 20), 19);
});

test('local requests and lines spend once each; a device at another address gets its line at once', async (t) => {
  const time = fakeTimers(BEGIN);
  const one = await device(known('A'), said('R:A A+B'), time);
  const peer = known('B');
  const links = new Links({
    store: one.store, speaker: one.speaker, notes: one.notes, clock: time as unknown as LinksDeps['clock'], timers: time.timers,
    card: () => ({ name: 'Office', kind: 'pc' }), ways: [], sign: (data) => fromB64url(one.speaker.sign(data)),
    changed() {}, noted() {}, others() {},
  });
  t.after(() => { links.stop(); one.end(); });
  for (let i = 0; i < 20; i++) assert.ok(links.takeAsk('a'));
  for (let i = 0; i < 19; i++) assert.ok(links.takeAsk('b'));
  const [away, here] = socketPair();
  const refused = links.answer(here, 'near', 'a');
  await assert.rejects(connectSecure(away, selfOf(peer), fpOf(one.me)));
  assert.equal(await refused, false);
  assert.equal(links.takeAsk('a'), false);
  const [remote, local] = socketPair();
  const proved = links.answer(local, 'near', 'b');
  const line = await connectSecure(remote, selfOf(peer), fpOf(one.me));
  assert.equal(await proved, true);
  assert.ok(links.online(peer.pub));
  assert.equal(links.takeAsk('b'), false);
  line.close();
});

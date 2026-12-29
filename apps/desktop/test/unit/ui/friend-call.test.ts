// The steps of a call with a friend (ui/shell/friends/call.ts): several devices on one made-up line, with fake microphones,
// peers and clocks. What is proven: who gets the offer, how each end is said on both sides, and that no microphone stays open.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { FriendCalled } from '../../../src/shared/model/friends.ts';
import { CONNECT_MS, friendCalls, LOST_MS } from '../../../src/ui/shell/friends/call.ts';
import type { CallDeps, CallMic, CallView, PeerState } from '../../../src/ui/shell/friends/call.ts';
import { BLOCKED, BROKE, BUSY, CALL_ENDED, ELSEWHERE, NOT_REACHABLE } from '../../../src/ui/shell/friends/words.ts';

const settle = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };

interface Device {
  person: string; key: string; calls: ReturnType<typeof friendCalls>; view: CallView | null; rings: boolean; talks: boolean;
  open: number; missed: string[]; sent: string[]; heard?: (state: PeerState) => void; muted: boolean; sdps: string[];
  later: (ms: number) => void; micFails?: true; busy: boolean; offline?: true; micWaits?: Promise<void>;
}

/** Persons with their devices; what one tells goes to all devices of the friend or to `to` alone, in order. */
function line(who: Record<string, string[]>) {
  const devices: Device[] = [];
  let ids = 0;
  for (const [person, keys] of Object.entries(who)) for (const key of keys) {
    let clock = 0;
    let timers: { at: number; fn: () => void }[] = [];
    const me: Device = {
      person, key, view: null, rings: false, talks: false, open: 0, missed: [], sent: [], muted: false, sdps: [], busy: false,
      calls: undefined as never,
      later(ms) {
        clock += ms;
        const due = timers.filter((row) => row.at <= clock);
        timers = timers.filter((row) => row.at > clock);
        due.forEach((row) => row.fn());
      },
    };
    const deps: CallDeps = {
      async tell({ id, to, ...step }) {
        if (me.offline) throw new Error('no way');
        me.sent.push(`${step.do}${step.why ? ` ${step.why}` : ''} > ${to ?? 'all'}`);
        for (const other of devices) {
          if (other.person !== id || (to && other.key !== to) || other.offline) continue;
          const said: FriendCalled = { ...step, id: person, name: person, device: key };
          await Promise.resolve();
          other.calls.heard(said);
        }
      },
      async mic(): Promise<CallMic> {
        await me.micWaits;
        if (me.micFails) throw new Error('no');
        me.open++;
        let done = false;
        return { stream: {} as MediaStream, close() { if (!done) me.open--; done = true; } };
      },
      peer(_mic, heard) {
        me.heard = heard;
        return {
          offer: async () => `offer of ${key}`,
          answer: async (sdp) => { me.sdps.push(sdp); return `answer of ${key}`; },
          accept: async (sdp) => { me.sdps.push(sdp); },
          mute: (on) => { me.muted = on; },
          close() {},
        };
      },
      busy: () => me.busy,
      ring: (on) => { me.rings = on; },
      talk: (on) => { me.talks = on; },
      show: (view) => { me.view = view; },
      missed: (_id, name) => { me.missed.push(name); },
      why: () => 'The microphone is off.',
      id: () => `call-${++ids}`,
      now: () => clock,
      after(ms, fn) { const row = { at: clock + ms, fn }; timers.push(row); return () => { timers = timers.filter((one) => one !== row); }; },
    };
    me.calls = friendCalls(deps);
    devices.push(me);
  }
  return devices;
}
const mia = { id: 'mia', name: 'mia' };
const ben = { id: 'ben', name: 'ben' };
const quiet = (devices: Device[]) => { for (const one of devices) { assert.equal(one.open, 0, `${one.key} let the microphone go`); assert.equal(one.talks, false); assert.equal(one.rings, false); } };

test('the first device that picks up gets the call, the others stop ringing, and hanging up frees both', async () => {
  const [a, b1, b2] = line({ mia: ['a'], ben: ['b1', 'b2'] }) as [Device, Device, Device];
  await a.calls.call(ben);
  await settle();
  assert.equal(a.view?.is, 'calls');
  assert.deepEqual([b1.view?.is, b2.view?.is, b1.rings, b2.rings], ['rings', 'rings', true, true]);
  assert.equal(b1.open, 0, 'nobody listens before the call is taken');
  await b1.calls.accept();
  await settle();
  assert.deepEqual(a.sent, ['ring > all', 'offer > b1', 'end taken > all']);
  assert.deepEqual(b1.sdps, ['offer of a']);
  assert.deepEqual(a.sdps, ['answer of b1']);
  assert.equal(b2.view, null);
  assert.deepEqual(b2.missed, []);
  a.heard!('connected');
  b1.heard!('connected');
  assert.deepEqual([a.view?.is, b1.view?.is], ['on', 'on']);
  a.calls.mute();
  assert.deepEqual([a.muted, a.view?.muted], [true, true]);
  b1.calls.hang();
  await settle();
  assert.equal(b1.view, null);
  assert.deepEqual([a.view?.is, a.view?.said], ['over', CALL_ENDED]);
  a.later(10_000);
  assert.equal(a.view, null);
  quiet([a, b1, b2]);
});

test('two devices pick up at once: the second hears that it was answered elsewhere', async () => {
  const [a, b1, b2] = line({ mia: ['a'], ben: ['b1', 'b2'] }) as [Device, Device, Device];
  await a.calls.call(ben);
  await settle();
  await Promise.all([b1.calls.accept(), b2.calls.accept()]);
  await settle();
  const [won, lost] = b1.sdps.length ? [b1, b2] : [b2, b1];
  assert.equal(won.view?.is, 'connects');
  assert.equal(lost.view?.said, ELSEWHERE);
  assert.equal(lost.open, 0);
});

test('nobody picks up: "Not reachable" here, a missed call there', async () => {
  const [a, b] = line({ mia: ['a'], ben: ['b'] }) as [Device, Device];
  await a.calls.call(ben);
  await settle();
  a.later(30_000);
  await settle();
  assert.equal(a.view?.said, NOT_REACHABLE);
  assert.equal(b.view, null);
  assert.deepEqual(b.missed, ['mia']);
  quiet([a, b]);
});

test('a ring that cannot go out is not reachable at once', async () => {
  const [a] = line({ mia: ['a'], ben: ['b'] }) as [Device];
  a.offline = true;
  await a.calls.call(ben);
  await settle();
  assert.equal(a.view?.said, NOT_REACHABLE);
  quiet([a]);
});

test('declined on one device stops the other one, and the caller reads it', async () => {
  const [a, b1, b2] = line({ mia: ['a'], ben: ['b1', 'b2'] }) as [Device, Device, Device];
  await a.calls.call(ben);
  await settle();
  b1.calls.hang();
  await settle();
  assert.equal(a.view?.said, 'ben declined.');
  assert.equal(b2.view, null);
  assert.deepEqual(b2.missed, []);
  quiet([a, b1, b2]);
});

test('during a company call it answers busy and leaves a missed call', async () => {
  const [a, b] = line({ mia: ['a'], ben: ['b'] }) as [Device, Device];
  b.busy = true;
  await a.calls.call(ben);
  await settle();
  assert.equal(a.view?.said, BUSY);
  assert.deepEqual([b.view, b.missed], [null, ['mia']]);
  quiet([a, b]);
});

test('a third person hears busy, and the running call goes on', async () => {
  const [a, b, c] = line({ mia: ['a'], ben: ['b'], cleo: ['c'] }) as [Device, Device, Device];
  await a.calls.call(ben);
  await settle();
  await b.calls.accept();
  await settle();
  b.heard!('connected');
  await c.calls.call(ben);
  await settle();
  assert.equal(c.view?.said, BUSY);
  assert.equal(b.view?.is, 'on');
  assert.equal(b.view?.name, 'mia');
});

test('no way between the two networks: both read the same sentence', async () => {
  for (const how of ['failed', 'late'] as const) {
    const [a, b] = line({ mia: ['a'], ben: ['b'] }) as [Device, Device];
    await a.calls.call(ben);
    await settle();
    await b.calls.accept();
    await settle();
    if (how === 'failed') a.heard!('failed'); else a.later(CONNECT_MS);
    await settle();
    assert.deepEqual([a.view?.said, b.view?.said], [BLOCKED, BLOCKED], how);
    quiet([a, b]);
  }
});

test('the other device goes away after picking up: that is not said of the networks', async () => {
  const [a, b] = line({ mia: ['a'], ben: ['b'] }) as [Device, Device];
  await a.calls.call(ben);
  await settle();
  a.offline = undefined;
  b.sent.length = 0;
  const heard = b.calls.heard;
  b.calls.heard = () => {}; // it hears no offer
  await b.calls.accept();
  await settle();
  a.later(CONNECT_MS);
  assert.equal(a.view?.said, BROKE);
  b.calls.heard = heard;
  b.later(CONNECT_MS);
  assert.equal(b.view?.said, BROKE);
  await settle();
  quiet([a, b]);
});

test('a short gap comes back, a long one ends the call', async () => {
  const [a, b] = line({ mia: ['a'], ben: ['b'] }) as [Device, Device];
  await a.calls.call(ben);
  await settle();
  await b.calls.accept();
  await settle();
  a.heard!('connected');
  const since = a.view?.since;
  a.heard!('disconnected');
  assert.equal(a.view?.weak, true);
  a.later(LOST_MS - 1);
  a.heard!('connected');
  assert.deepEqual([a.view?.weak, a.view?.since], [undefined, since]);
  a.later(LOST_MS);
  assert.equal(a.view?.is, 'on');
  a.heard!('disconnected');
  a.later(LOST_MS);
  assert.equal(a.view?.said, BROKE);
  await settle();
  quiet([a]);
});

test('without a microphone nothing rings, and a call taken without one is declined', async () => {
  const [a, b] = line({ mia: ['a'], ben: ['b'] }) as [Device, Device];
  a.micFails = true;
  await a.calls.call(ben);
  await settle();
  assert.deepEqual([a.view?.said, a.sent, b.view], ['The microphone is off.', [], null]);
  a.micFails = undefined;
  b.micFails = true;
  await a.calls.call(ben);
  await settle();
  await b.calls.accept();
  await settle();
  assert.deepEqual([b.view?.said, a.view?.said], ['The microphone is off.', 'ben declined.']);
  quiet([a, b]);
});

test('hung up while the microphone is still asked for: it is let go as soon as it opens', async () => {
  const [a, b] = line({ mia: ['a'], ben: ['b'] }) as [Device, Device];
  let allow = () => {};
  a.micWaits = new Promise((done) => { allow = done; });
  void a.calls.call(ben);
  await settle();
  a.calls.hang();
  allow();
  await settle();
  assert.deepEqual([a.view, a.sent, b.view], [null, [], null]);
  quiet([a, b]);
});

test('both call each other at once: one call, the one with the lower id, without a tap', async () => {
  const [a, b] = line({ mia: ['a'], ben: ['b'] }) as [Device, Device];
  await Promise.all([a.calls.call(ben), b.calls.call(mia)]);
  await settle();
  assert.deepEqual([a.view?.is, b.view?.is], ['connects', 'connects']);
  assert.equal(a.view?.call, b.view?.call);
  assert.deepEqual([a.open, b.open], [1, 1]);
  a.heard!('connected');
  b.heard!('connected');
  a.calls.hang();
  await settle();
  assert.deepEqual([a.missed, b.missed], [[], []]);
  quiet([a, b]);
});

test('a ring that comes again rings once, and steps of others change nothing', async () => {
  const [a, b] = line({ mia: ['a'], ben: ['b'] }) as [Device, Device];
  const ring: FriendCalled = { id: 'mia', name: 'mia', device: 'a', call: 'x', do: 'ring' };
  b.calls.heard(ring);
  b.calls.heard(ring);
  b.calls.heard({ ...ring, device: 'z', do: 'end', why: 'hung' });
  b.calls.heard({ ...ring, id: 'cleo', do: 'end', why: 'hung' });
  assert.equal(b.view?.is, 'rings');
  b.calls.heard({ ...ring, do: 'end', why: 'hung' });
  assert.equal(b.view, null);
  b.calls.heard(ring);
  assert.equal(b.view, null, 'an ended call does not ring again');
  assert.deepEqual(b.missed, ['mia']);
  b.calls.heard({ ...ring, call: 'y', do: 'take' });
  await settle();
  assert.deepEqual(b.sent, ['end hung > a']);
  quiet([a, b]);
});

test('a page that goes ends its call, but leaves one that only rings to the other devices', async () => {
  const [a, b] = line({ mia: ['a'], ben: ['b'] }) as [Device, Device];
  await a.calls.call(ben);
  await settle();
  b.calls.leave();
  await settle();
  assert.equal(a.view?.is, 'calls');
  a.calls.leave();
  await settle();
  assert.equal(a.view, null);
  quiet([a, b]);
});

test('somebody removed in a call: the other side hears the plain end, and only then is hanging up done', async () => {
  const [a, b] = line({ mia: ['a'], ben: ['b'] }) as [Device, Device];
  await a.calls.call(ben);
  await settle();
  await b.calls.accept();
  await settle();
  await a.calls.hang(); // what the screen waits for before it removes the friend
  assert.equal(a.sent.at(-1), 'end hung > b');
  assert.equal(a.view, null);
  assert.equal(b.view?.said, CALL_ENDED);
  quiet([a, b]);
});

test('a friend gone from the list, removed on another device: the call with them ends here, one with somebody else goes on', async () => {
  const [a, b] = line({ mia: ['a'], ben: ['b'] }) as [Device, Device];
  await a.calls.call(ben);
  await settle();
  await b.calls.accept();
  await settle();
  a.calls.still((id) => id === 'ben');
  assert.equal(a.view?.is, 'connects');
  a.calls.still(() => false);
  await settle();
  assert.equal(a.view?.said, CALL_ENDED);
  assert.equal(b.view?.said, CALL_ENDED);
  quiet([a, b]);
});

test('a ring from somebody who is no friend any more stops without a word, and is no missed call', async () => {
  const [a, b] = line({ mia: ['a'], ben: ['b'] }) as [Device, Device];
  await a.calls.call(ben);
  await settle();
  assert.equal(b.rings, true);
  b.calls.still(() => false);
  await settle();
  assert.equal(b.view, null);
  assert.deepEqual(b.missed, []);
  assert.equal(a.view?.is, 'over');
  quiet([a, b]);
});

test('two windows of one PC ring: the one that picks up keeps the call, the other goes quiet without a word', async () => {
  const [a, one, two] = line({ mia: ['a'], ben: ['one', 'two'] }) as [Device, Device, Device];
  await a.calls.call(ben);
  await settle();
  const { call } = one.view!;
  // Their engine tells every window of the PC, under the PC's own key and not the caller's.
  const elsewhere: FriendCalled = { id: 'mia', name: 'mia', call, do: 'end', why: 'taken', device: 'this pc' };
  const picked = one.calls.accept();
  assert.equal(one.view?.is, 'connects', 'no longer rings before anybody is told');
  for (const window of [one, two]) window.calls.heard(elsewhere);
  assert.equal(two.view, null);
  assert.deepEqual([two.rings, two.missed], [false, []]);
  await picked;
  await settle();
  one.calls.heard(elsewhere);
  one.heard?.('connected');
  assert.equal(one.view?.is, 'on');
});

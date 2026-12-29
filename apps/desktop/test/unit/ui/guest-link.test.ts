// The encrypted line between a meeting's host and its guests (ui/meeting/guest-link.ts) over a local relay: who is let in
// and what they get before that, who is put out and stays out, what crosses between guests, who gets the media relay's
// login, and the pins of a long link from an older app.
// Owns: these assertions. Never: sound or pictures (people-audio.test.ts), the host's screen.

import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { GuestWire } from '../../../src/ui/meeting/guest-direct.ts';
import type { CallSignal } from '../../../src/shared/model/call.ts';
import type { MediaRelay } from '../../../src/shared/model/media-relay.ts';
import { GUEST_PROTOCOL, hostGuests, joinAsGuest, MAX_GUESTS, type GuestGone, type GuestLine, type GuestPerson, type HostedGuest, type HostEvents } from '../../../src/ui/meeting/guest-link.ts';
import { directPeers } from '../../helpers/guest-direct.ts';
import { startRelay } from '../rendezvous/rig.ts';

const OFFER: CallSignal = { op: 'offer', sdp: 'v=0' };

/** Waits for the state itself, not for a time. */
async function until(what: string, holds: () => boolean): Promise<void> {
  const end = Date.now() + 10_000; // a link nobody answers is tried for some seconds
  while (!holds()) {
    if (Date.now() > end) assert.fail(`never: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

async function rig(t: TestContext, options: object = {}) {
  const traffic = directPeers(t);
  const relay = await startRelay(0, options);
  const closers: Array<() => void> = [];
  t.after(async () => { for (const close of closers) close(); await relay.close(); });
  return {
    traffic,
    closers,
    async host(relays?: HostEvents['relays']) {
      const link = Promise.withResolvers<string>();
      const seen = { guests: [] as readonly HostedGuest[], lines: [] as GuestLine[], signals: [] as Array<{ from: string; to: string; signal: CallSignal }>, relays: [] as MediaRelay[][], ended: 0 };
      const host = await hostGuests({
        ready: link.resolve, guests: (guests) => { seen.guests = guests; }, line: (line) => { seen.lines.push(line); },
        signal: (from, to, signal) => { seen.signals.push({ from, to, signal }); }, ended: () => { seen.ended++; }, relay: ({ servers }) => { seen.relays.push(servers); }, ...(relays ? { relays } : {}),
      }, relay.url);
      closers.push(() => host.close());
      const url = new URL(await link.promise);
      const named = (name: string) => seen.guests.find((guest) => guest.name === name);
      return { host, seen, url, fragment: url.hash.slice(1), named };
    },
    async guest(fragment: string, name: string) {
      const seen = { waiting: 0, inside: undefined as { you: string; legacy: boolean } | undefined, recording: [] as string[], people: [] as GuestPerson[], lines: [] as GuestLine[], signals: [] as Array<{ from: string; signal: CallSignal }>, relays: [] as MediaRelay[][], gone: undefined as GuestGone | undefined };
      const session = await joinAsGuest({
        waiting: () => { seen.waiting++; }, inside: (inside) => { seen.inside = inside; }, people: (people) => { seen.people = people; }, recording: (name) => { seen.recording.push(name); },
        signal: (from, signal) => { seen.signals.push({ from, signal }); }, line: (line) => { seen.lines.push(line); }, ended: (why) => { seen.gone = why; }, relay: (servers) => { seen.relays.push(servers); },
      }, { fragment, name }, relay.url);
      closers.push(() => session.close());
      return { session, seen };
    },
  };
}

/** Every frame sealed by anyone in this process from now on. */
function tapFrames(t: TestContext): Array<{ wire: GuestWire; data: string }> {
  const sent: Array<{ wire: GuestWire; data: string }> = [];
  const send = GuestWire.prototype.send;
  GuestWire.prototype.send = function (this: GuestWire, data: string) { sent.push({ wire: this, data: String(data) }); return send.call(this, data); };
  t.after(() => { GuestWire.prototype.send = send; });
  return sent;
}

test('a guest link reaches just its meeting, never another one, and dies with the host', { timeout: 20_000 }, async (t) => {
  const net = await rig(t);
  const a = await net.host();
  const b = await net.host();
  assert.match(a.url.href, /^https:\/\/openautark\.com\/meet\/#2-[1-9A-HJ-NP-Za-km-z]{23}$/);
  const refused = async (fragment: string) => {
    const bad = await net.guest(fragment, 'Jo');
    await until('refused', () => bad.seen.gone !== undefined);
    assert.equal(bad.seen.gone, 'refused');
    assert.equal(bad.session.say('not allowed'), false);
    assert.deepEqual([bad.seen.waiting, bad.seen.inside, bad.seen.people, bad.seen.lines], [0, undefined, [], []]);
  };
  await refused(a.fragment.slice(0, -1) + (a.fragment.endsWith('2') ? '3' : '2')); // this host, another word
  assert.deepEqual(a.seen.guests, [], 'a wrong link does not even show up at the host');
  a.host.direct(true);
  const guest = await net.guest(a.fragment, 'Jo');
  await until('in', () => !!guest.seen.inside);
  assert.ok(guest.session.say('Hello'));
  await until('heard', () => a.seen.lines.length === 1);
  assert.deepEqual(b.seen.lines, []);
  a.host.close();
  await until('told', () => guest.seen.gone !== undefined);
  assert.equal(guest.seen.gone, 'ended');
  assert.equal(a.seen.ended, 1);
  await refused(a.fragment);
});

test('the link stays the same when the host loses the connection: the guest joins again with it', { timeout: 20_000 }, async (t) => {
  const sockets: WebSocket[] = [];
  const Real = globalThis.WebSocket;
  globalThis.WebSocket = class extends Real { constructor(url: string | URL) { super(url); sockets.push(this); } };
  t.after(() => { globalThis.WebSocket = Real; });
  const net = await rig(t);
  const { host, seen, fragment, named } = await net.host();
  host.direct(true);
  const guest = await net.guest(fragment, 'Jo');
  await until('in', () => !!guest.seen.inside);
  sockets[0]!.close();
  await until('lost', () => guest.seen.gone !== undefined && !named('Jo'));
  await until('back', () => sockets.length === 3 && sockets[2]!.readyState === 1);
  await new Promise((resolve) => setTimeout(resolve, 300));
  const again = await net.guest(fragment, 'Jo');
  await until('in again', () => !!again.seen.inside);
  assert.ok(again.session.say('Hello'));
  await until('heard', () => seen.lines.length === 1);
  assert.equal(seen.ended, 0);
  host.close();
  await until('ended', () => again.seen.gone === 'ended');
});

test('before Let in a guest gets "wait" and nothing else, and nothing of theirs gets through', { timeout: 20_000 }, async (t) => {
  const net = await rig(t);
  const { host, seen, fragment, named } = await net.host();
  const sent = tapFrames(t);
  host.people([{ id: 'host-person', name: 'Ada', media: true }]);
  const guest = await net.guest(fragment, 'Jo');
  await until('asks', () => guest.seen.waiting === 1 && !!named('Jo'));
  assert.equal(named('Jo')!.state, 'asking');
  const id = named('Jo')!.id;

  // what the meeting does meanwhile
  host.say('host-person', 'Ada', 'a word among us');
  host.people([{ id: 'host-person', name: 'Ada', media: true }, { id: 'member-two', name: 'Ben', media: true }]);
  assert.equal(host.signal('host-person', id, OFFER), false);
  // what the guest tries, through its page and past it
  assert.equal(guest.session.say('let me in'), false);
  assert.equal(guest.session.signal('host-person', OFFER), false);
  const direct = await net.guest(fragment, 'Kim');
  await until('the second asks', () => direct.seen.waiting === 1 && seen.guests.length === 2);
  const frames = sent.map((frame) => JSON.parse(frame.data) as unknown);
  assert.deepEqual(frames, [{ wait: true, v: GUEST_PROTOCOL }, { wait: true, v: GUEST_PROTOCOL }], 'the only frames that left the host');
  assert.deepEqual(seen.lines.filter((line) => line.guest), []);
  assert.deepEqual(seen.signals, []);

  host.admit(id);
  await until('in with the others', () => guest.seen.people.length === 2);
  assert.deepEqual(guest.seen.inside, { you: id, legacy: false });
  assert.deepEqual(guest.seen.people.map((one) => one.name), ['Ada', 'Ben'], 'Kim, who still asks, is not named');
  assert.deepEqual(guest.seen.lines, [], 'nothing said before is handed over later');
  assert.deepEqual([direct.seen.inside, direct.seen.people], [undefined, []]);
});

test('words and signals a guest forces onto the line while it asks are dropped', { timeout: 20_000 }, async (t) => {
  const net = await rig(t);
  const { host, seen, fragment, named } = await net.host();
  const wires = new Set<GuestWire>();
  const receive = GuestWire.prototype.onMessage;
  GuestWire.prototype.onMessage = function (this: GuestWire, ...args: Parameters<typeof receive>) { wires.add(this); return receive.apply(this, args); };
  t.after(() => { GuestWire.prototype.onMessage = receive; });
  const guest = await net.guest(fragment, 'Jo');
  await until('asks', () => !!named('Jo') && guest.seen.waiting === 1);
  assert.equal(wires.size, 2, 'both ends of the one channel');
  for (const wire of wires) { wire.send(JSON.stringify({ text: 'forced' })); wire.send(JSON.stringify({ signal: OFFER, to: 'host-person' })); }
  const kim = await net.guest(fragment, 'Kim'); // a later round trip on the same host: what was forced has arrived by now
  await until('Kim asks', () => kim.seen.waiting === 1);
  assert.deepEqual([seen.lines, seen.signals], [[], []]);
  assert.equal(named('Jo')?.state ?? 'gone', guest.seen.gone ? 'gone' : 'asking');
  host.close();
});

test('Decline and Remove put a guest out; the same session cannot come back', { timeout: 20_000 }, async (t) => {
  const net = await rig(t);
  const { host, seen, fragment, named } = await net.host();
  const declined = await net.guest(fragment, 'Jo');
  await until('asks', () => !!named('Jo') && declined.seen.waiting === 1);
  const id = named('Jo')!.id;
  host.decline(id);
  host.admit(id);
  await until('told', () => declined.seen.gone !== undefined);
  assert.equal(declined.seen.gone, 'declined');
  assert.deepEqual([declined.seen.inside, declined.seen.people, declined.seen.lines, seen.guests], [undefined, [], [], []]);

  host.direct(true);
  const removed = await net.guest(fragment, 'Max');
  await until('in', () => !!removed.seen.inside);
  host.remove(named('Max')!.id);
  await until('told', () => removed.seen.gone !== undefined);
  assert.equal(removed.seen.gone, 'removed');
  assert.equal(removed.session.say('still here'), false);
  net.traffic.replay = true;
  const replay = await net.guest(fragment, 'Max');
  await until('replay refused', () => replay.seen.gone === 'refused');
  net.traffic.replay = false;
  assert.deepEqual(seen.guests, []);

  const again = await net.guest(fragment, 'Max');
  await until('asks', () => again.seen.waiting === 1);
  assert.equal(again.seen.inside, undefined, 'after a removal the link asks again, also where it let everybody in');
});

test('Join directly lets in who comes and who waits; Off ends the link', { timeout: 20_000 }, async (t) => {
  const net = await rig(t);
  const { host, seen, fragment } = await net.host();
  const early = await net.guest(fragment, 'Jo');
  await until('asks', () => early.seen.waiting === 1 && seen.guests.length === 1);
  host.direct(true);
  const late = await net.guest(fragment, 'Kim');
  await until('both in', () => !!early.seen.inside && !!late.seen.inside);
  assert.equal(late.seen.waiting, 0);
  host.close('off');
  await until('both told', () => !!early.seen.gone && !!late.seen.gone);
  assert.deepEqual([early.seen.gone, late.seen.gone], ['off', 'off']);
  const after = await net.guest(fragment, 'Lea');
  await until('refused', () => !!after.seen.gone);
  assert.equal(after.seen.gone, 'refused');
});

test('guests who are in see, signal and read each other; the rest goes to the host with its sender', { timeout: 20_000 }, async (t) => {
  const net = await rig(t);
  const { host, seen, fragment, named } = await net.host();
  host.people([{ id: 'host-person', name: 'Ada', media: true }, { id: 'agent-one', name: 'Cleo', agent: true }]);
  host.direct(true);
  const jo = await net.guest(fragment, 'Jo');
  const kim = await net.guest(fragment, 'Kim');
  await until('everybody', () => jo.seen.people.length === 3 && kim.seen.people.length === 3);
  const [joId, kimId] = [named('Jo')!.id, named('Kim')!.id];
  assert.deepEqual(jo.seen.people.at(-1), { id: kimId, name: 'Kim', guest: true, media: true });
  assert.ok(jo.session.signal(kimId, OFFER));
  assert.ok(jo.session.signal('host-person', { op: 'hello' }));
  await until('both signals', () => kim.seen.signals.length === 1 && seen.signals.length === 1);
  assert.deepEqual(kim.seen.signals, [{ from: joId, signal: OFFER }]);
  assert.deepEqual(seen.signals, [{ from: joId, to: 'host-person', signal: { op: 'hello' } }]);
  assert.ok(host.signal('host-person', joId, OFFER));
  await until('the host\'s signal', () => jo.seen.signals.length === 1);
  assert.equal(jo.seen.signals[0].from, 'host-person');
  jo.session.say('<b>Hi</b>');
  host.say('host-person', 'Ada', 'Welcome');
  await until('the chat', () => kim.seen.lines.length === 2 && jo.seen.lines.length === 2);
  const byText = (text: string) => kim.seen.lines.find((line) => line.text === text);
  assert.deepEqual(byText('<b>Hi</b>'), { from: joId, name: 'Jo', text: '<b>Hi</b>', guest: true });
  assert.deepEqual(byText('Welcome'), { from: 'host-person', name: 'Ada', text: 'Welcome' });
  jo.session.close();
  await until('Jo left', () => kim.seen.people.length === 2 && seen.guests.length === 1);
});

test('one guest cannot flood the chat, and a full meeting refuses the next', { timeout: 30_000 }, async (t) => {
  const net = await rig(t);
  const { host, seen, fragment } = await net.host();
  host.direct(true);
  const jo = await net.guest(fragment, 'Jo');
  await until('in', () => !!jo.seen.inside);
  for (let n = 0; n < 30; n++) jo.session.say(`line ${n}`);
  jo.session.signal('host-person', { op: 'hello' }); // sent last on the same ordered line
  await until('the last frame', () => seen.signals.length === 1);
  assert.equal(seen.lines.length, 20);
  for (let n = 1; n < MAX_GUESTS; n++) await net.guest(fragment, `Guest ${n}`);
  await until('full', () => seen.guests.length === MAX_GUESTS);
  const extra = await net.guest(fragment, 'One more');
  await until('refused', () => !!extra.seen.gone);
  assert.equal(extra.seen.gone, 'refused');
  assert.equal(seen.guests.length, MAX_GUESTS);
});

test('an invitation proof only opens on the same pair of DTLS endpoints', async (t) => {
  const net = await rig(t);
  const { host, fragment, seen } = await net.host();
  host.direct(true);
  net.traffic.mismatch = true;
  const guest = await net.guest(fragment, 'Jo');
  await until('refused', () => guest.seen.gone === 'refused');
  assert.equal(net.traffic.proofs.length, 1);
  assert.deepEqual(seen.guests, []);
  assert.equal(guest.seen.inside, undefined);
});

test('no malformed lookup, no tunnel on failure, and only typed introductions reach the service', async (t) => {
  const frames: string[] = [];
  const send = WebSocket.prototype.send;
  WebSocket.prototype.send = function (data) {
    frames.push(typeof data === 'string' ? data : 'binary');
    send.call(this, data);
  };
  t.after(() => { WebSocket.prototype.send = send; });
  const net = await rig(t);
  const { host, fragment, seen } = await net.host();
  host.direct(true);
  await assert.rejects(net.guest(['a'.repeat(64), 'b'.repeat(43), 'c'.repeat(43)].join('.'), 'Jo'), /Invalid invitation/);
  net.traffic.blocked = true;
  const blocked = await net.guest(fragment, 'No route');
  await until('no route', () => !!blocked.seen.gone);
  assert.equal(net.traffic.proofs.length, 0);
  assert.deepEqual(seen.guests, []);
  net.traffic.blocked = false;
  const guest = await net.guest(fragment, 'GuestPrivateName');
  await until('in', () => !!guest.seen.inside);
  guest.session.say('PrivateWords');
  guest.session.signal('host-person', { op: 'offer', sdp: 'v=0PrivateCall' });
  await until('chat and signal', () => seen.lines.length === 1 && seen.signals.length === 1);
  assert.ok(net.traffic.sealed.length >= 3);
  assert.deepEqual(frames.map((frame) => JSON.parse(frame).t), ['hello', 'hello', 'find', 'hello', 'find', 'intro', 'intro']);
  for (const frame of frames.map((raw) => JSON.parse(raw))) if (frame.t === 'hello') assert.equal(frame.directOnly, true);
  for (const frame of [...frames, ...net.traffic.proofs, ...net.traffic.sealed.map((bytes) => new TextDecoder().decode(bytes))]) {
    assert.doesNotMatch(frame, /GuestPrivateName|PrivateWords|PrivateCall|hidden.local/);
    assert.ok(!frame.includes(fragment));
  }
});

test('no guest is recorded unseen: everybody is told, a late one too', { timeout: 20_000 }, async (t) => {
  const net = await rig(t);
  const { host, fragment } = await net.host();
  host.direct(true);
  const jo = await net.guest(fragment, 'Jo');
  await until('Jo is in', () => !!jo.seen.inside);
  host.recording('Ada');
  host.recording('Ada'); // the call's row is written again: no second word
  await until('Jo knows', () => jo.seen.recording.length > 0);
  const late = await net.guest(fragment, 'Late');
  await until('the late one knows', () => late.seen.recording.length > 0);
  host.recording('');
  await until('both know that it ended', () => jo.seen.recording.length === 2 && late.seen.recording.length === 2);
  assert.deepEqual([jo.seen.recording, late.seen.recording], [['Ada', ''], ['Ada', '']]);

  const after = await net.guest(fragment, 'After');
  await until('After is in', () => !!after.seen.inside && after.seen.people.length > 0);
  assert.deepEqual(after.seen.recording, [], 'nothing is recorded any more');
});

test('without a PC login, even an older server offering TURN is never asked; unmarked guest logins are ignored', { timeout: 20_000 }, async (t) => {
  let made = 0;
  const ice = [{ urls: ['turn:turn.cloudflare.com:3478?transport=udp'], username: 'old', credential: 'word' }];
  const net = await rig(t, { turn: async () => { made++; return ice; } });
  const { host, seen, fragment, named } = await net.host();
  const sent = tapFrames(t);
  const jo = await net.guest(fragment, 'Jo');
  await until('Jo asks', () => jo.seen.waiting === 1);
  host.admit(named('Jo')!.id);
  await until('Jo in', () => !!jo.seen.inside);
  const wire = sent.find(({ data }) => data.includes('"welcome"'))!.wire;
  wire.send(JSON.stringify({ ice }));
  host.recording('test');
  await until('the next frame arrived', () => jo.seen.recording.includes('test'));
  assert.deepEqual([made, seen.relays, jo.seen.relays], [0, [], []]);
});

test('a PC of the company relays: every guest let in has a login of their own, and it ends with them', { timeout: 20_000 }, async (t) => {
  const asked: Array<readonly string[]> = [];
  let port = 1;
  const at = (user: string): MediaRelay[] => [{ urls: [`turn:203.0.113.7:${port}?transport=udp`], username: user, credential: 'word' }];
  const net = await rig(t);
  const { host, seen, fragment, named } = await net.host(async (guests) => {
    asked.push(guests);
    return { own: { servers: at('host'), ttl: 3600 }, guests: new Map(guests.map((id) => [id, at(id)])) };
  });
  const ada = await net.guest(fragment, 'Ada');
  await until('at the door', () => named('Ada') !== undefined && asked.length > 0);
  assert.deepEqual(asked, [[]], 'who only waits gets no login');
  assert.deepEqual(ada.seen.relays, []);
  assert.deepEqual(seen.relays, [at('host')]);
  host.admit(named('Ada')!.id);
  await until('Ada in', () => ada.seen.relays.length === 1 && !!ada.seen.inside);
  assert.deepEqual(ada.seen.relays, [at(named('Ada')!.id)]);
  host.direct(true);
  const ben = await net.guest(fragment, 'Ben');
  await until('Ben in', () => ben.seen.relays.length === 1);
  assert.deepEqual(ben.seen.relays, [at(named('Ben')!.id)], 'Ben knows his own only');
  assert.equal(ada.seen.relays.length, 1, 'and Ada is not told again');

  port = 2; // another PC took over
  host.remove(named('Ada')!.id);
  const id = named('Ben')!.id;
  await until('Ben told', () => ben.seen.relays.length === 2);
  assert.deepEqual(asked.at(-1), [id], 'Ada is named no more, so her login ends');
  assert.deepEqual([ben.seen.relays.at(-1), seen.relays.at(-1)], [at(id), at('host')]);
  assert.equal(ada.seen.relays.length, 1);
  host.close();
  await until('all out', () => asked.at(-1)?.length === 0);
});

test('no PC of the company relays: direct admission proceeds without any fallback', { timeout: 20_000 }, async (t) => {
  let made = 0;
  const net = await rig(t, { turn: async () => { made++; return []; } });
  const { host, seen, fragment } = await net.host(async () => undefined);
  host.direct(true);
  const ada = await net.guest(fragment, 'Ada');
  await until('Ada in', () => !!ada.seen.inside);
  assert.deepEqual([made, seen.relays, ada.seen.relays], [0, [], []]);
});

test('a guest looks again when the host is not back yet', { timeout: 20_000 }, async (t) => {
  const sockets: WebSocket[] = [];
  const Real = globalThis.WebSocket;
  globalThis.WebSocket = class extends Real { constructor(url: string | URL) { super(url); sockets.push(this); } };
  t.after(() => { globalThis.WebSocket = Real; });
  const net = await rig(t);
  const { host, fragment } = await net.host();
  host.direct(true);
  sockets[0]!.close(); // the host's own connection drops; it comes back after half a second
  await until('away', () => sockets[0]!.readyState === 3);
  const jo = await net.guest(fragment, 'Jo');
  await until('in', () => !!jo.seen.inside);
  assert.equal(jo.seen.gone, undefined);
});

test('an older server stops lookup; an older host stops the introduction with different advice', { timeout: 10_000 }, async (t) => {
  const net = await rig(t);
  const { fragment, seen } = await net.host();
  const Real = globalThis.WebSocket;
  const frames: string[] = [];
  let oldServer = true;
  globalThis.WebSocket = class extends Real {
    constructor(url: string | URL) {
      super(url);
      this.addEventListener('message', (event) => {
        const frame = JSON.parse(event.data);
        if (!oldServer || frame.t !== 'ready' || !frame.directOnly) return;
        event.stopImmediatePropagation();
        delete frame.directOnly;
        this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(frame) }));
      });
    }
    override send(data: Parameters<WebSocket['send']>[0]) {
      const frame = JSON.parse(String(data));
      frames.push(frame.t);
      if (frame.t !== 'intro') return super.send(data);
      this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ t: 'error', ref: frame.ref, code: 'update_required' }) }));
    }
  };
  t.after(() => { globalThis.WebSocket = Real; });
  const first = await net.guest(fragment, 'Jo');
  await until('server update', () => !!first.seen.gone);
  assert.equal(first.seen.gone, 'oldServer');
  assert.deepEqual(frames, ['hello']);
  oldServer = false;
  const second = await net.guest(fragment, 'Jo');
  await until('host update', () => !!second.seen.gone);
  assert.equal(second.seen.gone, 'oldHost');
  assert.deepEqual(frames, ['hello', 'hello', 'find', 'intro']);
  assert.deepEqual(seen.guests, []);
  assert.equal(net.traffic.proofs.length, 0);
});

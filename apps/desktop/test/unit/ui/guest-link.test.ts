// The encrypted line between a meeting's host and its guests (ui/meeting/guest-link.ts), who find each other over public relays
// only (helpers/guest-net.ts): who is let in and what they get before that, who is put out and stays out, what crosses between
// guests, who gets the media relay's login, and what a page says while nobody answers or the network blocks.
// Owns: these assertions. Never: sound or pictures (people-audio.test.ts), the host's screen.

import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { GuestWire, localSdp } from '../../../src/ui/meeting/guest-direct.ts';
import { fitSdp } from '../../../src/shared/link/sdp-check.ts';
import type { CallSignal } from '../../../src/shared/model/call.ts';
import type { MediaRelay } from '../../../src/shared/model/media-relay.ts';
import { GUEST_PROTOCOL, hostGuests, joinAsGuest, MAX_GUESTS, type GuestGone, type GuestLine, type GuestPerson, type HostedGuest, type HostEvents } from '../../../src/ui/meeting/guest-link.ts';
import type { GuestTrouble } from '../../../src/ui/meeting/guest-endpoint.ts';
import { guestNet } from '../../helpers/guest-net.ts';
import type { Spec } from '../link/find-net.ts';

const OFFER: CallSignal = { op: 'offer', sdp: 'v=0' };

/** Waits for the state itself, not for a time. */
async function until(what: string, holds: () => boolean): Promise<void> {
  const end = Date.now() + 10_000; // a link nobody answers is tried for some seconds
  while (!holds()) {
    if (Date.now() > end) assert.fail(`never: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

async function rig(t: TestContext) {
  const all = guestNet(t);
  const { net, closers } = all;
  return {
    ...all,
    async host(relays?: HostEvents['relays'], pc = all.pc()) {
      const link = Promise.withResolvers<string>();
      const seen = { guests: [] as readonly HostedGuest[], lines: [] as GuestLine[], signals: [] as Array<{ from: string; to: string; signal: CallSignal }>, relays: [] as MediaRelay[][], ended: 0 };
      const host = await hostGuests({
        ready: link.resolve, guests: (guests) => { seen.guests = guests; }, line: (line) => { seen.lines.push(line); },
        signal: (from, to, signal) => { seen.signals.push({ from, to, signal }); }, ended: () => { seen.ended++; }, relay: ({ servers }) => { seen.relays.push(servers); }, ...(relays ? { relays } : {}),
      }, pc.rpc, { door: 'meeting', make: true });
      closers.push(() => void host.close());
      const url = new URL(await link.promise);
      const named = (name: string) => seen.guests.find((guest) => guest.name === name);
      return { host, seen, url, fragment: url.hash.slice(1), named, pc };
    },
    async guest(fragment: string, name: string, spec?: Spec) {
      const from = net.time.at;
      const seen = { waiting: 0, inside: undefined as { you: string; legacy: boolean } | undefined, recording: [] as string[], people: [] as GuestPerson[], lines: [] as GuestLine[], signals: [] as Array<{ from: string; signal: CallSignal }>, relays: [] as MediaRelay[][], gone: undefined as GuestGone | undefined, trouble: [] as Array<{ what: GuestTrouble; after: number }> };
      const session = await joinAsGuest({
        waiting: () => { seen.waiting++; }, inside: (inside) => { seen.inside = inside; }, people: (people) => { seen.people = people; }, recording: (name) => { seen.recording.push(name); },
        signal: (from, signal) => { seen.signals.push({ from, signal }); }, line: (line) => { seen.lines.push(line); }, ended: (why) => { seen.gone = why; }, relay: (servers) => { seen.relays.push(servers); },
        trouble: (what) => { seen.trouble.push({ what, after: net.time.at - from }); },
      }, { fragment, name }, all.page(spec));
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

test('a guest link reaches just its meeting, never another one, and nobody is there once the host is gone', { timeout: 20_000 }, async (t) => {
  const net = await rig(t);
  const a = await net.host();
  const b = await net.host();
  assert.match(a.url.href, /^https:\/\/openautark\.com\/meet\/#3-[1-9A-HJ-NP-Za-km-z]{33}$/);
  const unheard = async (fragment: string) => {
    const bad = await net.guest(fragment, 'Jo');
    await until('says that nobody is there', () => bad.seen.trouble.length > 0);
    assert.equal(bad.seen.trouble[0]!.what, 'nobody');
    assert.equal(bad.session.say('not allowed'), false);
    assert.deepEqual([bad.seen.waiting, bad.seen.inside, bad.seen.people, bad.seen.lines, bad.seen.gone], [0, undefined, [], [], undefined]);
    bad.session.close();
  };
  await unheard(a.fragment.slice(0, -1) + (a.fragment.endsWith('2') ? '3' : '2')); // this host, another word
  assert.deepEqual(a.seen.guests, [], 'a wrong link does not even show up at the host');
  a.host.direct(true);
  const guest = await net.guest(a.fragment, 'Jo');
  await until('in', () => !!guest.seen.inside);
  assert.ok(guest.session.say('Hello'));
  await until('heard', () => a.seen.lines.length === 1);
  assert.deepEqual(b.seen.lines, []);
  void a.host.close();
  await until('told', () => guest.seen.gone !== undefined);
  assert.equal(guest.seen.gone, 'off');
  assert.equal(a.seen.ended, 1);
  await unheard(a.fragment);
});

test('one link per meeting: the next call has it, a restart keeps it, and ended it lets nobody in', { timeout: 30_000 }, async (t) => {
  const net = await rig(t);
  const { host, fragment, pc, seen } = await net.host();
  host.direct(true);
  const jo = await net.guest(fragment, 'Jo');
  await until('in', () => !!jo.seen.inside);
  host.callEnded();
  await until('told', () => jo.seen.gone === 'ended');
  const kim = await net.guest(fragment, 'Kim');
  await until('asks for the next call', () => kim.seen.waiting === 1 && pc.rings.length === 1);
  assert.equal(pc.rings[0]!.title, 'Kim wants to join');
  kim.session.close();
  await until('the notice went with Kim', () => pc.cleared.length === 1);
  assert.equal(seen.ended, 0);

  await host.close();
  pc.doors.stop();
  const again = await net.host(undefined, net.pc(undefined, undefined, pc.disk));
  assert.deepEqual([again.fragment, again.pc.links.list()], [fragment, ['meeting']]);
  const lea = await net.guest(fragment, 'Lea');
  await until('asks after the restart', () => lea.seen.waiting === 1);

  assert.equal(await again.host.close(true), true);
  await until('Lea is told', () => lea.seen.gone === 'off');
  assert.deepEqual([again.pc.links.list(), again.pc.disk.vault.size], [[], 0]);
  const next = await net.host(undefined, again.pc);
  assert.notEqual(next.fragment, fragment);
  const late = await net.guest(fragment, 'Late');
  await until('the old link finds nobody', () => late.seen.trouble.length > 0);
  assert.deepEqual([late.seen.trouble[0]!.what, late.seen.waiting, next.seen.guests], ['nobody', 0, []]);
});

test('the host loses every relay: who is in stays in, and the same link lets the next one in once it is back', { timeout: 20_000 }, async (t) => {
  const net = await rig(t);
  const { host, seen, fragment, pc } = await net.host();
  host.direct(true);
  const jo = await net.guest(fragment, 'Jo');
  await until('in', () => !!jo.seen.inside);
  pc.turn(false);
  assert.ok(jo.session.say('Hello'));
  await until('heard', () => seen.lines.length === 1);
  const kim = await net.guest(fragment, 'Kim');
  await until('nobody there', () => kim.seen.trouble.length === 1);
  assert.deepEqual([kim.seen.trouble[0]!.what, kim.seen.gone], ['nobody', undefined]);
  pc.turn(true);
  await until('Kim got in without doing anything', () => !!kim.seen.inside);
  assert.equal(kim.seen.trouble.at(-1)!.what, undefined);
  assert.deepEqual([jo.seen.gone, seen.ended, seen.guests.length], [undefined, 0, 2]);
});

test('two guests open the link in the same moment and both get in', { timeout: 20_000 }, async (t) => {
  const net = await rig(t);
  const { host, seen, fragment } = await net.host();
  const both = await Promise.all([net.guest(fragment, 'Jo'), net.guest(fragment, 'Kim')]);
  await until('both ask', () => both.every((one) => one.seen.waiting === 1) && seen.guests.length === 2);
  for (const { id } of seen.guests) host.admit(id);
  await until('both in', () => both.every((one) => !!one.seen.inside && one.seen.people.length === 1));
  assert.deepEqual(both.map((one) => one.seen.trouble), [[], []]);
  for (const relay of net.net.relays) assert.ok(relay.listeners().filter((device) => device === 'pc1').length <= 1, 'the PC keeps one line per relay');
});

test('a network that blocks the call is named within 25 s, and the page gets in once it lets go', { timeout: 30_000 }, async (t) => {
  const net = await rig(t);
  const { host, fragment } = await net.host();
  host.direct(true);
  const cut = new Set(net.net.hosts);
  const offline = await net.guest(fragment, 'No relay', { cut });
  await until('no relay', () => offline.seen.trouble.length > 0);
  net.traffic.blocked = true;
  const noWay = await net.guest(fragment, 'No way out');
  await until('no way out', () => noWay.seen.trouble.length > 0);
  net.traffic.blocked = false;
  net.traffic.shut = true;
  const noChannel = await net.guest(fragment, 'No channel');
  await until('no channel', () => noChannel.seen.trouble.length > 0);
  for (const { seen } of [offline, noWay, noChannel]) {
    assert.equal(seen.trouble[0]!.what, 'blocked');
    assert.ok(seen.trouble[0]!.after <= 25_000, 'after ' + seen.trouble[0]!.after);
    assert.deepEqual([seen.inside, seen.gone], [undefined, undefined]);
  }
  net.traffic.shut = false;
  cut.clear();
  await until('all in', () => [offline, noWay, noChannel].every(({ seen }) => !!seen.inside));
  for (const { seen } of [offline, noWay, noChannel]) assert.equal(seen.trouble.at(-1)!.what, undefined);
});

test('no direct way opens: the guest comes in through a PC of the company, which is let go when they leave', { timeout: 30_000 }, async (t) => {
  const net = await rig(t);
  const passages: { ended: boolean }[] = [];
  const through = async () => {
    const room = passages.push({ ended: false }) - 1;
    const login = (user: string) => { net.traffic.rooms.set(user, room); return { urls: ['turn:203.0.113.9:47814?transport=tcp'], user, word: 'w', until: 2_000_000_000 }; };
    return { logins: [login('own' + room), login('guest' + room)] as const, end: () => { passages[room]!.ended = true; } };
  };
  const { host } = await net.host(undefined, net.pc(undefined, through)).then((all) => { all.host.direct(true); return { ...all, host: all }; });
  const near = await net.guest(host.fragment, 'Near');
  await until('in directly', () => !!near.seen.inside);
  assert.equal(passages.length, 0, 'no PC is asked while there is a direct way');

  for (const strict of ['blocked', 'shut'] as const) {
    net.traffic.blocked = strict === 'blocked';
    net.traffic.shut = true;
    const before: number = passages.length;
    const far = await net.guest(host.fragment, strict);
    await until('in through a PC', () => !!far.seen.inside);
    assert.deepEqual([far.seen.trouble, passages.length, passages.at(-1)!.ended], [[], before + 1, false], strict);
    const at = net.net.time.at;
    await until('a minute later', () => net.net.time.at > at + 60_000);
    assert.equal(passages.at(-1)!.ended, false, 'it is kept while they are in');
    far.session.close();
    await until('let go', () => passages.at(-1)!.ended);
  }
});

test('who merely knows the link cannot stand in for the host: the page proves nothing to them', { timeout: 20_000 }, async (t) => {
  const net = await rig(t);
  const [pc, other] = [net.pc(), net.pc()];
  const [listen, stands] = [pc, other].map(({ doors }) => doors.listen.bind(doors));
  let real: Parameters<typeof pc.doors.listen>[1];
  pc.doors.listen = (key, door) => { real = door; return listen!(key, door); };
  other.doors.listen = (key) => stands!(key, real); // where the link's own host is heard
  const { host, fragment } = await net.host(undefined, pc);
  await host.close();
  const { host: standIn, seen } = await net.host(undefined, other);
  standIn.direct(true);
  const guest = await net.guest(fragment, 'Jo');
  await until('they answered', () => net.traffic.words.length > 0 && guest.seen.trouble.length > 0);
  assert.deepEqual([net.traffic.proofs, seen.guests, guest.seen.waiting, guest.seen.inside], [[], [], 0, undefined]);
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

test('Join directly lets in who comes and who waits; closed, both are told', { timeout: 20_000 }, async (t) => {
  const net = await rig(t);
  const { host, seen, fragment } = await net.host();
  const early = await net.guest(fragment, 'Jo');
  await until('asks', () => early.seen.waiting === 1 && seen.guests.length === 1);
  host.direct(true);
  const late = await net.guest(fragment, 'Kim');
  await until('both in', () => !!early.seen.inside && !!late.seen.inside);
  assert.equal(late.seen.waiting, 0);
  void host.close();
  await until('both told', () => !!early.seen.gone && !!late.seen.gone);
  assert.deepEqual([early.seen.gone, late.seen.gone], ['off', 'off']);
  const after = await net.guest(fragment, 'Lea');
  await until('nobody is there', () => after.seen.trouble.length > 0);
  assert.deepEqual([after.seen.trouble[0]!.what, after.seen.inside], ['nobody', undefined]);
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

test('the relays carry sealed introductions only: no name, no word, no link', async (t) => {
  const net = await rig(t);
  const frames: string[] = [];
  for (const relay of net.net.relays) { const take = relay.take.bind(relay); relay.take = (conn, text) => { frames.push(text); take(conn, text); }; }
  const { host, fragment, seen } = await net.host();
  host.direct(true);
  await assert.rejects(net.guest(['a'.repeat(64), 'b'.repeat(43), 'c'.repeat(43)].join('.'), 'Jo'), /Invalid invitation/);
  const guest = await net.guest(fragment, 'GuestPrivateName');
  await until('in', () => !!guest.seen.inside);
  guest.session.say('PrivateWords');
  guest.session.signal('host-person', { op: 'offer', sdp: 'v=0PrivateCall' });
  await until('chat and signal', () => seen.lines.length === 1 && seen.signals.length === 1);
  assert.ok(net.traffic.sealed.length >= 3);
  assert.ok(frames.some((frame) => frame.startsWith('["EVENT"')));
  for (const frame of [...frames, ...net.traffic.words, ...net.traffic.proofs, ...net.traffic.sealed.map((bytes) => new TextDecoder().decode(bytes))]) {
    assert.doesNotMatch(frame, /GuestPrivateName|PrivateWords|PrivateCall|hidden.local/);
    assert.ok(!frame.includes(fragment.slice(2)));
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

test('without a PC login there is no relay for the call; unmarked guest logins are ignored', { timeout: 20_000 }, async (t) => {
  const ice = [{ urls: ['turn:turn.cloudflare.com:3478?transport=udp'], username: 'old', credential: 'word' }];
  const net = await rig(t);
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
  assert.deepEqual([seen.relays, jo.seen.relays], [[], []]);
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
  void host.close();
  await until('all out', () => asked.at(-1)?.length === 0);
});

test('no PC of the company relays: direct admission proceeds without any fallback', { timeout: 20_000 }, async (t) => {
  const net = await rig(t);
  const { host, seen, fragment } = await net.host(async () => undefined);
  host.direct(true);
  const ada = await net.guest(fragment, 'Ada');
  await until('Ada in', () => !!ada.seen.inside);
  assert.deepEqual([seen.relays, ada.seen.relays], [[], []]);
});

test('what Firefox says of itself passes the check of the relay messages', () => {
  const offer = ['v=0', 'o=mozilla...THIS_IS_SDPARTA-99.0 4712 0 IN IP4 0.0.0.0', 's=-', 't=0 0', 'a=fingerprint:sha-256 ' + Array(32).fill('AB').join(':'),
    'a=group:BUNDLE 0', 'a=ice-options:trickle', 'a=msid-semantic:WMS *', 'm=application 45113 UDP/DTLS/SCTP webrtc-datachannel', 'c=IN IP4 203.0.113.9',
    'a=candidate:0 1 UDP 2122252543 0a1b2c3d-0000-4000-8000-000000000000.local 45113 typ host', 'a=candidate:1 1 TCP 2105524479 192.0.2.8 9 typ host tcptype active',
    'a=candidate:2 1 UDP 1686052863 203.0.113.9 45113 typ srflx raddr 0.0.0.0 rport 0', 'a=sendrecv', 'a=end-of-candidates', 'a=ice-pwd:' + 'c'.repeat(32), 'a=ice-ufrag:0123abcd',
    'a=mid:0', 'a=setup:actpass', 'a=sctp-port:5000', 'a=max-message-size:1073741823', ''].join('\r\n');
  const sent = fitSdp(localSdp(offer), 'offer', 1);
  assert.deepEqual(sent?.match(/^a=candidate.*$/gm), ['a=candidate:2 1 udp 1686052863 203.0.113.9 45113 typ srflx raddr 0.0.0.0 rport 0']);
});

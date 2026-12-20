// The encrypted line between a meeting's host and its guests (ui/meeting/guest-link.ts) over a local relay: who is let in
// and what they get before that, who is put out and stays out, what crosses between guests, and the released protocol 1
// (test/helpers/guest-link-v1.ts) on either side.
// Owns: these assertions. Never: sound or pictures (people-audio.test.ts), the host's screen.

import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { Tunnel } from '../../../src/shared/link/tunnel.ts';
import type { CallSignal } from '../../../src/shared/model/call.ts';
import { GUEST_PROTOCOL, hostGuests, joinAsGuest, MAX_GUESTS, type GuestGone, type GuestLine, type GuestPerson, type HostedGuest } from '../../../src/ui/meeting/guest-link.ts';
import { guestLink as oldGuestLink, type GuestLine as OldLine } from '../../helpers/guest-link-v1.ts';
import { startRelay } from '../rendezvous/rig.ts';

const OFFER: CallSignal = { op: 'offer', sdp: 'v=0' };

/** Waits for the state itself, not for a time. */
async function until(what: string, holds: () => boolean): Promise<void> {
  const end = Date.now() + 6_000;
  while (!holds()) {
    if (Date.now() > end) assert.fail(`never: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

async function rig(t: TestContext) {
  const relay = await startRelay();
  const closers: Array<() => void> = [];
  t.after(async () => { for (const close of closers) close(); await relay.close(); });
  return {
    url: relay.url,
    closers,
    async host() {
      const link = Promise.withResolvers<string>();
      const seen = { guests: [] as readonly HostedGuest[], lines: [] as GuestLine[], signals: [] as Array<{ from: string; to: string; signal: CallSignal }>, ended: 0 };
      const host = await hostGuests({
        ready: link.resolve, guests: (guests) => { seen.guests = guests; }, line: (line) => { seen.lines.push(line); },
        signal: (from, to, signal) => { seen.signals.push({ from, to, signal }); }, ended: () => { seen.ended++; },
      }, relay.url);
      closers.push(() => host.close());
      const url = new URL(await link.promise);
      const named = (name: string) => seen.guests.find((guest) => guest.name === name);
      return { host, seen, url, fragment: url.hash.slice(1), named };
    },
    async guest(fragment: string, name: string) {
      const seen = { waiting: 0, inside: undefined as { you: string; legacy: boolean } | undefined, recording: [] as string[], people: [] as GuestPerson[], lines: [] as GuestLine[], signals: [] as Array<{ from: string; signal: CallSignal }>, gone: undefined as GuestGone | undefined };
      const session = await joinAsGuest({
        waiting: () => { seen.waiting++; }, inside: (inside) => { seen.inside = inside; }, people: (people) => { seen.people = people; }, recording: (name) => { seen.recording.push(name); },
        signal: (from, signal) => { seen.signals.push({ from, signal }); }, line: (line) => { seen.lines.push(line); }, ended: (why) => { seen.gone = why; },
      }, { fragment, name }, relay.url);
      closers.push(() => session.close());
      return { session, seen };
    },
  };
}

/** Every frame sealed by anyone in this process from now on. */
function tapFrames(t: TestContext): Array<{ wire: Tunnel; data: string }> {
  const sent: Array<{ wire: Tunnel; data: string }> = [];
  const send = Tunnel.prototype.send;
  Tunnel.prototype.send = function (this: Tunnel, data: string | Uint8Array) { sent.push({ wire: this, data: String(data) }); return send.call(this, data); };
  t.after(() => { Tunnel.prototype.send = send; });
  return sent;
}

/** Every text any side of a link has opened and dealt with from now on. */
function tapHeard(t: TestContext): string[] {
  const heard: string[] = [];
  const onMessage = Tunnel.prototype.onMessage;
  Tunnel.prototype.onMessage = function (this: Tunnel, deal: Parameters<Tunnel['onMessage']>[0]) {
    return onMessage.call(this, (...message: Parameters<typeof deal>) => { deal(...message); heard.push(new TextDecoder().decode(message[0])); });
  };
  t.after(() => { Tunnel.prototype.onMessage = onMessage; });
  return heard;
}

test('a guest link reaches just its meeting, never another one, and dies with the host', { timeout: 20_000 }, async (t) => {
  const net = await rig(t);
  const a = await net.host();
  const b = await net.host();
  assert.equal(a.url.href.split('#')[0], 'https://openautark.com/meet/');
  const refused = async (fragment: string) => {
    const bad = await net.guest(fragment, 'Jo');
    await until('refused', () => bad.seen.gone !== undefined);
    assert.equal(bad.seen.gone, 'refused');
    assert.equal(bad.session.say('not allowed'), false);
    assert.deepEqual([bad.seen.waiting, bad.seen.inside, bad.seen.people, bad.seen.lines], [0, undefined, [], []]);
  };
  await refused(a.fragment.slice(0, -43) + b.fragment.slice(-43));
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
  const wires = new Set<Tunnel>();
  const receive = Tunnel.prototype.onMessage;
  Tunnel.prototype.onMessage = function (this: Tunnel, ...args: Parameters<typeof receive>) { wires.add(this); return receive.apply(this, args); };
  t.after(() => { Tunnel.prototype.onMessage = receive; });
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

  // the next guest's own socket stays open past its removal and says again all it said to get in
  const Real = globalThis.WebSocket;
  const said: string[] = [];
  const heard: Array<Record<string, unknown>> = [];
  let socket: WebSocket | undefined;
  globalThis.WebSocket = class extends Real {
    constructor(url: string | URL) {
      super(url);
      socket = this;
      this.addEventListener('message', ({ data }) => { if (typeof data === 'string') heard.push(JSON.parse(data) as Record<string, unknown>); });
    }
    override send(data: string | ArrayBufferLike | Blob | ArrayBufferView) { if (typeof data === 'string') said.push(data); super.send(data as string); }
    override close() { /* stays */ }
  } as typeof WebSocket;
  host.direct(true);
  const removed = await net.guest(fragment, 'Max').finally(() => { globalThis.WebSocket = Real; });
  net.closers.push(() => Real.prototype.close.call(socket));
  await until('in', () => !!removed.seen.inside);
  host.remove(named('Max')!.id);
  await until('told', () => removed.seen.gone !== undefined);
  assert.equal(removed.seen.gone, 'removed');
  assert.equal(removed.session.say('still here'), false);
  const pair = said.find((frame) => (JSON.parse(frame) as { t: string }).t === 'pair')!;
  const before = heard.length;
  Real.prototype.send.call(socket, pair);
  await until('answered', () => heard.slice(before).some((frame) => frame.t === 'pairReply' || frame.t === 'error'));
  assert.equal(heard.slice(before).some((frame) => frame.c === 'ok'), false, 'the replayed request is refused');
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

/** The page of 0.3.67 as somebody still has it open. `ready`: it was welcomed, which ends its own limit of 25 seconds. */
async function oldPage(net: Awaited<ReturnType<typeof rig>>, fragment: string, name: string) {
  const page = { ready: false, lines: [] as OldLine[], ended: 0 };
  const link = await oldGuestLink({ ready: () => { page.ready = true; }, ended: () => { page.ended++; }, count() {}, line: (line) => { page.lines.push(line); } }, { fragment, name }, net.url);
  net.closers.push(() => link.close());
  return { link, page };
}

test('the page of 0.3.67 with this host: it can wait as long as it takes and is told so; nothing crosses before Let in', { timeout: 20_000 }, async (t) => {
  const net = await rig(t);
  const heard = tapHeard(t);
  const { host, seen, fragment, named } = await net.host();
  const { link, page } = await oldPage(net, fragment, 'Jo');
  await until('welcomed and told that it waits', () => page.ready && page.lines.length === 1 && !!named('Jo'));
  assert.deepEqual([named('Jo')!.state, named('Jo')!.media], ['asking', false]);
  assert.equal(page.lines[0].name, 'Autark');
  assert.match(page.lines[0].text, /let you in/);
  host.say('host-person', 'Ada', 'a word among us');
  assert.ok(link.send('too early'));
  await until('the host has it', () => heard.some((text) => text.includes('too early')));
  assert.deepEqual(seen.lines.map((line) => line.text), ['a word among us'], 'and nobody else gets it');

  host.admit(named('Jo')!.id);
  await until('told that it only chats', () => page.lines.length === 2);
  assert.equal(page.lines[1].name, 'Autark');
  assert.match(page.lines[1].text, /only chat/);
  assert.equal(host.signal('host-person', named('Jo')!.id, OFFER), false);
  assert.ok(link.send('Hello'));
  host.say('host-person', 'Ada', 'Welcome');
  await until('the chat', () => page.lines.length === 4 && seen.lines.length === 3);
  assert.deepEqual(page.lines.slice(2).sort((a, b) => a.name.localeCompare(b.name)), [{ name: 'Ada', text: 'Welcome' }, { name: 'Guest · Jo', text: 'Hello' }]);
});

test('the page of 0.3.67 let in directly is told only that it chats; declined, it ends', { timeout: 20_000 }, async (t) => {
  const net = await rig(t);
  const { host, fragment, named } = await net.host();
  const waits = await oldPage(net, fragment, 'Kim');
  await until('asks', () => waits.page.ready && !!named('Kim'));
  host.decline(named('Kim')!.id);
  await until('declined', () => waits.page.ended === 1);
  host.direct(true);
  const { page } = await oldPage(net, fragment, 'Jo');
  await until('in', () => page.ready && page.lines.length === 1 && named('Jo')?.state === 'in');
  assert.match(page.lines[0].text, /only chat/);
});

test('this page with the host of 0.3.67: told it is an older app, it chats and sends no signals', { timeout: 20_000 }, async (t) => {
  const net = await rig(t);
  const link = Promise.withResolvers<string | undefined>();
  const lines: OldLine[] = [];
  const old = await oldGuestLink({ ready: link.resolve, ended() {}, count() {}, line: (line) => { lines.push(line); } }, undefined, net.url);
  net.closers.push(() => old.close());
  const guest = await net.guest(new URL((await link.promise)!).hash.slice(1), 'Jo');
  await until('in', () => !!guest.seen.inside);
  assert.deepEqual([guest.seen.inside!.legacy, guest.seen.waiting], [true, 0]);
  assert.equal(guest.session.signal('anybody', OFFER), false);
  assert.ok(guest.session.say('Hello'));
  await until('heard', () => lines.length === 1 && guest.seen.lines.length === 1);
  assert.ok(old.send('Welcome'));
  await until('answered', () => guest.seen.lines.length === 2);
  assert.deepEqual(guest.seen.lines.map(({ name, text }) => ({ name, text })), [{ name: 'Guest · Jo', text: 'Hello' }, { name: 'Host', text: 'Welcome' }]);
});

/** A page of 0.3.68: protocol 2, but it does not say that it shows the recording sign. */
async function pageWithoutSign(net: Awaited<ReturnType<typeof rig>>, fragment: string, name: string) {
  const { stringify } = JSON;
  JSON.stringify = ((value: unknown, ...rest: []) => stringify(value && typeof value === 'object' && 'signs' in value ? { ...value, signs: undefined } : value, ...rest)) as typeof JSON.stringify;
  try {
    const guest = await net.guest(fragment, name);
    await until(`${name} is in`, () => !!guest.seen.inside);
    return guest;
  } finally { JSON.stringify = stringify; }
}

test('no guest is recorded unseen: the page shows it, a late one too, and an older page reads it in its chat', { timeout: 20_000 }, async (t) => {
  const net = await rig(t);
  const { host, fragment } = await net.host();
  host.direct(true);
  const jo = await net.guest(fragment, 'Jo');
  await until('Jo is in', () => !!jo.seen.inside);
  const mia = await pageWithoutSign(net, fragment, 'Mia');
  const { page } = await oldPage(net, fragment, 'Old');
  await until('Old is in', () => page.lines.length > 0);
  const before = page.lines.length;

  host.recording('Ada');
  host.recording('Ada'); // the call's row is written again: no second word
  await until('all three know', () => jo.seen.recording.length > 0 && mia.seen.lines.length > 0 && page.lines.length > before);
  const late = await net.guest(fragment, 'Late');
  await until('the late one knows', () => late.seen.recording.length > 0);
  const lateOld = await pageWithoutSign(net, fragment, 'Late too');
  await until('also on an older page', () => lateOld.seen.lines.length > 0);

  host.recording('');
  await until('all know that it ended', () => jo.seen.recording.length === 2 && late.seen.recording.length === 2 && mia.seen.lines.length === 2 && page.lines.length === before + 2);
  assert.deepEqual([jo.seen.recording, late.seen.recording], [['Ada', ''], ['Ada', '']]);
  assert.deepEqual(jo.seen.lines, [], 'the sign, not a line of chat as well');
  const told = ['Ada is recording this meeting.', 'The recording has ended.'];
  assert.deepEqual(mia.seen.lines.map(({ name, text }) => ({ name, text })), told.map((text) => ({ name: 'Autark', text })));
  assert.deepEqual(page.lines.slice(before).map((line) => line.text), told);
  assert.equal(lateOld.seen.lines[0].text, told[0]);

  const after = await net.guest(fragment, 'After');
  await until('After is in', () => !!after.seen.inside && after.seen.people.length > 0);
  assert.deepEqual(after.seen.recording, [], 'nothing is recorded any more');
});

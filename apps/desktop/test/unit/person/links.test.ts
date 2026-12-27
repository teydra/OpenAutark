// The lines between a person's own devices (person/links.ts), on a clock and wires of the test. Two things must hold whatever
// happens: an honest device never loses its line for good and a removed one hears its removal; and one stolen device that is
// still in the list cannot hold Autark still, whatever it sends and however often it opens a line. Work is counted in signatures
// checked, in lists read and in handshakes, never in time.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, webcrypto } from 'node:crypto';
import { connectSecure, type SecureChannel, type SocketLike } from '../../../src/runtime/devices/channel.ts';
import { fingerprintOf, fromB64url } from '../../../src/runtime/devices/keys.ts';
import { HEAVY, KNOCKS, LAST_MS, Links, PLACE_MS, PLACES, type LinksDeps } from '../../../src/runtime/person/links.ts';
import { Notes } from '../../../src/runtime/person/notes.ts';
import { entryId, MAX_WAITING } from '../../../src/runtime/person/line.ts';
import { BACK_MS, CALM, FIRST_MS, LONGEST_MS, OPENING } from '../../../src/runtime/person/patience.ts';
import { MOST } from '../../../src/runtime/person/whom.ts';
import { joinText } from '../../../src/shared/person/index.ts';
import { socketPair } from '../devices/socket-pair.ts';
import { BEGIN, joins, pc, removes, type Pc } from './pcs.ts';
import { add, joinOf, key, type Key } from './people.ts';
import { fakeTimers, type FakeTimers } from './timers.ts';

const MINUTE = 60_000;
/** What one list costs at most: shared/person stops at the eleventh wrong signature. */
const WRONG = 11;
const fpOf = (key: string): string => fingerprintOf(fromB64url(key));

interface Site {
  pc: Pc;
  links: Links;
  /** How often the list was read, told, one was to be written down, a connection was signed for, something changed here, the
   *  last line of a removed device was gone, and the meeting server had to hear of other pins. */
  seen: { looks: number; gives: number; takes: number; signs: number; changed: number; ends: number; others: number };
  /** What fails here while it is set. */
  fails: { give?: string; take?: boolean };
  notes: Notes;
}

/** Encryption runs in threads of its own and takes as long as the machine needs. The clock of the test waits for it: without this
 *  count a slow machine lets a handshake run out of its time, or an hour go by before a message is read. */
let underWay = 0;
const encryption = Object.getPrototypeOf(webcrypto.subtle) as Record<string, (...args: unknown[]) => Promise<unknown>>;
for (const name of ['digest', 'importKey', 'exportKey', 'generateKey', 'deriveBits', 'sign', 'verify', 'encrypt', 'decrypt']) {
  const real = encryption[name]!;
  encryption[name] = async function counted(this: unknown, ...args) {
    underWay++;
    try { return await Reflect.apply(real, this, args); } finally { underWay--; }
  };
}

/** The network of a test: who can be dialled, by fingerprint. */
interface Net { time: FakeTimers; at: Map<string, (wire: SocketLike, from?: 'near' | 'meeting') => void>; pass(ms: number): Promise<void>; settle(): Promise<void> }

function net(): Net {
  const time = fakeTimers(BEGIN);
  const settle = async () => { for (let still = 0; still < 12; still = underWay ? 0 : still + 1) await new Promise((resolve) => { setImmediate(resolve); }); };
  const pass = async (ms: number) => {
    const end = time.at + ms;
    for (await settle(); time.step(end);) await settle();
    time.at = end;
  };
  return { time, at: new Map(), pass, settle };
}

/** Autark on that PC, as far as the lines are concerned. */
function site(t: TestContext, { time, at }: Net, one: Pc): Site {
  one.now = time.now;
  const { store, speaker } = one;
  const seen = { looks: 0, gives: 0, takes: 0, signs: 0, changed: 0, ends: 0, others: 0 };
  const fails: Site['fails'] = {};
  const notes = new Notes(store.notes);
  const links: Links = new Links({
    store: { look: () => { seen.looks++; return store.look(); } },
    speaker: {
      give: (to) => { seen.gives++; if (fails.give === to) throw new Error('cannot be read'); return speaker.give(to); },
      take: (from, given) => { seen.takes++; if (fails.take) throw new Error('the disk is full'); return speaker.take(from, given); },
      hear: (from, notice) => speaker.hear(from, notice),
    },
    notes, clock: { now: time.now } as LinksDeps['clock'], timers: time.timers, card: () => ({ name: one.mark ?? 'PC', kind: 'pc' }),
    ways: [(fp) => { const there = at.get(fp); if (!there) return undefined; const [mine, other] = socketPair(); there(other); return Promise.resolve(mine); }],
    sign: (data) => { seen.signs++; return fromB64url(speaker.sign(data)); },
    changed: () => { seen.changed++; if (one.is === 'out') links.end(() => { seen.ends++; }); else links.tell(); }, // as the service does it
    noted: () => undefined, others: () => { seen.others++; },
  });
  at.set(fpOf(one.me), (wire, from = 'meeting') => void links.answer(wire, from));
  t.after(() => links.stop());
  return { pc: one, links, seen, fails, notes };
}

/** Devices of one person in a row: the first began, each one let in the next one it is named for. */
async function people(t: TestContext, ...how: [name: string, by?: string][]): Promise<Record<string, Pc>> {
  const all: Record<string, Pc> = {};
  for (const [name, by] of how) {
    const one = all[name] = await pc(t, name);
    if (by) assert.equal(await joins(one, all[by]!), 'in'); else await one.speaker.begin();
  }
  return all;
}

const list = (one: Pc) => one.store.look().list!;
const has = (one: Pc, other: Pc): boolean => one.speaker.trusts(other.me);

/** A device whose key somebody else has: what it says is the test's. */
class Stolen {
  readonly pc: Pc;
  readonly #net: Net;
  /** Handshakes that came through. */
  lines = 0;
  constructor(at: Net, one: Pc) { this.#net = at; this.pc = one; }

  /** Opens a line to `to` now; undefined: it was refused. */
  async open(to: Pc): Promise<{ channel: SecureChannel; heard: { t: string; left?: boolean }[]; closed(): boolean } | undefined> {
    const [mine, other] = socketPair();
    this.#net.at.get(fpOf(to.me))!(other);
    const self = { deviceId: 'my-id', publicKey: fromB64url(this.pc.me), sign: (data: Uint8Array) => fromB64url(this.pc.speaker.sign(data)) };
    let channel: SecureChannel;
    try { channel = await connectSecure(mine, self, fpOf(to.me)); } catch { return undefined; }
    const heard: { t: string; left?: boolean }[] = [];
    let closed = false;
    channel.onMessage((message) => { heard.push(message as { t: string; left?: boolean }); });
    channel.onClose(() => { closed = true; });
    await this.#net.settle();
    if (closed) return undefined;
    this.lines++;
    return { channel, heard, closed: () => closed };
  }

  /** So many entries that look right and whose signatures do not hold. */
  wrong(many = 40): object[] {
    const any = (bytes: number) => randomBytes(bytes).toString('base64url');
    const { root } = this.pc.store.look();
    return Array.from({ length: many }, () => ({ t: 'add', root, by: this.pc.me, key: any(32), join: any(16), yes: any(64), sig: any(64) }));
  }
  says(entries: readonly unknown[]): object { return { t: 'list', v: 1, list: entries, card: { name: 'Mine', kind: 'phone' }, cards: {}, agents: {} }; }
}

test('two devices find each other, and what one does the other has at once', async (t) => {
  const { office, laptop, tablet } = await people(t, ['office'], ['laptop', 'office'], ['tablet', 'office']) as Record<'office' | 'laptop' | 'tablet', Pc>;
  const at = net();
  const [a, b, c] = [site(t, at, office), site(t, at, laptop), site(t, at, tablet)];
  for (const { links } of [a, b, c]) links.reach();
  await at.pass(3 * MINUTE);
  assert.ok(a.links.online(laptop.me) && a.links.online(tablet.me) && b.links.online(tablet.me), 'the laptop never heard of the tablet before, and heard it from the office');
  removes(office, tablet.me);
  a.links.tell();
  await at.pass(5_000);
  assert.deepEqual([has(laptop, tablet), tablet.is, c.links.online(office.me)], [false, 'out', false]);
  assert.ok(a.links.online(laptop.me));
});

test('a thousand changes and a thousand true messages at once: one list for all of them, and the line is there again', async (t) => {
  const { office, laptop } = await people(t, ['office'], ['laptop', 'office']) as Record<'office' | 'laptop', Pc>;
  const at = net();
  const [a, b] = [site(t, at, office), site(t, at, laptop)];
  a.links.reach(); b.links.reach();
  await at.pass(MINUTE);
  const [before, told, signed] = [a.seen.looks, b.seen.gives, a.seen.signs + b.seen.signs];
  for (let i = 0; i < 1_000; i++) b.links.tell();
  await at.pass(5_000);
  // The first at once, and one more for all that changed until its next turn. More would cost it this line, and a new one would stand here.
  assert.ok(b.seen.gives - told <= 2, `${b.seen.gives - told} lists told`);
  assert.ok(a.links.online(laptop.me) && a.seen.signs + b.seen.signs === signed, 'nothing ended for it: the same line stands');
  assert.ok(a.seen.looks - before < 30, `the list was read ${a.seen.looks - before} times`);

  // The same as a thousand messages, as a device with a fault may send them: it loses the line, and has it back.
  const mad = new Stolen(at, laptop);
  b.links.stop();
  at.at.delete(fpOf(laptop.me));
  await at.pass(5 * MINUTE);
  const { takes } = a.seen;
  // The line ends when too many wait, so it may open a few more until its account is empty. Then it has to wait.
  const most = CALM / (OPENING + MAX_WAITING) + 2;
  for (let line = await mad.open(office); line && mad.lines <= most; line = await mad.open(office)) {
    for (let i = 0; i < (mad.lines === 1 ? 1_000 : 30); i++) line.channel.send(mad.says(list(laptop)));
    await at.pass(10_000);
    assert.ok(line.closed());
  }
  assert.ok(mad.lines >= 1 && mad.lines <= most, `it opened ${mad.lines} lines, and its account is still not empty`);
  assert.ok(a.seen.takes - takes < CALM, `${a.seen.takes - takes} lists`);
  assert.equal(office.speaker.trusts(laptop.me), true, 'still one of the person\'s devices');
  const again = site(t, at, laptop);
  again.links.reach();
  await at.pass(3 * MINUTE);
  assert.ok(a.links.online(laptop.me) && again.links.online(office.me), 'a minute, not an hour');
});

test('wrong entries: the line ends after eleven, what was right stays, and hours of trying cost next to nothing', async (t) => {
  const { office, laptop, phone } = await people(t, ['office'], ['laptop', 'office'], ['phone', 'office']) as Record<'office' | 'laptop' | 'phone', Pc>;
  const at = net();
  const [a, b] = [site(t, at, office), site(t, at, laptop)];
  a.links.reach(); b.links.reach();
  await at.pass(3 * MINUTE);
  const thief = new Stolen(at, phone);
  const later = await pc(t, 'later');
  assert.equal(await joins(later, phone), 'in');
  const line = (await thief.open(office))!;
  const start = office.speaker.looks;
  line.channel.send(thief.says([...list(phone), ...thief.wrong()]));
  await at.pass(1_000);
  assert.ok(line.closed());
  assert.ok(has(office, later), 'the true entry beside them is kept');
  assert.ok(has(laptop, later), 'and told to the others, for nobody else will');
  assert.ok(office.speaker.looks - start <= WRONG + 2, `${office.speaker.looks - start} checked`);

  // Three hours in which it tries twice a minute.
  const [checked, lines] = [office.speaker.looks, thief.lines];
  for (const end = at.time.at + 180 * MINUTE; at.time.at < end;) {
    const next = await thief.open(office);
    next?.channel.send(thief.says(thief.wrong()));
    await at.pass(MINUTE / 2);
  }
  // It waits 1, 2, 4, 8, 16, 32, 60 and 60 minutes.
  assert.ok(thief.lines - lines <= 8, `${thief.lines - lines} lines`);
  assert.ok(office.speaker.looks - checked <= 8 * WRONG, `${office.speaker.looks - checked} checked`);

  // And all the while the others are as they were.
  assert.ok(a.links.online(laptop.me));
  removes(laptop, later.me);
  b.links.tell();
  await at.pass(5_000);
  assert.equal(has(office, later), false);
});

test('opening lines without end: only so many handshakes, no list read for them, and an honest device still gets its line', async (t) => {
  const { office, laptop, phone } = await people(t, ['office'], ['laptop', 'office'], ['phone', 'office']) as Record<'office' | 'laptop' | 'phone', Pc>;
  const at = net();
  const a = site(t, at, office);
  a.links.reach();
  await at.pass(1_000);
  const thief = new Stolen(at, phone);
  const before = { ...a.seen };
  for (let i = 0; i < 300; i++) { const [mine, other] = socketPair(); at.at.get(fpOf(office.me))!(other); mine.send('not a handshake'); }
  await at.settle();
  for (let i = 0; i < 300; i++) await thief.open(office);
  assert.ok(a.seen.signs - before.signs <= KNOCKS, `${a.seen.signs - before.signs} handshakes`);
  assert.ok(a.seen.looks - before.looks <= KNOCKS, `the list was read ${a.seen.looks - before.looks} times`);
  assert.ok(thief.lines <= CALM / 3, `${thief.lines} lines`);

  // The own way out is not counted, so nobody can close it from outside.
  const b = site(t, at, laptop);
  b.links.reach();
  for (const end = at.time.at + 5 * MINUTE; at.time.at < end; await at.pass(5_000)) for (let i = 0; i < 150; i++) { const [, other] = socketPair(); at.at.get(fpOf(office.me))!(other); }
  assert.ok(a.links.online(laptop.me));
});

test('lines that prove nothing count on their own way: the other way stays open', async (t) => {
  const { office, laptop } = await people(t, ['office'], ['laptop', 'office']) as Record<'office' | 'laptop', Pc>;
  const at = net();
  const a = site(t, at, office);
  const laptopAt = async (from: 'near' | 'meeting') => {
    const [mine, other] = socketPair();
    at.at.get(fpOf(office.me))!(other, from);
    try { (await connectSecure(mine, { deviceId: 'my-id', publicKey: fromB64url(laptop.me), sign: (data: Uint8Array) => fromB64url(laptop.speaker.sign(data)) }, fpOf(office.me))).close(); return true; } catch { return false; }
  };
  const silent = (from: 'near' | 'meeting') => { let closed = false; const [mine, other] = socketPair(); mine.onClose(() => { closed = true; }); at.at.get(fpOf(office.me))!(other, from); return () => closed; };
  for (const [full, free] of [['near', 'meeting'], ['meeting', 'near']] as const) {
    const filled = Array.from({ length: KNOCKS }, () => silent(full));
    const more = silent(full);
    await at.settle();
    assert.deepEqual([filled.some((closed) => closed()), more()], [false, true], `${full} is full`);
    assert.equal(await laptopAt(full), false);
    assert.equal(await laptopAt(free), true, `over ${free} it comes in`);
    await at.pass(MINUTE);
  }
  assert.equal(a.seen.takes, 0);
});

test('new keys that a stolen device lets in are no new beginning', async (t) => {
  const { office, laptop, phone } = await people(t, ['office'], ['laptop', 'office'], ['phone', 'office']) as Record<'office' | 'laptop' | 'phone', Pc>;
  const at = net();
  const [a, b] = [site(t, at, office), site(t, at, laptop)];
  a.links.reach(); b.links.reach();
  await at.pass(3 * MINUTE);
  const his: Stolen[] = [];
  for (let i = 0; i < 8; i++) { const one = await pc(t, `new-${i}`); assert.equal(await joins(one, phone), 'in'); his.push(new Stolen(at, one)); }
  (await new Stolen(at, phone).open(office))!.channel.send(his[0]!.says(list(phone)));
  await at.pass(2_000);
  assert.ok(his.every((one) => has(office, one.pc)));
  const checked = office.speaker.looks;
  const tries = async (ms: number) => {
    for (const end = at.time.at + ms; at.time.at < end; await at.pass(MINUTE / 2)) for (const one of his) (await one.open(office))?.channel.send(one.says(one.wrong()));
    return office.speaker.looks - checked;
  };
  // One first list each. After it all of them have only what the account they share gives back, however many they are; the last
  // one it let in may owe a list, and so may one that came in beside it.
  const [soon, back] = [await tries(10 * MINUTE), 10 * MINUTE / BACK_MS];
  assert.ok(soon <= (his.length + 2) * WRONG + back, `${soon} checked in ten minutes`);
  // And the wait of each doubles: in an hour none has more than six lists after its first.
  const hour = await tries(50 * MINUTE);
  assert.ok(hour <= his.length * WRONG * 7, `${hour} checked in an hour`);
  assert.ok(a.links.online(laptop.me), 'the laptop never noticed');
  removes(laptop, phone.me, his.map(({ pc: one }) => one.me));
  b.links.tell();
  await at.pass(5_000);
  assert.ok(!has(office, phone) && his.every((one) => !has(office, one.pc)), 'Remove ends all of them');
});

for (const who of ['this device opens the line', 'the other one opens it'] as const) test(`a removal lifts the wait: the device that was shut out for an hour hears it within minutes, ${who}`, async (t) => {
  const { office, phone } = await people(t, ['office'], ['phone', 'office']) as Record<'office' | 'phone', Pc>;
  const at = net();
  const a = site(t, at, office);
  a.links.reach();
  const thief = new Stolen(at, phone);
  for (let i = 0; i < 9; i++) {
    let line = await thief.open(office);
    while (!line) { await at.pass(MINUTE); line = await thief.open(office); }
    line.channel.send(thief.says(thief.wrong()));
    await at.pass(1_000);
  }
  await at.pass(5 * MINUTE);
  assert.equal(await thief.open(office), undefined, 'it is in the middle of an hour');
  const honest = site(t, at, phone); // answers, and opens nothing by itself
  if (who === 'the other one opens it') { at.at.delete(fpOf(phone.me)); honest.links.reach(); }
  removes(office, phone.me);
  a.links.tell();
  await at.pass(3 * MINUTE);
  assert.equal(phone.is, 'out');
  assert.ok(3 * MINUTE < LONGEST_MS);
});

test('a removed device that was off for months hears it, also through one that has a longer list than it knows', async (t) => {
  const { office, laptop, phone } = await people(t, ['office'], ['laptop', 'office'], ['phone', 'office']) as Record<'office' | 'laptop' | 'phone', Pc>;
  const at = net();
  at.time.at += 90 * 24 * 60 * MINUTE;
  // Meanwhile: the laptop let in a tablet, and that one removed the phone.
  const tablet = await pc(t, 'tablet');
  assert.equal(await joins(tablet, laptop), 'in');
  office.speaker.take(laptop.me, list(laptop));
  tablet.speaker.take(laptop.me, list(laptop));
  laptop.speaker.take(office.me, list(office));
  tablet.speaker.take(laptop.me, list(laptop));
  removes(tablet, phone.me);
  laptop.speaker.take(tablet.me, list(tablet));
  office.speaker.take(laptop.me, list(laptop));
  assert.ok(!has(office, phone));
  const [a, p] = [site(t, at, office), site(t, at, phone)];
  a.links.reach(); p.links.reach();
  await at.pass(3 * MINUTE);
  assert.equal(phone.is, 'out', 'the phone knew nothing of the tablet');
  assert.ok(a.notes.read().told[phone.me]);
  assert.deepEqual(a.links.pins().map(({ pub }) => pub).includes(phone.me), false, 'nobody has to tell it again');
});

/** The office removes the phone and never answers its last word. The phone has a line to the laptop as well. */
async function unanswered(t: TestContext) {
  const { office, laptop, phone } = await people(t, ['office'], ['laptop', 'office'], ['phone', 'office']) as Record<'office' | 'laptop' | 'phone', Pc>;
  laptop.speaker.take(office.me, list(office)); // it knows the phone, or it would give it no line
  const at = net();
  const [b, p] = [site(t, at, laptop), site(t, at, phone)];
  b.links.reach(); p.links.reach();
  await at.pass(MINUTE);
  assert.ok(p.links.online(laptop.me));
  const remover = new Stolen(at, office);
  const line = await remover.open(phone);
  assert.ok(line);
  await at.pass(MINUTE);
  removes(office, phone.me);
  const given = office.speaker.give(phone.me);
  assert.ok(given && 'notice' in given);
  const says = { t: 'notice', v: 1, notice: given.notice };
  line.channel.send(says);
  await at.pass(1_000);
  assert.deepEqual([phone.is, line.heard.at(-1)?.t], ['out', 'heard']);
  return { at, office, laptop, phone, p, remover, line, says };
}

test('the line with a removed device\'s last word stands until the other side closes it, for ten seconds at most', async (t) => {
  const { at, laptop, office, p, remover, line } = await unanswered(t);
  assert.deepEqual([line.closed(), p.links.online(laptop.me), p.seen.ends], [false, false, 0], 'that one line stands, every other one ended at once');
  assert.deepEqual([p.links.pins().map(({ pub }) => pub), p.links.known()], [[office.me], []], 'the way to it stays, and it looks for nobody');
  assert.equal(await remover.open(p.pc), undefined, 'no other line');
  await at.pass(LAST_MS - 2_000);
  assert.deepEqual([line.closed(), p.seen.ends], [false, 0]);
  await at.pass(3_000);
  assert.deepEqual([line.closed(), p.seen.ends, p.links.pins()], [true, 1, []]);
  await at.pass(5 * MINUTE);
  assert.equal(p.seen.ends, 1, 'once');

  const other = await unanswered(t);
  other.line.channel.close();
  await other.at.settle();
  assert.equal(other.p.seen.ends, 1, 'closed by the other side: done at once');
});

test('a removed device says nothing after its last word, and nothing it hears then counts', async (t) => {
  const { at, laptop, office, phone, p, remover, line, says } = await unanswered(t);
  const [said, held, { takes, gives }] = [line.heard.length, JSON.stringify(list(phone)), p.seen];
  assert.equal(await joins(await pc(t, 'tablet'), laptop), 'in');
  for (const message of [remover.says(list(laptop)), { t: 'have', v: 1, h: 'other' }, says, { t: 'heard', v: 1 }]) line.channel.send(message);
  p.links.tell(); p.links.reach(); p.links.wake();
  await at.pass(LAST_MS - 2_000);
  assert.deepEqual([line.heard.length - said, line.closed()], [0, false]);
  assert.deepEqual([JSON.stringify(list(phone)), p.seen.takes - takes, p.seen.gives - gives, office.speaker.trusts(phone.me)], [held, 0, 0, false]);
});

const pubs = ({ links }: Site): string[] => links.pins().map(({ pub }) => pub);

/** The laptop left while no other device was there, and says so to the office on a new line. It never heard of the tablet, which the
 *  office holds, so their lists stay different ones. */
async function leaves(t: TestContext) {
  const { office, laptop, tablet } = await people(t, ['office'], ['laptop', 'office'], ['tablet', 'office']) as Record<'office' | 'laptop' | 'tablet', Pc>;
  const at = net();
  const [a, c] = [site(t, at, office), site(t, at, tablet)];
  a.links.reach(); c.links.reach();
  await at.pass(MINUTE);
  assert.ok(a.links.online(tablet.me));
  laptop.speaker.leave();
  const given = laptop.speaker.give(office.me);
  assert.ok(given && 'list' in given);
  const one = new Stolen(at, laptop);
  const line = (await one.open(office))!;
  line.channel.send(one.says(given.list));
  await at.pass(1_000);
  return { at, office, laptop, tablet, a, c, one, line };
}

test('a device that left hears that this is known, whatever else the other one holds; that line stands until it closes it, for ten seconds at most', async (t) => {
  const { at, office, laptop, tablet, a, one, line } = await leaves(t);
  assert.deepEqual(line.heard.map(({ t: kind, left }) => [kind, left]), [['list', undefined], ['have', true]]);
  assert.ok(!has(office, laptop) && !has(tablet, laptop));
  assert.deepEqual([line.closed(), pubs(a), a.links.known()], [false, [tablet.me, laptop.me], [fpOf(tablet.me)]], 'the way to it stays, and nobody looks for it');
  assert.equal(await one.open(office), undefined, 'no other line');
  const { others } = a.seen;
  await at.pass(LAST_MS - 2_000);
  assert.deepEqual([line.closed(), a.seen.others - others], [false, 0]);
  await at.pass(3_000);
  assert.deepEqual([line.closed(), a.seen.others - others, pubs(a)], [true, 1, [tablet.me]]);

  const other = await leaves(t);
  const before = other.a.seen.others;
  other.line.channel.close();
  await other.at.settle();
  assert.deepEqual([other.a.links.online(other.laptop.me), other.a.seen.others - before, pubs(other.a)], [false, 1, [other.tablet.me]], 'closed by the other side: done at once');
});

test('after that word nothing more is told on the line of a device that left, and nothing it says counts', async (t) => {
  const { at, office, laptop, tablet, a, c, one, line } = await leaves(t);
  c.links.stop(); // nobody else tells the office a list
  await at.settle();
  assert.equal(await joins(await pc(t, 'phone'), tablet), 'in');
  const [said, held, { takes }] = [line.heard.length, JSON.stringify(list(office)), a.seen];
  a.links.tell(); a.links.reach(); a.links.wake();
  for (const message of [one.says(list(tablet)), { t: 'have', v: 1, h: 'other' }, { t: 'have', v: 1, h: 'other', left: true }, { t: 'heard', v: 1 }]) line.channel.send(message);
  await at.pass(LAST_MS - 2_000);
  assert.deepEqual([line.heard.length - said, line.closed(), a.seen.takes - takes, JSON.stringify(list(office)) === held], [0, false, 0, true]);
  assert.equal(a.notes.read().told[laptop.me], undefined);
});

test('a device that left hears it on the line it has also when another one brought the news', async (t) => {
  const { office, laptop, tablet } = await people(t, ['office'], ['laptop', 'office'], ['tablet', 'office']) as Record<'office' | 'laptop' | 'tablet', Pc>;
  const at = net();
  const [a, c] = [site(t, at, office), site(t, at, tablet)];
  a.links.reach(); c.links.reach();
  await at.pass(MINUTE);
  const line = (await new Stolen(at, laptop).open(office))!;
  laptop.speaker.leave();
  const given = laptop.speaker.give(office.me);
  assert.ok(given && 'list' in given);
  assert.equal(tablet.speaker.take(laptop.me, given.list)?.news, 1);
  c.links.tell();
  await at.pass(2_000);
  const { t: kind, left } = line.heard.at(-1)!;
  assert.deepEqual([has(office, laptop), kind, left, line.closed()], [false, 'have', true, false]);
});

test('the device that left notes who knows it, and closes that line itself', async (t) => {
  const { office, laptop, tablet } = await people(t, ['office'], ['laptop', 'office'], ['tablet', 'office']) as Record<'office' | 'laptop' | 'tablet', Pc>;
  const id = entryId(laptop.speaker.leave());
  const at = net();
  const [a, b] = [site(t, at, office), site(t, at, laptop)];
  b.notes.change((kept) => { kept.knows = { [id]: [], 'a removal it signed before': [] }; });
  a.links.reach(); b.links.reach();
  await at.pass(LAST_MS / 2);
  assert.ok(has(office, tablet) && !has(laptop, tablet), 'the office holds more, and a device that left takes no list');
  assert.deepEqual([{ ...b.notes.read().knows }, a.links.online(laptop.me), b.links.online(office.me), pubs(a), pubs(b)], [{ [id]: [office.me], 'a removal it signed before': [] }, false, false, [tablet.me], []]);
});

test('the device that left closes the line on the answer, without waiting for another turn or the other side', async (t) => {
  const { office, laptop } = await people(t, ['office'], ['laptop', 'office']) as Record<'office' | 'laptop', Pc>;
  const id = entryId(laptop.speaker.leave());
  const at = net();
  const b = site(t, at, laptop);
  b.notes.change((kept) => { kept.knows[id] = []; });
  const line = (await new Stolen(at, office).open(laptop))!;
  await at.pass(1_000); // after the pause for telling the list, the answer can have its turn at once
  line.channel.send({ t: 'have', v: 1, h: 'other', left: true });
  await at.settle();
  assert.deepEqual([b.notes.read().knows[id]?.includes(office.me), line.closed(), b.links.online(office.me)], [true, true, false]);
});

test('the mark says something to a device that left and to nobody else: one that is in tells its list again and notes nothing', async (t) => {
  const { office, laptop, tablet } = await people(t, ['office'], ['laptop', 'office'], ['tablet', 'office']) as Record<'office' | 'laptop' | 'tablet', Pc>;
  const at = net();
  const a = site(t, at, office);
  a.notes.change((kept) => { kept.knows.removal = []; });
  const line = (await new Stolen(at, laptop).open(office))!;
  removes(office, tablet.me); // nobody told it yet, so an answer with another digest makes the office tell
  line.channel.send({ t: 'have', v: 1, h: 'other', left: true });
  await at.pass(1_000);
  assert.deepEqual([line.heard.map(({ t: kind }) => kind), line.closed(), { ...a.notes.read().knows }], [['list', 'list'], false, { removal: [] }]);
});

test('the meeting server takes so many devices and no more: one that left has a place there only while one is free', async (t) => {
  const { office, laptop, a, line } = await leaves(t);
  const root = { pub: office.store.look().root! } as Key;
  const [first, join] = [key('first'), joinOf('first')];
  assert.equal(typeof office.speaker.letIn({ key: first.pub, join, sig: first.sign(joinText(root.pub, office.me, first.pub, join)) }), 'object');
  assert.deepEqual([pubs(a).length, pubs(a).at(-1)], [3, laptop.me]);
  assert.ok(office.speaker.take(first.pub, Array.from({ length: MOST - 2 }, (_, i) => add(root, first, key(`more ${i}`)))));
  assert.deepEqual([pubs(a).length, pubs(a).includes(laptop.me), line.closed()], [MOST, false, false]);
});

test('a list that cannot be told or written down now: the others hear theirs, and that one is there again', async (t) => {
  const { office, laptop, tablet } = await people(t, ['office'], ['laptop', 'office'], ['tablet', 'office']) as Record<'office' | 'laptop' | 'tablet', Pc>;
  const at = net();
  const [a, b, c] = [site(t, at, office), site(t, at, laptop), site(t, at, tablet)];
  for (const { links } of [a, b, c]) links.reach();
  await at.pass(3 * MINUTE);
  const [first, second] = [await pc(t, 'first'), await pc(t, 'second')];
  assert.equal(await joins(first, office), 'in');
  a.fails.give = laptop.me;
  a.links.tell();
  await at.pass(1_000);
  assert.deepEqual([has(tablet, first), a.links.online(laptop.me)], [true, false]);
  a.fails.give = undefined;
  await at.pass(5 * MINUTE);
  assert.ok(a.links.online(laptop.me) && has(laptop, first));

  // The disk of the laptop is full for half an hour: each of the two others gets a line once a minute, no more and no less, and
  // knocks a few times in between, which costs the laptop one signature each. With room on the disk it has everything soon.
  assert.equal(await joins(second, office), 'in');
  b.fails.take = true;
  a.links.tell();
  const { takes, signs } = b.seen;
  await at.pass(30 * MINUTE);
  assert.equal(has(laptop, second), false);
  assert.ok(b.seen.takes - takes <= 2 * 31, `${b.seen.takes - takes} lists in half an hour`);
  assert.ok(b.seen.signs - signs <= 2 * (30 + 5 * 30), `${b.seen.signs - signs} handshakes in half an hour`);
  b.fails.take = false;
  await at.pass(3 * MINUTE);
  assert.ok(has(laptop, second) && b.links.online(office.me) && b.links.online(tablet.me));
});

test('heavy messages cost more than light ones, and a list as long as they get is no trouble', async (t) => {
  const { office, phone } = await people(t, ['office'], ['phone', 'office']) as Record<'office' | 'phone', Pc>;
  const at = net();
  const a = site(t, at, office);
  const thief = new Stolen(at, phone);
  const line = (await thief.open(office))!;
  const long = { t: 'list', v: 1, list: list(phone), card: {}, cards: { x: 'x'.repeat(4 * HEAVY) }, agents: {} };
  line.channel.send(long);
  await at.pass(100);
  assert.equal(line.closed(), false);
  let sent = 1;
  for (; sent < 40 && !line.closed(); sent++) { line.channel.send({ t: 'later version', x: long.cards.x }); await at.pass(100); }
  assert.ok(sent <= CALM / 4, `${sent} of them`);
  assert.equal(a.links.online(phone.me), false);
  await at.pass(FIRST_MS + 10_000);
  assert.ok(await thief.open(office), 'and again after the short wait');
});

test('the clock was set back an hour: a device that lost its line is there again at once with a new one', async (t) => {
  const { office, laptop } = await people(t, ['office'], ['laptop', 'office']) as Record<'office' | 'laptop', Pc>;
  const [opens, other] = fpOf(office.me) < fpOf(laptop.me) ? [office, laptop] : [laptop, office];
  const at = net();
  const [a] = [site(t, at, opens), site(t, at, other)];
  a.links.reach();
  await at.pass(MINUTE);
  assert.ok(a.links.online(other.me));
  at.time.at -= 60 * MINUTE;
  const line = await new Stolen(at, other).open(opens);
  assert.ok(line && a.links.online(other.me), 'the line opened here is a minute old, whatever the clock says');
});

test('stopped: no line stays and none comes', async (t) => {
  const { office, laptop } = await people(t, ['office'], ['laptop', 'office']) as Record<'office' | 'laptop', Pc>;
  const at = net();
  const [a, b] = [site(t, at, office), site(t, at, laptop)];
  a.links.reach(); b.links.reach();
  await at.pass(MINUTE);
  a.links.stop();
  a.links.tell(); a.links.wake();
  const before = a.seen.looks;
  await at.pass(10 * MINUTE);
  assert.deepEqual([a.links.online(laptop.me), b.links.online(office.me), a.seen.looks - before], [false, false, 0]);
});

/** The far end of a dial that comes to nothing: it counts, and hangs up at the first word, because before that nobody listens for its end. */
const hangsUp = (count: () => void) => (wire: SocketLike): void => { count(); wire.onMessage(() => wire.close()); };

/** A new place in the own network (`found`). Three devices of one person had their lines; then two went off, nine and a half minutes
 *  ago, so the rests of the third are the longest there are and end in half a minute. It is the first by fingerprint, or the last.
 *  `since`: the seconds from then on at which that device was dialled. */
async function moving(t: TestContext, which: 'first' | 'last' = 'first') {
  const at = net();
  const all = Object.values(await people(t, ['office'], ['laptop', 'office'], ['tablet', 'office']));
  all.sort((a, b) => (fpOf(a.me) < fpOf(b.me) ? -1 : 1) * (which === 'first' ? 1 : -1));
  const [me, ...others] = all.map((one) => site(t, at, one)) as [Site, Site, Site];
  for (const { links } of [me, ...others]) links.reach();
  await at.pass(3 * MINUTE);
  const off = (one: Site) => {
    const fp = fpOf(one.pc.me);
    const dials: number[] = [];
    const counts = hangsUp(() => dials.push(at.time.at));
    at.at.set(fp, counts);
    return { fp, one, counts, since: (from: number) => dials.filter((when) => when >= from).map((when) => Math.round((when - from) / 1_000)) };
  };
  const [one, other] = others.map(off) as [ReturnType<typeof off>, ReturnType<typeof off>];
  for (const { links } of others) { assert.ok(links.online(me.pc.me)); links.stop(); }
  await at.pass(9.5 * MINUTE);
  return { at, links: me.links, one, other };
}

test('a device with a new place is dialled at once out of a long rest; the others keep their rest and how long it is', async (t) => {
  const { at, links, one, other } = await moving(t);
  const from = at.time.at;
  links.found(one.fp);
  await at.pass(2 * MINUTE);
  assert.deepEqual([one.since(from), other.since(from)], [[0, 2, 6, 14, 30, 62], [32, 92]]);
});

test('the device with the larger fingerprint leaves the other one its two seconds after a new place too', async (t) => {
  const { at, links, one, other } = await moving(t, 'last');
  const from = at.time.at;
  links.found(one.fp);
  await at.pass(MINUTE);
  assert.deepEqual([one.since(from), other.since(from)], [[2, 6, 14, 30], [32]]);
});

test('a hundred new places of one device in a minute: three wake it at once, then its rests go on, and one comes back each minute', async (t) => {
  const { at, links, one, other } = await moving(t);
  const from = at.time.at;
  for (let n = 0; n < 100; n++) { links.found(one.fp); await at.pass(MINUTE / 100); }
  // The third wakes it after 1.2 seconds; after that its own rests of 2, 4, 8 and 16 seconds, as after any try that failed.
  assert.deepEqual([one.since(from), other.since(from)], [[0, 1, 1, 3, 7, 15, 31], [32]]);
  await at.pass(PLACE_MS / 60);
  const later = at.time.at;
  links.found(one.fp);
  await at.pass(500);
  links.found(one.fp);
  await at.pass(500);
  assert.deepEqual([one.since(later), other.since(later)], [[0], []]);
});

test('one device used up its account: the new place of another one wakes that one at once', async (t) => {
  const { at, links, one, other } = await moving(t);
  for (let n = 0; n < 10 * PLACES; n++) links.found(one.fp);
  await at.pass(5_000);
  const from = at.time.at;
  links.found(one.fp);
  links.found(other.fp);
  await at.pass(1_000);
  assert.deepEqual([one.since(from), other.since(from)], [[1], [0]]);
});

test('many new places in one moment, while something else has its turn: that device is dialled now and not after a rest', async (t) => {
  const { at, links, one } = await moving(t);
  const from = at.time.at;
  links.reach();
  for (let n = 0; n < 10 * PLACES; n++) links.found(one.fp);
  await at.pass(3_000);
  assert.deepEqual(one.since(from), [0, 2]);
});

test('nothing left in the account and no rest running, because there was no way at all: a rest begins, and the kept place gets its try', async (t) => {
  const { at, links, one } = await moving(t);
  at.at.delete(one.fp);
  await at.pass(2 * MINUTE);
  for (let n = 0; n < PLACES; n++) { links.found(one.fp); await at.pass(100); }
  const from = at.time.at;
  await at.pass(10_000);
  at.at.set(one.fp, one.counts);
  await at.pass(10_000);
  assert.deepEqual(one.since(from), []);
  const later = at.time.at;
  links.found(one.fp);
  await at.pass(10_000);
  assert.deepEqual(one.since(later), [2, 6]);
});

test('a new place counts while the line stands as well, and the line stays', async (t) => {
  const at = net();
  const [a, b] = Object.values(await people(t, ['office'], ['laptop', 'office'])).sort((one, other) => (fpOf(one.me) < fpOf(other.me) ? -1 : 1)) as [Pc, Pc];
  const [me, one] = [site(t, at, a), site(t, at, b)];
  me.links.reach();
  await at.pass(5_000);
  const { signs } = me.seen;
  for (let n = 0; n < 10 * PLACES; n++) me.links.found(fpOf(b.me));
  await at.pass(5_000);
  assert.deepEqual([me.links.online(b.me), one.links.online(a.me), me.seen.signs - signs], [true, true, 0]);
  const dials: number[] = [];
  at.at.set(fpOf(b.me), hangsUp(() => dials.push(at.time.at)));
  one.links.stop();
  await at.pass(100);
  const from = at.time.at;
  me.links.found(fpOf(b.me));
  await at.pass(5_000);
  assert.deepEqual(dials.map((when) => Math.round((when - from) / 1_000)), [2]);
});

test('waking all ends every rest as before and draws from no account; a place of nobody in the list does nothing', async (t) => {
  const { at, links, one, other } = await moving(t);
  links.found('f'.repeat(64));
  for (let n = 0; n < 10 * PLACES; n++) { links.wake(); await at.pass(100); }
  await at.pass(3_000);
  const from = at.time.at;
  for (let n = 0; n < PLACES; n++) { links.found(one.fp); await at.pass(1_000); }
  assert.deepEqual([one.since(from), other.since(from)], [[0, 1, 2], [3]]);
  links.found(one.fp);
  await at.pass(500);
  const later = at.time.at;
  links.wake();
  await at.pass(1_000);
  assert.deepEqual([one.since(later), other.since(later)], [[0], [0]]);
  links.stop();
  links.found(one.fp);
  await at.pass(MINUTE);
  assert.deepEqual([one.since(later), other.since(later)], [[0], [0]]);
});

test('a new place never shortens the wait of a device that made too much work', async (t) => {
  const { office, laptop } = await people(t, ['office'], ['laptop', 'office']) as Record<'office' | 'laptop', Pc>;
  const at = net();
  const me = site(t, at, office);
  const one = new Stolen(at, laptop);
  const dials: number[] = [];
  at.at.set(fpOf(laptop.me), hangsUp(() => dials.push(at.time.at)));
  const from = at.time.at;
  const line = (await one.open(office))!;
  for (let n = 0; n < 5 && !line.closed(); n++) { line.channel.send(one.says(one.wrong())); await at.pass(1_000); }
  assert.ok(line.closed());
  for (let n = 0; n < PLACES; n++) { me.links.found(fpOf(laptop.me)); await at.pass(10_000); }
  assert.deepEqual(dials, []);
  await at.pass(5 * MINUTE);
  assert.ok(dials[0]! - from >= FIRST_MS);
});

test('a device that left waits up to an hour between tries; a refusal is no answer and a wake or a new place ends the rest', async (t) => {
  const at = net();
  const pair = Object.values(await people(t, ['office'], ['laptop', 'office']));
  const [me, peer] = pair.sort((a, b) => (fpOf(a.me) < fpOf(b.me) ? -1 : 1)) as [Pc, Pc];
  const id = entryId(me.speaker.leave());
  const { links, notes } = site(t, at, me);
  notes.change(({ knows }) => { knows[id] = []; });
  const fp = fpOf(peer.me);
  const dials: number[] = [];
  at.at.set(fp, (wire) => {
    dials.push((at.time.at - BEGIN) / 1_000);
    wire.onMessage(() => wire.close(4003));
  });
  links.reach();
  await at.pass(11_500_000);
  assert.deepEqual(dials, [0, 2, 6, 14, 30, 62, 126, 254, 510, 1_022, 2_046, 4_094, 7_694, 11_294]);
  assert.deepEqual(notes.read().knows[id], []);
  links.wake();
  await at.pass(4_300_000);
  assert.deepEqual(dials.slice(-2), [13_546, 15_594]);
  links.found(fp);
  await at.pass(6_000);
  assert.deepEqual(dials.slice(-3), [15_800, 15_802, 15_806]);
});

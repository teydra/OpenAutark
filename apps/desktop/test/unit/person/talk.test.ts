// What goes over the lines between a person's own devices beside the list (person/talk.ts): messages of further kinds, asks with
// their answers and the round for news. The lines are the real ones, what comes over them the test says itself. Each test holds one
// rule: who is told something and who is heard, which answer counts, and that no handler holds up a line or ends it.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SecureChannel } from '../../../src/runtime/devices/channel.ts';
import { fromB64url } from '../../../src/runtime/devices/keys.ts';
import { digestOf, Line, MAX_ID, type LineDeps } from '../../../src/runtime/person/line.ts';
import { BACK_MS, HEAVY } from '../../../src/runtime/person/patience.ts';
import { AT_WORK, HELD_MS, Kinds, LARGEST, Talk, type News, type TalkDeps } from '../../../src/runtime/person/talk.ts';
import type { Entries } from '../../../src/shared/person/index.ts';
import { BEGIN } from './pcs.ts';
import { fakeTimers } from './timers.ts';

interface Message { t: string; id?: string; n?: string; h?: string; b?: unknown; no?: string }

const keyOf = (n: number): string => Buffer.alloc(32, n).toString('base64url');
const [B, C, D] = [keyOf(1), keyOf(2), keyOf(3)];
/** The list this device holds, and its digest: the other ones hold the same. */
const HELD: Entries = [{ t: 'open', root: keyOf(9), key: keyOf(8), yes: '', sig: '' }];
const SAME = digestOf(HELD);
const LIST = { t: 'list', v: 1, list: [], card: { name: 'Laptop', kind: 'pc' }, cards: {}, agents: {} };
const settle = async (): Promise<void> => { for (let i = 0; i < 4; i++) await new Promise((resolve) => { setImmediate(resolve); }); };

/** This device and the other ones that are in. */
function here(...others: string[]) {
  const time = fakeTimers(BEGIN);
  const clock = { now: time.now } as TalkDeps['clock'];
  const kinds = new Kinds();
  const out = new Set<string>();
  const lines = new Map<string, Line>();
  const dialled: string[][] = [];
  const talk = new Talk({ kinds, clock, timers: time.timers, line: (key) => lines.get(key), others: () => others.filter((key) => !out.has(key)), dial: (keys) => { dialled.push(keys); } });
  /** A line to that device: what goes out on it, and what the device says. */
  const open = (key: string) => {
    const sent: Message[] = [];
    let hear: (message: unknown) => void = () => undefined;
    let closed = false;
    const channel = { peerPub: fromB64url(key), onMessage: (next: typeof hear) => { hear = next; }, onClose: () => undefined, send: (message: Message) => { sent.push(message); }, close: () => { closed = true; } } as unknown as SecureChannel;
    const line = new Line(channel, {
      store: { look: () => ({ is: 'in', list: HELD }) }, clock, card: () => ({ name: 'Office', kind: 'pc' }), changed: () => undefined, noted: () => undefined, further: talk,
      notes: { read: () => ({ cards: {}, agents: {}, heard: {}, knows: {}, told: {} }), change: () => false },
      speaker: { give: () => out.has(key) ? undefined : { list: HELD }, take: () => ({ news: 0, refused: 0, useless: 0 }), hear: () => ({ news: 0, useless: 0 }), trusts: (one: string) => !out.has(one) },
    } as unknown as LineDeps, { may: () => true, spend: () => true }, (work) => work());
    lines.set(key, line);
    talk.opened(line);
    return { line, sent, says: (message: object) => hear(JSON.parse(JSON.stringify(message))), closed: () => closed, ends: () => { lines.delete(key); talk.ended(line); } };
  };
  return { time, kinds, out, dialled, talk, open };
}

/** What a promise gave so far. */
function sofar<T>(promise: Promise<T>): { now?: T } {
  const got: { now?: T } = {};
  void promise.then((value) => { got.now = value; });
  return got;
}
/** A handler that ends when the test lets it, one ask after the other. */
function gates() {
  const open: ((body: unknown) => void)[] = [];
  return { open, handler: () => new Promise((resolve) => { open.push(resolve); }) };
}
const answers = (sent: Message[]) => sent.filter(({ t }) => t === 'answer').map(({ id, b, no }) => no === undefined ? [id, b] : [id, { no }]);
const BAD = { code: 'bad_request' };

test('the challenge is made only after both introductions, stays on one line and changes with the next', async () => {
  const { open, kinds } = here(B);
  const a = open(B);
  assert.equal(a.line.companyNonce(), undefined);
  a.line.tell();
  assert.equal(a.line.companyNonce(), undefined);
  a.says({ t: 'have', v: 1, h: SAME });
  const challenge = a.line.companyNonce();
  assert.equal(challenge?.length, 22);
  assert.equal(a.line.companyNonce(), challenge);
  let deliveries = 0;
  kinds.on('companies', () => { deliveries++; });
  a.says({ t: 'companies', v: 1, b: {} });
  a.ends();
  const b = open(B);
  b.line.tell();
  b.says(LIST);
  await settle();
  assert.equal(deliveries, 0, 'a message still waiting on the old line cannot introduce the new one');
  assert.equal(b.line.companyNonce()?.length, 22);
  assert.notEqual(b.line.companyNonce(), challenge);
  b.line.close();
  assert.equal(b.line.companyNonce(), undefined);
});

test('the words of the line itself are no kind for a caller, and a kind has one handler', async () => {
  const { kinds, talk, open } = here(B);
  const b = open(B);
  const odd = ['', ' plan', 'plan ', 'plan/x', 'plan..x', 'plan.', '.plan', '9plan', 'plän', '__proto__', 'x'.repeat(41), undefined, null, 7];
  for (const kind of ['list', 'have', 'notice', 'heard', 'ping', 'pong', 'answer', 'Ping', 'LIST', ...odd] as string[]) {
    assert.throws(() => kinds.on(kind, () => 1), BAD, `on ${kind}`);
    assert.throws(() => talk.send(B, kind, 1), BAD, `send ${kind}`);
    assert.throws(() => talk.ask(B, kind, 1, 1_000), BAD, `ask ${kind}`);
  }
  assert.deepEqual(b.sent, []);
  const end = kinds.on('plan.read', () => 'first');
  assert.throws(() => kinds.on('plan.read', () => 'other'), { code: 'conflict' });
  end();
  kinds.on('plan.read', () => 'second');
  end(); // it takes away only its own
  b.says({ t: 'plan.read', v: 1, id: 'a', b: 0 });
  await settle();
  assert.deepEqual(answers(b.sent), [['a', 'second']]);
});

test('a device that is out is told nothing, also on a line that still stands', async () => {
  const { talk, out, open } = here(B, C);
  const [b, c] = [open(B), open(C)];
  assert.equal(talk.send(B, 'plan.news', 1), true);
  out.add(B);
  assert.equal(talk.send(B, 'plan.news', 2), false);
  assert.deepEqual(await talk.ask(B, 'plan.read', 3, 1_000), { no: 'away' });
  assert.deepEqual([b.sent.map(({ b: body }) => body), talk.send(C, 'plan.news', 4), c.sent.length], [[1], true, 1]);
});

test('what a device says that is out reaches no handler, and its answer counts for nothing', async () => {
  const { time, kinds, talk, out, open } = here(B, C);
  const [b, c] = [open(B), open(C)];
  const told: unknown[] = [];
  kinds.on('plan.news', ({ from, body }) => { told.push([from, body]); });
  const asked = sofar(talk.ask(B, 'plan.read', 0, 10_000));
  b.says({ t: 'plan.news', v: 1, b: 'in' });
  out.add(B);
  b.says({ t: 'plan.news', v: 1, b: 'out' });
  b.says({ t: 'plan.news', v: 1, id: 'a', b: 'out' });
  b.says({ t: 'answer', v: 1, id: b.sent[0]!.id, b: 'out' });
  c.says({ t: 'plan.news', v: 1, b: 'in' });
  await settle();
  assert.deepEqual([told, asked.now, b.sent.length], [[[B, 'in'], [C, 'in']], undefined, 1]);
  time.run(10_000);
  await settle();
  assert.deepEqual(asked.now, { no: 'silent' });
});

test('a device that goes out while its ask is dealt with hears no answer', async () => {
  const { kinds, out, open } = here(B, C);
  const [b, c] = [open(B), open(C)];
  const { open: gate, handler } = gates();
  kinds.on('plan.read', handler);
  for (const one of [b, c]) one.says({ t: 'plan.read', v: 1, id: 'a', b: 0 });
  await settle();
  out.add(B);
  for (const end of gate) end('the plan');
  await settle();
  assert.deepEqual([gate.length, answers(b.sent), answers(c.sent)], [2, [], [['a', 'the plan']]]);
});

test('after the last word on a line nothing goes and nothing counts, also no answer', async () => {
  const { time, kinds, talk, open } = here(B);
  const b = open(B);
  const { open: gate, handler } = gates();
  let news = 0;
  kinds.on('plan.read', handler);
  kinds.on('plan.news', () => { news++; });
  b.says({ t: 'plan.read', v: 1, id: 'a', b: 0 });
  const asked = sofar(talk.ask(B, 'plan.read', 0, 1_000));
  await settle();
  const before = b.sent.length;
  b.line.last = true;
  gate[0]!('the plan');
  b.says({ t: 'plan.news', v: 1, b: 0 });
  b.says({ t: 'answer', v: 1, id: b.sent[0]!.id, b: 'late' });
  await settle();
  assert.deepEqual([b.sent.length - before, talk.send(B, 'plan.news', 0), news, asked.now], [0, false, 0, undefined]);
  assert.deepEqual(await talk.ask(B, 'plan.read', 0, 1_000), { no: 'away' });
  time.run(1_000);
  await settle();
  assert.deepEqual(asked.now, { no: 'silent' });
});

test('an answer counts from the device that was asked, on the line of the ask, for an ask that runs, and once', async () => {
  const { talk, open } = here(B, C);
  const [b, c] = [open(B), open(C)];
  const first = sofar(talk.ask(B, 'plan.read', 0, 10_000));
  const { id } = b.sent[0]!;
  assert.ok(id);
  const other = open(B);
  c.says({ t: 'answer', v: 1, id, b: 'another device' });
  other.says({ t: 'answer', v: 1, id, b: 'another line' });
  for (const odd of [`${id}x`, '', undefined, [id], { id }, 7]) b.says({ t: 'answer', v: 1, id: odd, b: 'another id' });
  await settle();
  assert.equal(first.now, undefined);
  b.says({ t: 'answer', v: 1, id, b: 'right' });
  b.says({ t: 'answer', v: 1, id, b: 'twice' });
  await settle();
  assert.deepEqual(first.now, { body: 'right' });
  const second = sofar(talk.ask(B, 'plan.read', 0, 10_000));
  assert.notEqual(other.sent[0]!.id, id);
  other.says({ t: 'answer', v: 1, id, b: 'the last one' });
  await settle();
  assert.equal(second.now, undefined);
});

test('why there is no answer: the words of the other side, and nothing it could make up', async () => {
  const { talk, open } = here(B);
  const b = open(B);
  for (const [no, means] of [['busy', 'busy'], ['unknown', 'unknown'], ['failed', 'failed'], ['away', 'failed'], ['silent', 'failed'], [{ x: 1 }, 'failed'], [null, 'failed']] as const) {
    const asked = talk.ask(B, 'plan.read', 0, 10_000);
    b.says({ t: 'answer', v: 1, id: b.sent.at(-1)!.id, no, b: 'beside it' });
    assert.deepEqual(await asked, { no: means });
  }
});

test('an ask ends with its line, with its time and with the app, and leaves no timer behind', async () => {
  const { time, talk, open } = here(B, C);
  assert.deepEqual(await talk.ask(B, 'plan.read', 0, 10_000), { no: 'away' });
  const [b, c] = [open(B), open(C)];
  const [byLine, stays] = [sofar(talk.ask(B, 'plan.read', 0, 10_000)), sofar(talk.ask(C, 'plan.read', 0, 10_000))];
  b.ends();
  await settle();
  assert.deepEqual([byLine.now, stays.now, time.waiting()], [{ no: 'silent' }, undefined, 1]);
  time.run(9_999);
  await settle();
  assert.equal(stays.now, undefined);
  time.run(1);
  await settle();
  assert.deepEqual([stays.now, time.waiting()], [{ no: 'silent' }, 0]);
  const byEnd = talk.ask(C, 'plan.read', 0, 10_000);
  talk.stop();
  assert.deepEqual([await byEnd, time.waiting()], [{ no: 'silent' }, 0]);
  const before = c.sent.length;
  assert.deepEqual([await talk.ask(C, 'plan.read', 0, 10_000), c.sent.length], [{ no: 'away' }, before]);
});

test('a handler begins after the turn of the line, and whatever it does, the line stays and the next one is dealt with', async () => {
  const { kinds, open } = here(B);
  const b = open(B);
  const order: string[] = [];
  kinds.on('plan.begin', () => { order.push('handler'); });
  kinds.on('plan.throws', () => { throw new Error('no'); });
  kinds.on('plan.rejects', () => Promise.reject(new Error('no')));
  kinds.on('plan.never', () => new Promise(() => undefined));
  kinds.on('plan.read', async ({ from, body, ask }) => ({ from, body, ask }));
  b.says({ t: 'plan.begin', v: 1, b: 0 });
  order.push('turn');
  for (const kind of ['plan.throws', 'plan.rejects', 'plan.never']) { b.says({ t: kind, v: 1, b: 0 }); b.says({ t: kind, v: 1, id: kind, b: 0 }); }
  b.says({ t: 'plan.nobody', v: 1, b: 0 });
  b.says({ t: 'plan.nobody', v: 1, id: 'nobody', b: 0 });
  await settle();
  b.says({ t: 'plan.read', v: 1, id: 'read', b: 5 });
  await settle();
  assert.deepEqual(order, ['turn', 'handler']);
  assert.deepEqual(Object.fromEntries(answers(b.sent)), { 'plan.throws': { no: 'failed' }, 'plan.rejects': { no: 'failed' }, nobody: { no: 'unknown' }, read: { from: B, body: 5, ask: true } });
  assert.equal(b.closed(), false);
});

test('of one device three asks run at once: the next one hears that there is no room, and other devices have their own', async () => {
  const { kinds, open } = here(B, C);
  const [b, c] = [open(B), open(C)];
  const { open: gate, handler } = gates();
  kinds.on('plan.read', handler);
  const asks = (one: typeof b, id: unknown) => one.says({ t: 'plan.read', v: 1, id, b: 0 });
  for (let i = 0; i < AT_WORK; i++) asks(b, `b${i}`);
  asks(b, 'b0'); // the same ask twice is one
  asks(b, 'more');
  asks(c, 'c0');
  await settle();
  assert.deepEqual([gate.length, answers(b.sent), answers(c.sent)], [AT_WORK + 1, [['more', { no: 'busy' }]], []]);
  gate[1]!('done');
  await settle();
  asks(b, 'after');
  await settle();
  assert.deepEqual([gate.length, answers(b.sent).at(-1)], [AT_WORK + 2, ['b1', 'done']]);
  const long = 'x'.repeat(MAX_ID + 1);
  for (const odd of [long, 7, null, ['a']]) asks(c, odd);
  await settle();
  assert.deepEqual([gate.length, answers(c.sent)], [AT_WORK + 2, []]);
  asks(c, long.slice(1));
  await settle();
  assert.equal(gate.length, AT_WORK + 3);
});

test('here three asks to one device wait at once: the next one does not go out', async () => {
  const { talk, open } = here(B, C);
  const [b, c] = [open(B), open(C)];
  const waiting = Array.from({ length: AT_WORK }, () => sofar(talk.ask(B, 'plan.read', 0, 10_000)));
  assert.deepEqual([await talk.ask(B, 'plan.read', 0, 10_000), b.sent.length], [{ no: 'busy' }, AT_WORK]);
  void talk.ask(C, 'plan.read', 0, 10_000);
  assert.equal(c.sent.length, 1);
  b.says({ t: 'answer', v: 1, id: b.sent[1]!.id, b: 1 });
  await settle();
  assert.deepEqual(waiting.map(({ now }) => now), [undefined, { body: 1 }, undefined]);
  void talk.ask(B, 'plan.read', 0, 10_000);
  assert.equal(b.sent.length, AT_WORK + 1);
});

test('a body that does not fit into one message is refused before anything goes, and as an answer it is none', async () => {
  const { kinds, talk, open } = here(B);
  const b = open(B);
  const fits = 'x'.repeat(LARGEST - 2); // its two quotes
  const kind = 'k'.repeat(40);
  for (const large of [`${fits}x`, 'ä'.repeat(LARGEST / 2)]) {
    assert.throws(() => talk.send(B, kind, large), BAD);
    assert.throws(() => talk.ask(B, kind, large, 1_000), BAD);
  }
  assert.deepEqual(b.sent, []);
  void talk.ask(B, kind, fits, 1_000);
  assert.ok(Buffer.byteLength(JSON.stringify(b.sent[0])) < HEAVY, 'it costs one');
  const circle: { self?: unknown } = {};
  circle.self = circle;
  const given: Record<string, unknown> = { large: `${fits}x`, circle, fits, nothing: undefined };
  kinds.on('plan.read', ({ body }) => given[body as string]);
  for (const id of Object.keys(given)) b.says({ t: 'plan.read', v: 1, id, b: id });
  await settle();
  assert.deepEqual(answers(b.sent).slice(0, 2), [['nothing', { no: 'busy' }], ['large', { no: 'failed' }]]);
  assert.deepEqual(answers(b.sent).slice(2).map(([id, what]) => [id, what === fits ? 'it' : what]), [['circle', { no: 'failed' }], ['fits', 'it']]);
  b.says({ t: 'plan.read', v: 1, id: 'nothing', b: 'nothing' });
  await settle();
  assert.deepEqual(answers(b.sent).at(-1), ['nothing', undefined]);
});

test('this side sends no faster than the other one takes, and always keeps room for answers', async () => {
  const { time, kinds, talk, open } = here(B, C);
  const [b, c] = [open(B), open(C)];
  const send = (): boolean => talk.send(B, 'plan.news', 0);
  assert.deepEqual([send(), send(), send(), talk.send(C, 'plan.news', 0)], [true, true, false, true]);
  let went = 2;
  let last = 0;
  for (const begin = time.at; time.at < begin + 9_000; time.run(250)) if (send()) { went++; last = time.at - begin; }
  const back = Math.ceil(9_000 / BACK_MS);
  assert.ok(went >= 20 && went <= 20 + back, `${went} in nine seconds`);
  assert.ok(last > 4_000, 'one after the other');
  assert.deepEqual([b.sent.length, c.sent.length], [went, 1]);
  assert.deepEqual(await talk.ask(B, 'plan.read', 0, 1_000), { no: 'busy' });
  let ran = 0;
  kinds.on('plan.read', () => ++ran);
  for (let i = 0; i < 20; i++) { b.says({ t: 'plan.read', v: 1, id: `a${i}`, b: 0 }); await settle(); }
  assert.ok(ran >= 8 && ran <= 8 + back, `${ran} answers`);
  assert.equal(answers(b.sent).length, ran, 'and no work for an answer that cannot go');
  time.run(BACK_MS);
  b.says({ t: 'plan.read', v: 1, id: 'later', b: 0 });
  await settle();
  assert.deepEqual(answers(b.sent).at(-1), ['later', ran]);
});

// ---------------------------------------------------------------- the round for news

const pings = (sent: Message[]) => sent.filter(({ t }) => t === 'ping');
const sorted = ({ heard, silent }: News) => ({ heard: [...heard].sort(), silent: [...silent].sort() });

test('a device is heard by its pong to this ask, not because its line stands', async () => {
  const { time, dialled, talk, open } = here(B, C);
  const [b, c] = [open(B), open(C)];
  c.says({ t: 'have', v: 1, h: SAME }); // before the ask
  const news = sofar(talk.refresh(5_000));
  const [asked] = pings(b.sent);
  assert.deepEqual([asked!.h, pings(c.sent).length, dialled], [SAME, 1, []]);
  b.says({ t: 'pong', v: 1, n: asked!.n, h: SAME });
  c.says({ t: 'pong', v: 1, n: asked!.n, h: SAME }); // not the one it was asked
  time.run(4_999);
  await settle();
  assert.equal(news.now, undefined);
  time.run(1);
  await settle();
  assert.deepEqual([news.now, time.waiting()], [{ heard: [B], silent: [C] }, 0]);
});

test('when everybody is heard it ends at once, and one whose list is another one is heard with its list', async () => {
  const { time, talk, open } = here(B, C);
  const [b, c] = [open(B), open(C)];
  const news = sofar(talk.refresh(5_000));
  b.says({ t: 'pong', v: 1, n: pings(b.sent)[0]!.n, h: SAME });
  c.says({ t: 'pong', v: 1, n: pings(c.sent)[0]!.n, h: 'another list' });
  await settle();
  assert.equal(news.now, undefined, 'what it holds is not here yet');
  time.run(HELD_MS + 1);
  await settle();
  assert.deepEqual(news.now, { heard: [B], silent: [C] });
  const next = sofar(talk.refresh(5_000));
  b.says({ t: 'pong', v: 1, n: pings(b.sent)[1]!.n, h: SAME });
  c.says(LIST);
  c.says({ t: 'pong', v: 1, n: pings(c.sent)[1]!.n, h: 'another list' });
  await settle();
  assert.deepEqual([sorted(next.now!), time.waiting()], [{ heard: [B, C].sort(), silent: [] }, 0]);
});

test('an older app is heard by a digest like the one here after the ask, one that answered a ping before only by its pong', async () => {
  const { time, talk, open } = here(B, C, D);
  const [b, c, d] = [open(B), open(C), open(D)];
  const first = sofar(talk.refresh(5_000));
  for (const one of [b, c]) one.says({ t: 'have', v: 1, h: SAME });
  b.says({ t: 'pong', v: 1, n: pings(b.sent)[0]!.n, h: SAME });
  d.says({ t: 'have', v: 1, h: 'another list' }); // it says that something is missing
  await settle();
  assert.equal(first.now, undefined, 'the pong of the laptop could still come');
  time.run(5_000);
  await settle();
  assert.deepEqual(sorted(first.now!), { heard: [B, C].sort(), silent: [D] });
  time.run(HELD_MS);
  const second = sofar(talk.refresh(5_000));
  for (const one of [b, c]) one.says({ t: 'have', v: 1, h: SAME });
  time.run(5_000);
  await settle();
  assert.deepEqual(sorted(second.now!), { heard: [C], silent: [B, D].sort() });
});

test('a device that never answered a ping is heard by what it says of its list, not by a message of a further kind or an answer', async () => {
  const { time, kinds, talk, open } = here(B, C, D);
  kinds.on('plan.news', () => 1);
  const [b, c, d] = [open(B), open(C), open(D)];
  const news = sofar(talk.refresh(5_000));
  b.says({ t: 'plan.news', v: 1, b: 0 });
  c.says({ t: 'answer', v: 1, id: 'a', b: 0 });
  d.says({ t: 'ping', v: 1, n: 'q', h: SAME });
  await settle();
  time.run(5_000);
  await settle();
  assert.deepEqual(sorted(news.now!), { heard: [D], silent: [B, C].sort() });
});

test('several rounds within a minute ask once and have the same news', async () => {
  const { time, talk, open } = here(B, C);
  const [b, c] = [open(B), open(C)];
  const rounds = [1, 2, 3].map(() => sofar(talk.refresh(5_000)));
  b.says({ t: 'pong', v: 1, n: pings(b.sent)[0]!.n, h: SAME });
  time.run(5_000);
  await settle();
  for (const { now } of rounds) assert.deepEqual(now, { heard: [B], silent: [C] });
  time.run(HELD_MS - 5_001);
  const later = sofar(talk.refresh(5_000));
  time.run(0);
  await settle();
  assert.deepEqual([later.now, pings(b.sent).length, pings(c.sent).length], [{ heard: [B], silent: [C] }, 1, 1]);
  time.run(1);
  void talk.refresh(5_000);
  assert.deepEqual([pings(b.sent).length, pings(c.sent).length], [2, 2]);
});

test('an ask that has to count from now asks again within the minute, and only what is said after it counts', async () => {
  const { time, talk, open } = here(B);
  const b = open(B);
  const pong = (at: number) => b.says({ t: 'pong', v: 1, n: pings(b.sent)[at]!.n, h: SAME });
  const first = sofar(talk.refresh(5_000));
  pong(0);
  await settle();
  assert.deepEqual(first.now, { heard: [B], silent: [] });
  const again = sofar(talk.refresh(5_000, undefined, true));
  await settle();
  assert.deepEqual([again.now, pings(b.sent).length], [undefined, 2]);
  pong(0);
  await settle();
  assert.equal(again.now, undefined); // the word of before is none
  time.run(5_000);
  await settle();
  assert.deepEqual(again.now, { heard: [], silent: [B] });
  // Whoever waits already is answered with it.
  time.run(HELD_MS);
  const [waits, now] = [sofar(talk.refresh(5_000)), sofar(talk.refresh(5_000, undefined, true))];
  pong(3);
  await settle();
  assert.deepEqual([waits.now, now.now, time.waiting()], [{ heard: [B], silent: [] }, { heard: [B], silent: [] }, 0]);
});

test('the device on whose account it is asked is left out, and with nobody else there is nothing to wait for', async () => {
  const { time, dialled, talk, open } = here(B, C);
  const [b, c] = [open(B), open(C)];
  void talk.refresh(5_000, B);
  assert.deepEqual([pings(b.sent).length, pings(c.sent).length], [0, 1]);
  const alone = here(B);
  assert.deepEqual(await alone.talk.refresh(5_000, B), { heard: [], silent: [] });
  assert.deepEqual([alone.time.waiting(), alone.dialled, dialled, time.waiting()], [0, [], [], 1]);
});

test('only a device without a line is dialled, once, and its list on the new line counts', async () => {
  const { time, dialled, talk, open } = here(B, C, D);
  const b = open(B);
  const news = sofar(talk.refresh(5_000));
  void talk.refresh(5_000);
  assert.deepEqual(dialled, [[C, D]]);
  b.says({ t: 'pong', v: 1, n: pings(b.sent)[0]!.n, h: SAME });
  const c = open(C);
  assert.deepEqual(c.sent, []);
  c.says(LIST);
  time.run(5_000);
  await settle();
  assert.deepEqual([sorted(news.now!), dialled.length], [{ heard: [B, C].sort(), silent: [D] }, 1]);
});

test('on a line opened after the ask a message of a further kind or an answer is no news of the list, the list then is', async () => {
  for (const message of [{ t: 'plan.news', v: 1, b: 0 }, { t: 'plan.news', v: 1, id: 'a', b: 0 }, { t: 'answer', v: 1, id: 'a', b: 0 }, { v: 1 }]) {
    const { time, kinds, talk, open } = here(B);
    kinds.on('plan.news', () => 1);
    const news = sofar(talk.refresh(5_000));
    const b = open(B);
    b.says(message);
    await settle();
    assert.equal(news.now, undefined, JSON.stringify(message));
    b.says(LIST);
    await settle();
    assert.deepEqual([news.now, time.waiting()], [{ heard: [B], silent: [] }, 0]);
  }
});

test('a device that goes out during the round is neither heard nor silent, and the end of the app ends the round', async () => {
  const { time, talk, out, open } = here(B, C);
  const [b] = [open(B), open(C)];
  const news = sofar(talk.refresh(5_000));
  b.says({ t: 'pong', v: 1, n: pings(b.sent)[0]!.n, h: SAME });
  out.add(B);
  time.run(5_000);
  await settle();
  assert.deepEqual(news.now, { heard: [], silent: [C] });
  const other = here(B);
  other.open(B);
  const ends = other.talk.refresh(5_000);
  other.talk.stop();
  assert.deepEqual([await ends, other.time.waiting()], [{ heard: [], silent: [B] }, 0]);
  assert.deepEqual(await other.talk.refresh(5_000), { heard: [], silent: [] });
});

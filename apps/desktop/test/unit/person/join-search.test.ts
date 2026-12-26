// A new device searches again while its digits stand (My ID, joining, 24.12.2026): who came to the server only later is asked too, and
// digits stand only while the last whole search is fresh. The server counts searches that find nobody, so a run makes only a few.

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { Request, type Found, type Right, type Stop } from '../../../src/runtime/person/join/request.ts';
import { Search, SEARCH_MS } from '../../../src/runtime/person/join/search.ts';
import type { ServerLine } from '../../../src/runtime/person/join/server-line.ts';
import { Tries } from '../../../src/runtime/person/join/tries.ts';
import { FRESH_MS } from '../../../src/runtime/person/join/words.ts';
import { cheat, clockOf, ended, first, holds, someKey, type Cheat } from './join-rig.ts';
import { fakeTimers } from './timers.ts';

const NUMBER = '000000000';
const START = Date.UTC(2026, 11, 24);
type Answer = Found | undefined | Promise<Found | undefined> | { code: string; wait?: number } | 'nothing';

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
const refuses = (found: Found, code: string): Found => ({ person: found.person, ask: async () => { throw Object.assign(new Error('no'), { details: { code } }); } });
/** One entry of the server for several devices of the same person. */
const all = (...ones: Found[]): Found => ({
  person: { root: ones[0]!.person.root, devices: ones.flatMap(({ person }) => person.devices) },
  ask: (fp, words) => ones.find(({ person }) => person.devices.some((device) => device.fp === fp))!.ask(fp, words),
});
/** The server left nobody out. */
const whole = (found: Found): Found => ({ ...found, person: { ...found.person, whole: true } });
/** This device lost its own connection while it asked. */
const cutOff = (found: Found): Found => ({ person: found.person, ask: async () => { throw new Error('not connected'); } });
async function some(count: number): Promise<Cheat[]> { const root = someKey(); const made: Cheat[] = []; for (let i = 0; i < count; i++) made.push(await cheat(root)); return made; }

/** Hold the device's reply until the test releases it, without waiting on the test clock. */
function delayed(found: Found) {
  let sent!: () => void;
  let reply!: () => void;
  const waiting = new Promise<void>((done) => { sent = done; });
  const ready = new Promise<void>((done) => { reply = done; });
  const ask: Found['ask'] = async (...words) => {
    const talk = await found.ask(...words);
    sent();
    await ready;
    return talk;
  };
  return { found: { ...found, ask }, waiting, reply };
}

/** A run whose searches the server answers with `says`, one after the other; the last answer stays. */
async function searching(t: TestContext, says: Answer[], { typed = true, near, initial }: { typed?: boolean; initial?: Promise<void>; near?: (found: (found: Found) => void) => Promise<void> } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'search-'));
  const time = fakeTimers(START);
  let back = 0;
  const clock = clockOf({ now: () => time.at - back });
  let changes = 0;
  const request = new Request({ to: { number: NUMBER }, key: someKey(), kind: 'phone', tries: new Tries(path.join(dir, 'tries'), clock), clock, timers: time.timers, changed: () => { changes++; } });
  // Wait for the real work, not a fixed number of milliseconds on the machine that runs the test.
  const pending = new Set<Promise<void>>();
  const add = request.add.bind(request);
  request.add = (found, later) => {
    const work = add(found, later);
    pending.add(work);
    void work.finally(() => pending.delete(work));
    return work;
  };
  const calm = async () => {
    await tick();
    while (pending.size) { await Promise.all(pending); await tick(); }
  };
  const at: number[] = [];
  let stopped: Stop | undefined;
  let over: Right | Stop | undefined;
  const line = {
    ready: async () => true, stop: () => {},
    find: async () => {
      const answer = says[Math.min(at.push(time.at - START) - 1, says.length - 1)];
      if (answer === 'nothing') return new Promise(() => {});
      if (answer && 'code' in answer) throw Object.assign(new Error('no'), { details: answer });
      return answer;
    },
  } as unknown as ServerLine;
  const search = new Search({ typed, number: NUMBER, line, request, ...(near ? { near } : {}), clock, timers: time.timers, stop: (why) => { stopped = why; request.cancel(); search.stop(); } });
  void request.outcome.then((outcome) => { over = outcome; search.stop(); });
  t.after(() => { search.stop(); request.cancel(); rmSync(dir, { recursive: true, force: true }); });
  void search.run();
  await (initial ?? calm());
  return {
    calm, changes: () => changes,
    /** Time passes while callbacks stay queued. */
    sleep(ms: number) { time.at += ms; },
    /** The clock is set back. The timers run on. */
    setBack(ms: number) { back += ms; },
    request, at, stopped: () => stopped, over: () => over,
    /** The time passes, and whatever it brings is done before the next timer runs. */
    async pass(ms: number, waiting?: Promise<void>) {
      const end = time.at + ms;
      while (time.step(end)) {
        await tick();
        if (waiting && pending.size) await waiting;
        else if (!over) await calm();
      }
      time.at = Math.max(time.at, end);
    },
  };
}

test('it searches again every ten seconds and asks a device that came later, but nobody twice', async (t) => {
  const [a, b] = await some(2) as [Cheat, Cheat];
  let asked = 0;
  const first: Found = { person: a.found.person, ask: (...words) => { asked++; return a.found.ask(...words); } };
  const one = await searching(t, [first, first, all(first, b.found)]);
  assert.ok(one.request.shown);
  await one.pass(9_999);
  assert.deepEqual(one.at, [0]);
  await one.pass(1);
  assert.deepEqual([one.at, b.asked()], [[0, 10_000], false]);
  await one.pass(10_000);
  assert.deepEqual([one.at, b.asked(), asked], [[0, 10_000, 20_000], true, 1]);
  await one.pass(60_000);
  assert.ok(one.request.shown, 'they stand as long as the searches get their answers');
  assert.equal(asked, 1);
});

test('a device found later that refuses it ends the digits', async (t) => {
  const [a, b] = await some(2) as [Cheat, Cheat];
  const one = await searching(t, [a.found, all(a.found, refuses(b.found, 'same_address'))]);
  assert.ok(one.request.shown);
  await one.pass(10_000);
  assert.deepEqual([one.over(), one.request.shown], [{ stop: 'full' }, undefined]);
  assert.equal(await ended(a), 'cancelled');
});

test('digits stand only while the last whole search began less than fifteen seconds ago', async (t) => {
  const [a] = await some(1) as [Cheat];
  const one = await searching(t, [a.found, a.found, 'nothing']);
  await one.pass(24_999);
  assert.ok(one.request.shown);
  await one.pass(1);
  assert.equal(one.request.shown, undefined, 'fifteen seconds after the second search, not after the third');
  assert.deepEqual(one.stopped(), { stop: 'busy' });
});

test('a device that does not answer in time leaves the search without its whole answer', async (t) => {
  const [a, b] = await some(2) as [Cheat, Cheat];
  let silence!: () => void;
  const waiting = new Promise<void>((resolve) => { silence = resolve; });
  const silent: Found = { person: b.found.person, ask: () => { silence(); return new Promise(() => {}); } };
  const one = await searching(t, [a.found, all(a.found, silent)]);
  await one.pass(14_999, waiting);
  assert.ok(one.request.shown);
  await one.pass(1);
  assert.equal(one.request.shown, undefined);
});

test('a disconnect is not a server answer: another way held cannot show digits until a complete search', async (t) => {
  const [a, b] = await some(2) as [Cheat, Cheat];
  const disconnected: Found = { person: b.found.person, ask: async () => { throw new Error('not connected'); } };
  const one = await searching(t, [disconnected, refuses(b.found, 'unavailable')], {
    near: async (found) => found({ ...a.found, near: true }),
  });
  assert.ok(a.asked());
  assert.equal(!!one.request.shown, false);
  await one.pass(9_999);
  assert.equal(!!one.request.shown, false);
  await one.pass(1);
  assert.ok(one.request.shown, 'the next search got an explicit server refusal');
});

test('a device that was cut off and takes the request in the next search has answered: the digits show and stay', async (t) => {
  const [a, b] = await some(2) as [Cheat, Cheat];
  const disconnected: Found = { person: b.found.person, ask: async () => { throw new Error('not connected'); } };
  const one = await searching(t, [disconnected, b.found], { near: async (found) => found({ ...a.found, near: true }) });
  await one.pass(9_999);
  assert.deepEqual([a.asked(), b.asked(), !!one.request.shown], [true, false, false]);
  await one.pass(1);
  assert.deepEqual([b.asked(), !!one.request.shown], [true, true]);
  await one.pass(15_000);
  assert.deepEqual([!!one.request.shown, one.stopped()], [true, undefined]);
});

test('a timed-out ask does not refresh the earlier search even when the own network still holds the request', async (t) => {
  const [a, b] = await some(2) as [Cheat, Cheat];
  let sent!: () => void;
  let timeout!: () => void;
  const waiting = new Promise<void>((done) => { sent = done; });
  const slow: Found = { person: b.found.person, ask: () => new Promise((_resolve, reject) => {
    timeout = () => reject(Object.assign(new Error('timeout'), { code: 'unavailable' })); // no server details
    sent();
  }) };
  const one = await searching(t, [undefined, slow], { near: async (found) => found({ ...a.found, near: true }) });
  assert.ok(one.request.shown);
  await one.pass(12_000, waiting);
  timeout();
  await tick();
  await one.pass(2_999);
  assert.ok(one.request.shown);
  await one.pass(1);
  assert.equal(!!one.request.shown, false);
  assert.deepEqual(one.stopped(), { stop: 'busy' });
});

test('unavailable from the server is a reply, not a local failure, and renews the search', async (t) => {
  const [a, b] = await some(2) as [Cheat, Cheat];
  const one = await searching(t, [a.found, refuses(b.found, 'unavailable')]);
  await one.pass(15_000);
  assert.ok(one.request.shown);
  assert.equal(one.stopped(), undefined);
});

test('a first reply at fifteen seconds cannot put digits on screen before the overdue timer runs', async (t) => {
  const [a] = await some(1) as [Cheat];
  const late = delayed(a.found);
  const one = await searching(t, [late.found], { initial: late.waiting });
  one.sleep(15_000);
  late.reply();
  await one.calm();
  assert.equal(one.changes(), 0, 'not even a brief first display');
  assert.equal(one.request.shown, undefined);
  assert.ok(one.stopped());
  await one.pass(0);
  assert.deepEqual(one.at, [0]);
});

test('a reply after sleep cannot renew a search that expired while it waited', async (t) => {
  const [a, b] = await some(2) as [Cheat, Cheat];
  const late = delayed(b.found);
  const one = await searching(t, [a.found, all(a.found, late.found)]);
  await one.pass(10_000, late.waiting);
  assert.ok(one.request.shown);
  one.sleep(6_000);
  assert.equal(!!one.request.shown, false);
  assert.equal(one.stopped(), undefined, 'reading the screen does not close the run');
  late.reply();
  await one.calm();
  assert.deepEqual(one.stopped(), { stop: 'busy' });
  assert.equal(await ended(a), 'cancelled');
  await one.pass(10_000);
  assert.deepEqual(one.at, [0, 10_000]);
  assert.equal(one.changes(), 1);
});

test('a late empty list cannot renew the search even when no device needs asking', async (t) => {
  const [a] = await some(1) as [Cheat];
  let reply!: () => void;
  const list = new Promise<undefined>((done) => { reply = () => done(undefined); });
  const one = await searching(t, [a.found, list]);
  await one.pass(10_000);
  one.sleep(6_000);
  reply();
  await one.calm();
  assert.deepEqual(one.stopped(), { stop: 'busy' });
  await one.pass(0);
  assert.equal(!!one.request.shown, false);
});

test('a reply just in time renews from the search start, not from its reply', async (t) => {
  const [a, b] = await some(2) as [Cheat, Cheat];
  const slow = delayed(b.found);
  const one = await searching(t, [a.found, slow.found, 'nothing']);
  await one.pass(10_000, slow.waiting);
  one.sleep(4_999);
  slow.reply();
  await one.calm();
  await one.pass(10_000);
  assert.ok(one.request.shown);
  await one.pass(1);
  assert.deepEqual(one.stopped(), { stop: 'busy' });
});

test('the clock is set back while the server answers: fifteen seconds without another answer end the digits all the same', async (t) => {
  const [a] = await some(1) as [Cheat];
  let reply!: () => void;
  const answer = new Promise<Found>((done) => { reply = () => done(a.found); });
  const one = await searching(t, [a.found, answer, 'nothing']);
  await one.pass(10_000);
  one.setBack(3_600_000);
  reply();
  await one.calm();
  await one.pass(14_999);
  assert.deepEqual([one.at, !!one.request.shown], [[0, 10_000, 20_000], true]);
  await one.pass(1);
  assert.deepEqual([one.request.shown, one.stopped()], [undefined, { stop: 'busy' }]);
});

test('a repeat timer that wakes up late does not start another search', async (t) => {
  const [a] = await some(1) as [Cheat];
  const one = await searching(t, [a.found]);
  one.sleep(16_000);
  await one.pass(0);
  assert.deepEqual(one.at, [0]);
  assert.deepEqual(one.stopped(), { stop: 'busy' });
});

test('an entry for digits that expired during sleep does not start a join', async (t) => {
  const rig = await first(t);
  const one = await searching(t, [rig.found()]);
  await holds(rig, 1);
  const digits = one.request.shown!.digits;
  one.sleep(15_000);
  await Promise.all([rig.desk.enter(digits), one.request.outcome]);
  assert.equal(one.request.proved, false);
  assert.deepEqual(one.stopped(), { stop: 'busy' });
  await one.pass(0);
  assert.equal(one.changes(), 1);
});

test('two unanswered devices: the next search needs both replies to show digits and renew', async (t) => {
  for (const both of [false, true]) {
    const [a, b, c] = await some(3) as [Cheat, Cheat, Cheat];
    const lost = (device: Cheat): Found => ({ person: device.found.person, ask: async () => { throw new Error('not connected'); } });
    const reply = refuses(b.found, 'unavailable');
    const one = await searching(t, [all(a.found, lost(b), lost(c)), both ? all(reply, refuses(c.found, 'unavailable')) : reply]);
    assert.ok(a.asked());
    assert.equal(!!one.request.shown, false);
    await one.pass(10_000);
    assert.equal(!!one.request.shown, both);
    await one.pass(5_000);
    assert.equal(!!one.request.shown, both);
    assert.deepEqual(one.stopped(), both ? undefined : { stop: 'busy' });
  }
});

test('a device whose box key does not work cannot be asked: the digits show for the others and stay', async (t) => {
  const [a, b] = await some(2) as [Cheat, Cheat];
  const [device] = b.found.person.devices;
  const useless: Found = { person: { ...b.found.person, devices: [{ ...device!, box: Buffer.alloc(32).toString('base64url') }] }, ask: b.found.ask };
  const one = await searching(t, [all(a.found, useless)]);
  assert.deepEqual([a.asked(), b.asked(), !!one.request.shown], [true, false, true]);
  await one.pass(20_000);
  assert.deepEqual([one.at.length, !!one.request.shown, one.stopped()], [3, true, undefined]);
});

test('a device that was cut off and is not online any more is not waited for, once the server left nobody out', async (t) => {
  const [a, b] = await some(2) as [Cheat, Cheat];
  const both = all(a.found, cutOff(b.found));
  const one = await searching(t, [both, whole(a.found)]);
  await one.pass(9_999);
  assert.equal(!!one.request.shown, false, 'nobody knows yet what became of the other one');
  await one.pass(1);
  assert.ok(one.request.shown);
  await one.pass(20_000);
  assert.deepEqual([!!one.request.shown, one.stopped(), b.asked()], [true, undefined, false]);
  const cut = await searching(t, [both, a.found]);
  await cut.pass(15_000);
  assert.deepEqual([cut.changes(), cut.stopped()], [0, { stop: 'busy' }], 'an answer that may have left it out says nothing about it');
});

test('a device that was gone and comes back is asked again, and what it says counts', async (t) => {
  const [a, b] = await some(2) as [Cheat, Cheat];
  const start = [all(a.found, cutOff(b.found)), whole(a.found)];
  const takes = await searching(t, [...start, whole(all(a.found, b.found))]);
  await takes.pass(20_000);
  assert.deepEqual([b.asked(), !!takes.request.shown], [true, true]);
  const [c, d] = await some(2) as [Cheat, Cheat];
  const refused = await searching(t, [all(c.found, cutOff(d.found)), whole(c.found), whole(all(c.found, refuses(d.found, 'same_address')))]);
  await refused.pass(19_999);
  assert.ok(refused.request.shown);
  await refused.pass(1);
  assert.deepEqual([refused.over(), refused.request.shown], [{ stop: 'full' }, undefined]);
});

test('a device is named again and what it says never arrives: hidden digits stay hidden, and shown ones are not renewed', async (t) => {
  const [a, b, c, d] = await some(4) as [Cheat, Cheat, Cheat, Cheat];
  let asked = 0;
  const mute = (device: Cheat): Found => ({ person: device.found.person, ask: async () => { asked++; throw new Error('not connected'); } });
  // Named again by the very next search.
  const both = all(a.found, mute(b));
  const hidden = await searching(t, [both, whole(both)]);
  await hidden.pass(SEARCH_MS);
  assert.deepEqual([asked, !!hidden.request.shown], [2, false], 'asked again');
  await hidden.pass(FRESH_MS - SEARCH_MS);
  assert.deepEqual([hidden.changes(), hidden.stopped()], [0, { stop: 'busy' }], 'they never showed');
  // Gone for one whole search, which shows the digits, and named again by the one after.
  asked = 0;
  const back = await searching(t, [all(c.found, mute(d)), whole(c.found), whole(all(c.found, mute(d)))]);
  await back.pass(SEARCH_MS);
  assert.deepEqual([asked, !!back.request.shown], [1, true]);
  await back.pass(FRESH_MS - 1);
  assert.deepEqual([asked, !!back.request.shown], [2, true], 'asked again');
  await back.pass(1);
  assert.deepEqual([back.changes(), back.request.shown, back.stopped()], [1, undefined, { stop: 'busy' }], 'they end with the last search that everybody answered');
});

test('a short retry does not wait for the own network or listen twice at once', async (t) => {
  const [a] = await some(1) as [Cheat];
  let rounds = 0;
  const one = await searching(t, [a.found, { code: 'blocked', wait: 1 }, a.found], {
    near: async () => { if (rounds++) await new Promise<void>(() => {}); },
  });
  await one.pass(15_000);
  assert.deepEqual([rounds, one.at, !!one.request.shown], [2, [0, 10_000, 11_000], true]);
});

test('refused by the server: it asks again after its wait, and past fifteen seconds the digits end as busy', async (t) => {
  const [a] = await some(1) as [Cheat];
  const soon = await searching(t, [a.found, { code: 'rate_limited', wait: 3 }, a.found]);
  await soon.pass(13_000);
  assert.deepEqual(soon.at, [0, 10_000, 13_000]);
  await soon.pass(10_000);
  assert.ok(soon.request.shown);
  const late = await searching(t, [a.found, { code: 'blocked', wait: 60 }]);
  await late.pass(15_000);
  assert.deepEqual([late.stopped(), late.request.shown], [{ stop: 'busy', again: START + 70_000 }, undefined]);
});

test('the server knows nobody any more: four searches at most, then the digits end', async (t) => {
  const [a] = await some(1) as [Cheat];
  const one = await searching(t, [undefined], { near: async (found) => { found({ ...a.found, near: true }); } });
  assert.ok(one.request.shown);
  await one.pass(44_999);
  assert.deepEqual([one.at, one.request.shown !== undefined], [[0, 10_000, 20_000, 30_000], true]);
  await one.pass(1);
  assert.deepEqual([one.stopped(), one.request.shown], [{ stop: 'nobody' }, undefined]);
  await one.pass(300_000);
  assert.equal(one.at.length, 4);
});

test('no request is open any more: the run ends and searches no more', async (t) => {
  const [a] = await some(1) as [Cheat];
  const one = await searching(t, [refuses(a.found, 'full')]);
  assert.deepEqual(one.over(), { stop: 'full' });
  await one.pass(300_000);
  assert.deepEqual(one.at, [0]);
});

test('a request that was lost with a connection is asked anew; one that was refused is not', async (t) => {
  const [a, b, c] = await some(3) as [Cheat, Cheat, Cheat];
  const asked = { b: 0, c: 0 };
  const lost: Found = { person: b.found.person, ask: (...words) => (asked.b++ ? b.found.ask(...words) : refuses(b.found, 'unavailable').ask(...words)) };
  const no: Found = { person: c.found.person, ask: (...words) => { asked.c++; return refuses(c.found, 'full').ask(...words); } };
  const one = await searching(t, [all(a.found, lost, no)]);
  assert.deepEqual([asked, b.asked()], [{ b: 1, c: 1 }, false]);
  await one.pass(20_000);
  assert.deepEqual([asked, b.asked()], [{ b: 2, c: 1 }, true]);
});

test('the limit counts devices across searches, including those whose session was lost', async (t) => {
  const devices = await some(17);
  const first = devices[0]!.found;
  const lost = devices.slice(1, 16).map(({ found }) => refuses(found, 'unavailable'));
  const one = await searching(t, [all(first, ...lost.slice(0, 7)), all(...lost.slice(7)), devices[16]!.found]);
  await one.pass(20_000);
  assert.deepEqual([one.at.length, devices[16]!.asked()], [3, false]);
});

test('the own network is searched again too', async (t) => {
  const [a, b] = await some(2) as [Cheat, Cheat];
  let rounds = 0;
  const one = await searching(t, [a.found], { near: async (found) => { if (rounds++) found({ ...b.found, near: true }); } });
  assert.equal(b.asked(), false);
  await one.pass(10_000);
  assert.deepEqual([rounds, b.asked()], [2, true]);
});

test('a scanned code names its device: one search, and no limit of fifteen seconds', async (t) => {
  const [a] = await some(1) as [Cheat];
  const one = await searching(t, [a.found], { typed: false });
  await one.pass(60_000);
  assert.deepEqual([one.at, one.stopped()], [[0], undefined]);
});

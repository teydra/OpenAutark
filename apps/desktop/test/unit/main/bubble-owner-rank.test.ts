// Which company holds the one bubble (src/main/bubble-rank.ts, bubble-owner.ts, task_zbnv2b3h, Konrad 27.11.2026): the
// person's own company before another firm's, among own the one in front last; the holder closes its bubble before it lets
// go and keeps both lock and bubble where that fails (never two bubbles); an unknown role or a line that is no rank never
// takes the bubble. Real locks on a test-only address (named pipe on Windows, abstract socket on Linux) – nothing touches a
// running company's address. Socket ranks do not exist on macOS (the flock keeps first-ready): those tests skip there.
// Owns: these assertions only. Never: opens a bubble or reads a company's data.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { holdBubbleLock, type BubbleLock } from '../../../src/main/bubble-owner.ts';
import { UNRANKED, outranks, ownRole, placeOf, rankOf, type BubbleRank } from '../../../src/main/bubble-rank.ts';

const mac = process.platform === 'darwin';
const noSocket = process.platform !== 'win32' && process.platform !== 'linux' ? 'socket lock only (Windows, Linux)' : false;
let count = 0;
const address = () => {
  const name = `autark-bubble-rank-test-${process.pid}-${++count}-${Math.random().toString(36).slice(2, 8)}`;
  return process.platform === 'win32' ? `\\\\.\\pipe\\${name}` : `\0${name}`;
};
async function until(check: () => boolean, ms = 5000, what = 'condition'): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(20);
  }
}

const OWN = (activeAt = 0): BubbleRank => ({ own: true, activeAt });
const OTHER: BubbleRank = { own: false, activeAt: 0 };

/** A company with a fake bubble: `open` says whether its bubble is up; `events` is the shared story of all companies. */
function company(addr: string, name: string, events: string[], rank: BubbleRank, extra: { failClose?: 'throw' | 'false'; noLose?: boolean; retryMs?: number } = {}) {
  const state = { open: false, rank, failClose: extra.failClose as 'throw' | 'false' | undefined, opened: 0, closeTries: 0 };
  const lock: BubbleLock = holdBubbleLock({
    address: addr,
    retryMs: extra.retryMs ?? 60_000,
    log: () => undefined,
    rank: () => state.rank,
    onOwn: () => { state.open = true; state.opened++; events.push(`open ${name}`); },
    ...(extra.noLose ? {} : {
      onLose: () => {
        state.closeTries++;
        if (state.failClose === 'throw') throw new Error('window will not close');
        if (state.failClose === 'false') return false;
        state.open = false;
        events.push(`close ${name}`);
        return undefined;
      },
    }),
  });
  /** A normal quit: the process ends, bubble and lock with it. */
  const quit = () => { if (state.open) { state.open = false; events.push(`close ${name}`); } lock.dispose(); };
  return { state, lock, name, quit };
}

/** No two bubbles up at once, at any point of the story. */
function neverTwo(events: string[]): void {
  const up = new Set<string>();
  for (const event of events) {
    const [what, who] = event.split(' ') as [string, string];
    if (what === 'open') { assert.equal(up.size, 0, `a second bubble opened (${event}) while ${[...up].join(',')} was up: ${events.join(' > ')}`); up.add(who); } else up.delete(who);
  }
}

test('the order: own before another firm\'s, among own the later front, otherwise nobody moves', () => {
  assert.equal(outranks(OWN(), OTHER), true);
  assert.equal(outranks(OTHER, OWN()), false);
  assert.equal(outranks(OWN(5), OWN(3)), true);
  assert.equal(outranks(OWN(3), OWN(5)), false);
  assert.equal(outranks(OWN(3), OWN(3)), false, 'equal front: nobody moves');
  assert.equal(outranks(OTHER, UNRANKED), false, 'another firm\'s companies keep first-ready');
  assert.equal(outranks({ own: false, activeAt: 99 }, OTHER), false, 'the front counts among own only');
});

test('fail closed: only a known owner role is own; unknown or doubtful roles stay unranked', () => {
  assert.equal(ownRole([{ current: true, role: 'owner' }]), true);
  assert.equal(ownRole([{ current: false, role: 'owner' }, { current: true, role: 'employee' }]), false);
  assert.equal(ownRole([{ current: true }]), null, 'no role (not read yet)');
  assert.equal(ownRole([{ current: true, role: 'admin' }]), null, 'a role we do not know');
  assert.equal(ownRole([{ current: true, role: 'Owner' }]), null);
  assert.equal(ownRole([{ role: 'owner' }]), null, 'no current entry');
  assert.equal(ownRole([{ current: true, role: 'owner' }, { current: true, role: 'owner' }]), null, 'two currents: unclear');
  assert.equal(ownRole([]), null);
  assert.equal(ownRole(undefined), null);
});

test('the wire lines: exactly a rank or a place, nothing else', () => {
  const now = 1_800_000_000_000;
  assert.deepEqual(rankOf('{"rank":{"own":true,"activeAt":5}}', now), { own: true, activeAt: 5 });
  assert.deepEqual(rankOf('{"rank":{"own":false,"activeAt":0,"extra":1}}', now), { own: false, activeAt: 0 });
  for (const bad of ['', 'nope', '[]', 'null', '{"rank":null}', '{"rank":{"own":"yes","activeAt":1}}', '{"rank":{"own":true}}', '{"rank":{"own":true,"activeAt":-1}}',
    '{"rank":{"own":true,"activeAt":"1"}}', `{"rank":{"own":true,"activeAt":${now + 10 * 24 * 3_600_000}}}`, '{"rank":{"own":true,"activeAt":1e999}}', '{"place":1}']) {
    assert.equal(rankOf(bad, now), null, bad);
  }
  assert.equal(placeOf('{"place":0}'), 0);
  assert.equal(placeOf('{"place":3}'), 3);
  for (const bad of ['', '{"place":-1}', '{"place":1.5}', '{"place":"1"}', '{"place":1000}', '{"rank":{"own":true,"activeAt":1}}', '[1]']) assert.equal(placeOf(bad), null, bad);
});

test('an own company waiting takes the bubble from another firm\'s holder – closed first, never two', { skip: noSocket }, async () => {
  const addr = address();
  const events: string[] = [];
  const employee = company(addr, 'orenda', events, OTHER);
  await until(() => employee.state.open, 5000, 'the first holder');
  const own = company(addr, 'teydra', events, OWN());
  try {
    await until(() => own.state.open, 5000, 'the own company taking the bubble');
    assert.equal(employee.state.open, false);
    assert.equal(employee.lock.owned, false);
    assert.deepEqual(events.slice(0, 3), ['open orenda', 'close orenda', 'open teydra']);
    await sleep(2200); // the one that gave way queues again and must not take it back
    assert.equal(employee.state.opened, 1);
    assert.equal(own.lock.owned, true);
    neverTwo(events);
  } finally { own.lock.dispose(); employee.lock.dispose(); }
});

test('another firm\'s company never takes it from an own holder, and two other firms keep first-ready', { skip: noSocket }, async () => {
  const addr = address();
  const events: string[] = [];
  const own = company(addr, 'teydra', events, OWN());
  await until(() => own.state.open);
  const a = company(addr, 'a', events, OTHER);
  const b = company(addr, 'b', events, UNRANKED);
  try {
    await sleep(700);
    assert.deepEqual(events, ['open teydra']);
    own.lock.dispose(); // the own company quits: the first that came takes it
    await until(() => a.state.open || b.state.open);
    await sleep(400);
    assert.equal(Number(a.state.open) + Number(b.state.open), 1, 'one bubble');
    assert.equal(a.state.open, true, 'first ready: a came first');
  } finally { own.lock.dispose(); a.lock.dispose(); b.lock.dispose(); }
});

test('among own companies the one brought to the front last holds it; a company that was not in front does not move it', { skip: noSocket }, async () => {
  const addr = address();
  const events: string[] = [];
  const first = company(addr, 'first', events, OWN(100));
  await until(() => first.state.open);
  const second = company(addr, 'second', events, OWN(100));
  try {
    await sleep(500);
    assert.equal(second.state.open, false, 'equal front: it stays with the holder');
    second.state.rank = OWN(200); second.lock.rankChanged(); // the person brought the second to the front
    await until(() => second.state.open, 5000, 'the front company');
    assert.equal(first.state.open, false);
    first.state.rank = OWN(300); first.lock.rankChanged(); // and back to the first: it tells the new holder
    await until(() => first.state.open, 5000, 'the first in front again');
    assert.equal(second.state.open, false);
    neverTwo(events);
  } finally { first.lock.dispose(); second.lock.dispose(); }
});

test('a holder with the earlier front gives way to a waiting own company with the later one', { skip: noSocket }, async () => {
  const addr = address();
  const events: string[] = [];
  const holder = company(addr, 'holder', events, OWN()); // thought it was own…
  await until(() => holder.state.open);
  const waiting = company(addr, 'waiting', events, OWN(5));
  try {
    await until(() => waiting.state.open, 5000, 'the company with the later front');
    neverTwo(events);
  } finally { holder.lock.dispose(); waiting.lock.dispose(); }
});

test('the bubble does not close (throws or says false): lock and bubble stay, no second bubble, no hot loop; it hands on after a later try works', { skip: noSocket }, async () => {
  for (const mode of ['throw', 'false'] as const) {
    const addr = address();
    const events: string[] = [];
    const employee = company(addr, 'orenda', events, OTHER, { failClose: mode, retryMs: 400 });
    await until(() => employee.state.open);
    const own = company(addr, 'teydra', events, OWN());
    try {
      await until(() => employee.state.closeTries >= 1, 5000, 'the first close try');
      await sleep(250);
      assert.equal(employee.lock.owned, true, `${mode}: the lock stays while the bubble is not closed`);
      assert.equal(own.state.open, false, `${mode}: no second bubble`);
      assert.equal(employee.state.closeTries, 1, `${mode}: no new try before retryMs`);
      await until(() => employee.state.closeTries >= 2, 3000, 'the second try after retryMs');
      assert.equal(own.state.open, false);
      employee.state.failClose = undefined; // the window closes now
      await until(() => own.state.open, 5000, 'the hand-over once the close works');
      assert.equal(employee.state.open, false);
      neverTwo(events);
    } finally { own.lock.dispose(); employee.lock.dispose(); }
  }
});

test('a holder without a way to close its bubble never gives way', { skip: noSocket }, async () => {
  const addr = address();
  const events: string[] = [];
  const employee = company(addr, 'orenda', events, OTHER, { noLose: true, retryMs: 300 });
  await until(() => employee.state.open);
  const own = company(addr, 'teydra', events, OWN());
  try {
    await sleep(900);
    assert.equal(employee.lock.owned, true);
    assert.equal(own.state.open, false);
    employee.lock.dispose(); // a quit hands it on as ever
    await until(() => own.state.open);
  } finally { own.lock.dispose(); employee.lock.dispose(); }
});

test('rank lines that are no rank change nothing: garbage, a rank from a far future, a line that never ends', { skip: noSocket }, async () => {
  const addr = address();
  const events: string[] = [];
  const holder = company(addr, 'orenda', events, OTHER);
  await until(() => holder.state.open);
  const sockets = [0, 1, 2].map(() => net.connect(addr));
  for (const socket of sockets) socket.on('data', () => undefined); // reading, so a close shows
  try {
    await Promise.all(sockets.map((socket) => new Promise((resolve) => socket.once('connect', resolve))));
    sockets[0]!.write('{"rank":{"own":true,"activeAt":1e300}}\n{"rank":{"own":"true","activeAt":1}}\n[1,2]\nnot json\n');
    sockets[1]!.write(`{"rank":{"own":true,"activeAt":${Date.now() + 5 * 24 * 3_600_000}}}\n`);
    sockets[2]!.write('x'.repeat(10_000)); // no newline: the connection is dropped
    await sleep(500);
    assert.equal(holder.lock.owned, true);
    assert.deepEqual(events, ['open orenda']);
    assert.equal(sockets[2]!.readyState === 'open', false, 'an over-long line ends the connection');
    sockets[0]!.write('{"rank":{"own":true,"activeAt":1}}\n'); // a good line from the same socket then works
    await until(() => !holder.state.open, 3000, 'the valid rank taking effect');
  } finally { for (const socket of sockets) socket.destroy(); holder.lock.dispose(); }
});

test('after the holder quits, the waiter that outranks the other takes it first (the other hears its later place)', { skip: noSocket }, async () => {
  const addr = address();
  const events: string[] = [];
  const holder = company(addr, 'holder', events, OWN(900));
  await until(() => holder.state.open);
  const other = company(addr, 'other', events, OTHER); // came first
  await sleep(150);
  const own = company(addr, 'own', events, OWN(5)); // came second, ranks higher than other – and lower than holder
  try {
    await sleep(500);
    assert.deepEqual(events, ['open holder'], 'the holder is in front: nobody moves');
    holder.quit();
    await until(() => own.state.open || other.state.open);
    await sleep(900);
    assert.equal(own.state.open, true, 'own first');
    assert.equal(other.state.open, false);
    neverTwo(events);
  } finally { holder.lock.dispose(); other.lock.dispose(); own.lock.dispose(); }
});

test('a company that hears nothing of ranks (an older version) keeps first-ready beside the new one', { skip: noSocket }, async () => {
  const addr = address();
  const events: string[] = [];
  const holder = company(addr, 'new', events, OTHER);
  await until(() => holder.state.open);
  const old = net.connect(addr); // an old waiter: connects, sends nothing, ignores what it hears
  old.on('data', () => undefined);
  let closed = false;
  old.on('close', () => { closed = true; });
  try {
    await sleep(400);
    assert.equal(holder.lock.owned, true);
    holder.lock.dispose();
    await until(() => closed, 3000, 'the old waiter hearing the lock go');
  } finally { old.destroy(); holder.lock.dispose(); }
});

test('macOS keeps its flock: no rank over the socket – rankChanged does nothing and the first holder stays', { skip: mac ? false : 'macOS only' }, async () => {
  const lines: string[] = [];
  const mkdir = await import('node:fs').then((fs) => fs.mkdtempSync(`${(process.env['TMPDIR'] ?? '/tmp')}/autark-rank-`));
  const file = `${mkdir}/bubble/x.lock`;
  const events: string[] = [];
  const first = company(file, 'first', events, OTHER);
  await until(() => first.state.open);
  const second = company(file, 'second', events, OWN());
  second.lock.rankChanged();
  await sleep(600);
  assert.equal(second.state.open, false, 'known gap: the flock carries no rank');
  assert.deepEqual(events, ['open first'], lines.join());
  first.lock.dispose(); second.lock.dispose();
});

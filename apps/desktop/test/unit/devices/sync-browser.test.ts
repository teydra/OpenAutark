// An agent's browser sign-ins as units of the version-vector sync (devices/sync/kinds/browser.ts, the profile hooks of
// browser/sessions.ts), on fake devices: a closing profile's state is kept sealed and arrives on the other home, which puts
// it into the profile before the next page there – on top of what that profile holds, what it changed since staying; the
// same state does not travel twice; at home on one device nothing is read, kept or sent (a
// row that names no homes is at home on all own PCs); a state that cannot be put in is
// dropped after three tries and the profile's own state goes then; a home that was off hears a sign-out; a sign-in kept as
// Autark quit stands against an older state that comes after the next start; a leave sends the
// open profile's state; a piece goes only to one of the agent's homes; nothing of it reaches a log or a unit; a browser that
// never answers does not hold back the states that come; a late answer does not overtake a close.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import type { ContextLike, StorageStateLike } from '../../../src/runtime/browser/page.ts';
import { BrowserSessions, profileHooks } from '../../../src/runtime/browser/sessions.ts';
import { browserKind, digestOf } from '../../../src/runtime/devices/sync/kinds/browser.ts';
import { filesKind, servePiece } from '../../../src/runtime/devices/sync/kinds/files.ts';
import { homesNow } from '../../../src/runtime/devices/sync/kinds/homes.ts';
import { Net, gate, link, unitCalls } from './sync-net.ts';
import { MARA, calm, cookie, homePc, profile, sessionOf, tmp, until, type HomePc } from './home-rig.ts';

const SECRET = 'session-token-4711';
/** How long kinds/browser.ts gives the browser for one answer. */
const ANSWER_MS = 60_000;
const state = (...cookies: Array<Record<string, unknown>>): StorageStateLike => ({ cookies, origins: [] });
const hooks = (pc: HomePc) => profileHooks.get(pc.h.services.paths)!;
const waiting = (pc: HomePc) => existsSync(path.join(pc.data, 'share', `browser-${MARA}.in.bin`));
/** A state came to `pc` and its write went to its end (the sealed file is there a moment before). */
const arrived = async (pc: HomePc, what: string, times = 1) => { await until(() => pc.logged.filter((line) => line.includes('browser state came')).length >= times, what); await calm(); };

async function pair(homes = ['B']) {
  const net = new Net();
  const a = await homePc(net, 'A', 'A', homes, false);
  const b = await homePc(net, 'B', 'A', homes, false);
  link(a, b);
  await calm();
  return { net, a, b };
}

test('a sign-in on one home arrives on the other: kept sealed, put in before the next page there, never in a log or a unit', async () => {
  const { net, a, b } = await pair();
  const onA = profile(state(cookie('sid', SECRET)));
  await hooks(a).opened(sessionOf(onA));
  await hooks(a).closing(sessionOf(onA));
  const kept = await readFile(path.join(a.data, 'share', `browser-${MARA}.bin`), 'utf8');
  assert.ok(kept.startsWith('enc:') && !kept.includes(SECRET), 'kept with the keychain, never plain');
  await arrived(b, 'the state waits on B');
  const onB = profile(state(cookie('local', 'stays', 'b.example')));
  await hooks(b).opened(sessionOf(onB));
  assert.deepEqual(onB.state.cookies, [cookie('local', 'stays', 'b.example'), cookie('sid', SECRET)]);
  assert.equal(onB.sets, 1);
  await hooks(b).opened(sessionOf(onB));
  assert.equal(onB.sets, 1, 'put in once');
  assert.deepEqual(await readdir(path.join(b.data, 'share')), [`browser-${MARA}.bin`], 'nothing waits any more');
  await calm();
  assert.ok(![...a.logged, ...b.logged].some((line) => line.includes(SECRET)), 'no value in a log');
  assert.ok(!JSON.stringify(net.calls.filter((call) => call.method === 'sync.units')).includes(SECRET), 'a unit names the state by its hash only');
  assert.deepEqual(unitCalls(net, 'browser').slice(0, 1), ['A>B']);
});

test('what I changed here since the last state stays when a state of my other home comes; an open profile takes it at once', async () => {
  const { a, b } = await pair();
  const onA = profile(state(cookie('sid', 'a1'), cookie('shop', 's1', 'shop.example')));
  const onB = profile(state());
  await hooks(a).closing(sessionOf(onA));
  await arrived(b, 'the state on B');
  await hooks(b).opened(sessionOf(onB));
  assert.deepEqual(onB.state.cookies, [cookie('sid', 'a1'), cookie('shop', 's1', 'shop.example')]);
  onB.state.cookies[0] = cookie('sid', 'fresh sign-in on B');
  onA.state = state(cookie('sid', 'a2, refreshed in the background on A'), cookie('shop', 's2', 'shop.example'));
  await hooks(a).closing(sessionOf(onA));
  await until(() => onB.sets === 2, 'the state put into the open profile');
  assert.deepEqual(onB.state.cookies, [cookie('sid', 'fresh sign-in on B'), cookie('shop', 's2', 'shop.example')]);
});

test('the same state does not travel twice; a changed one does; at home on one device nothing is read, kept or sent', async () => {
  const { net, a } = await pair();
  const onA = profile(state(cookie('sid', 'one')));
  await hooks(a).closing(sessionOf(onA));
  await calm();
  await hooks(a).closing(sessionOf(onA));
  await calm();
  assert.deepEqual(unitCalls(net, 'browser'), ['A>B']);
  onA.state = state(cookie('sid', 'two'));
  await hooks(a).closing(sessionOf(onA));
  await calm();
  assert.deepEqual(unitCalls(net, 'browser'), ['A>B', 'A>B']);

  const open = await pair([]); // no list: all of the person's own PCs
  await hooks(open.a).closing(sessionOf(profile(state(cookie('sid', 'one')))));
  await arrived(open.b, 'the state on the other own PC');
  assert.deepEqual(unitCalls(open.net, 'browser'), ['A>B']);

  const alone = await pair(['A']);
  const only = profile(state(cookie('sid', SECRET)));
  await hooks(alone.a).closing(sessionOf(only));
  await calm();
  assert.equal(only.reads, 0);
  assert.deepEqual(unitCalls(alone.net, 'browser'), []);
  assert.equal(existsSync(path.join(alone.a.data, 'share')), false);
});

test('a state that cannot be put in goes after three tries; until then the profile here waits for it, then its own state goes', async () => {
  const { a, b } = await pair();
  await hooks(a).closing(sessionOf(profile(state(cookie('sid', 'from A')))));
  await arrived(b, 'the state on B');
  const onB = profile(state(cookie('own', 'signed in on B', 'b.example')));
  (onB as { setStorageState: unknown }).setStorageState = async () => { throw new Error(`refused ${SECRET}`); };
  for (let i = 0; i < 2; i++) { await hooks(b).opened(sessionOf(onB)); await hooks(b).closing(sessionOf(onB)); }
  assert.equal(waiting(b), true, 'it still waits after two tries');
  await hooks(b).opened(sessionOf(onB));
  assert.equal(waiting(b), false, 'dropped after the third');
  await hooks(b).closing(sessionOf(onB));
  const onA = profile(state(cookie('sid', 'from A')));
  await until(async () => { await hooks(a).opened(sessionOf(onA)); return onA.state.cookies.length === 2; }, 'B\'s own sign-in on A');
  assert.deepEqual(onA.state.cookies, [cookie('sid', 'from A'), cookie('own', 'signed in on B', 'b.example')]);
  assert.ok(!b.logged.some((line) => line.includes(SECRET)), 'an error text never reaches a log');
});

test('a home that was off for several states still hears the sign-out', async () => {
  const net = new Net();
  const homes = ['B', 'C'];
  const a = await homePc(net, 'A', 'A', homes, false);
  const b = await homePc(net, 'B', 'A', homes, false);
  const c = await homePc(net, 'C', 'A', homes, false);
  link(a, b); link(a, c); link(b, c);
  await calm();
  const onA = profile(state(cookie('sid', 'x'), cookie('a', '1')));
  await hooks(a).closing(sessionOf(onA));
  await arrived(c, 'the state on C');
  const onC = profile(state());
  await hooks(c).opened(sessionOf(onC));
  await hooks(c).closing(sessionOf(onC));
  assert.equal(onC.state.cookies.length, 2);
  net.part(a, c); net.part(b, c); // C goes off
  onA.state = state(cookie('a', '1'));
  await hooks(a).closing(sessionOf(onA)); // the sign-out
  onA.state = state(cookie('a', '2'));
  await hooks(a).closing(sessionOf(onA)); // one more state after it
  await calm();
  for (const other of [a, b]) { net.together(other, c); other.sync.core.online('C'); c.sync.core.online(other.id); }
  await arrived(c, 'the latest state on C', 2);
  await hooks(c).opened(sessionOf(onC));
  assert.deepEqual(onC.state.cookies, [cookie('a', '2')]);
});

test('a sign-in kept after the sync had stopped (Autark quits) stands against an older state of the other home, also while the look through the files lasts', async () => {
  const { net, a, b } = await pair();
  const came = (pc: HomePc) => pc.logged.filter((line) => line.includes('browser state came')).length;
  const onA = profile(state(cookie('sid', 'one')));
  const onB = profile(state());
  await hooks(a).closing(sessionOf(onA));
  await arrived(b, 'the state on B');
  await hooks(b).opened(sessionOf(onB));
  await calm();
  const before = [came(a), came(b)];
  net.part(a, b);
  a.detach(); // the sync ends first, then the browser closes
  onB.state = state(cookie('sid', 'two, on B'));
  await hooks(b).closing(sessionOf(onB));
  for (const pc of [a, b]) pc.h.clock.advance(60_000);
  onA.state = state(cookie('sid', 'three, signed in on A'));
  await hooks(a).closing(sessionOf(onA));
  const end = gate();
  a.restart(undefined, [{ ...filesKind(a.h.services, { tap: () => () => {} }), refresh: () => end.passed }]);
  net.together(a, b);
  a.sync.core.online('B'); b.sync.core.online('A');
  await until(() => came(a) > before[0] || came(b) > before[1], 'a state on its way');
  end.open();
  await calm();
  await hooks(a).opened(sessionOf(onA));
  await hooks(b).opened(sessionOf(onB));
  assert.deepEqual([onA.state.cookies, onB.state.cookies], [[cookie('sid', 'three, signed in on A')], [cookie('sid', 'three, signed in on A')]]);
});

test('a leave sends the open browser\'s state now; a piece goes only to one of the agent\'s homes', async () => {
  const net = new Net();
  const a = await homePc(net, 'A', 'A', ['B'], false);
  const b = await homePc(net, 'B', 'A', ['B'], false);
  const c = await homePc(net, 'C', 'A', ['B'], false);
  link(a, b); link(a, c);
  await calm();
  const onA = profile(state(cookie('sid', 'mid-work')));
  await hooks(a).opened(sessionOf(onA));
  await homesNow(a.h.services, MARA);
  await arrived(b, 'the state on B');
  const onB = profile(state());
  await hooks(b).opened(sessionOf(onB));
  assert.deepEqual(onB.state.cookies, [cookie('sid', 'mid-work')]);
  assert.ok(!unitCalls(net, 'browser').some((call) => call.endsWith('>C')), 'nothing to a device that is no home');
  await assert.rejects(servePiece(a.h.services, { op: 'browser', agentId: MARA, sha: 'x', offset: 0 }, 'C'), /at home on/);
  await assert.rejects(servePiece(a.h.services, { op: 'browser', agentId: '../x', sha: 'x', offset: 0 }, 'B'), /at home on/);
  await assert.rejects(servePiece(a.h.services, { op: 'browser', agentId: MARA, sha: 'not-kept', offset: 0 }, 'B'), /not here/);
});

/** Let file work finish while setTimeout is mocked, but fail if the expected call never comes. */
async function turnsUntil(done: () => boolean, what: string) {
  for (let turn = 0; turn < 100_000 && !done(); turn++) await new Promise((resolve) => setImmediate(resolve));
  assert.ok(done(), what);
}

test('a late put-in finishes before a close saves the next change as the base', async (t) => {
  const { a, b } = await pair();
  // Drive the write ourselves, without the background announcements, to see exactly when it returns.
  const source = browserKind(a.h.services);
  const target = browserKind(b.h.services);
  await hooks(a).closing(sessionOf(profile(state(cookie('sid', 'one')))));
  const incoming = await source.read(MARA);
  assert.ok(incoming);
  const onB = profile(state());
  const session = sessionOf(onB);
  const answer = gate();
  const put = onB.setStorageState!;
  onB.setStorageState = async (next) => { await put(next); await answer.passed; };
  await hooks(b).opened(session);

  t.mock.timers.enable({ apis: ['setTimeout'] });
  const ctx = { s: b.h.services, first: false, from: b.sync.core.peer(a.id)!, at: b.h.clock.now() };
  let returned = false;
  const writing = Promise.resolve(target.write(MARA, incoming, ctx, false));
  const mark = () => { returned = true; };
  void writing.then(mark, mark);
  await turnsUntil(() => onB.sets === 1 || returned, 'the put-in started');
  if (returned) await writing; // surface a failed transfer here
  assert.equal(onB.sets, 1);
  t.mock.timers.tick(20_000); // the write stops waiting, not the put-in
  await turnsUntil(() => returned, 'the write gave the sync its turn back');
  assert.equal(await writing, undefined);

  onB.state = state(cookie('sid', 'two'));
  const closing = hooks(b).closing(session);
  answer.open();
  await turnsUntil(() => b.logged.some((line) => line.includes('browser state put in')), 'the late answer arrived');
  await closing;
  assert.equal(waiting(b), false);
  assert.equal((await target.read(MARA))?.d, digestOf(onB.state), 'the close kept the newer sign-in');
});

for (const [call, says] of [['storageState', 'browser state not kept'], ['setStorageState', 'browser state not put in']] as const) {
  test(`a browser that never answers (${call}) ends its job: the next state is still written here`, async (t) => {
    const { a, b } = await pair();
    const onA = profile(state(cookie('sid', 'one')));
    const onB = profile(state());
    if (call === 'setStorageState') { // a state waits on B, and putting it in hangs
      await hooks(a).closing(sessionOf(onA));
      await arrived(b, 'the first state on B');
    }
    let asked = 0;
    const real = onB[call];
    (onB as unknown as Record<string, unknown>)[call] = () => { asked++; return new Promise(() => {}); };
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const hook = call === 'storageState' ? hooks(b).closing(sessionOf(onB)) : hooks(b).opened(sessionOf(onB));
    await turnsUntil(() => asked > 0, call);
    t.mock.timers.tick(ANSWER_MS - 1);
    await hook; // whoever opens or closes the browser waited for less than that
    assert.ok(!b.logged.some((line) => line.includes(says)), 'a slow browser keeps its whole time');
    t.mock.timers.tick(1);
    t.mock.timers.reset();
    (onB as unknown as Record<string, unknown>)[call] = real;

    onA.state = state(cookie('sid', 'two'));
    await hooks(a).closing(sessionOf(onA));
    await until(() => b.logged.filter((line) => line.includes('browser state came')).length === (call === 'storageState' ? 1 : 2), 'the next state on B', 5_000);
    assert.ok(b.logged.some((line) => line.includes(says) && line.includes('timeout')), 'the log names what ended it');
    await calm();
    await hooks(b).opened(sessionOf(onB));
    assert.deepEqual(onB.state.cookies, [cookie('sid', 'two')]);
  });
}

test('the browser tells a profile\'s opening before its first page and its closing before the window goes', async () => {
  const data = await tmp('home-hooks-');
  const paths = { data, workspace: data };
  const order: string[] = [];
  const context = { ...profile(state()), close: async () => { order.push('context closed'); } } as unknown as ContextLike;
  profileHooks.set(paths, {
    opened: async (session) => { order.push(`opened ${session.agentId}`); },
    closing: async (session) => { order.push(`closing ${session.agentId}`); throw new Error('a failing hook never keeps a browser open'); },
  });
  const sessions = new BrowserSessions({ paths, log: { debug() {}, info() {}, warn() {}, error() {} }, launcher: async () => { order.push('launched'); return context; }, channel: () => 'chrome', closed: () => order.push('dropped') });
  await sessions.session('ag_1');
  order.push('session handed out');
  await sessions.close('ag_1');
  assert.deepEqual(order, ['launched', 'opened ag_1', 'session handed out', 'closing ag_1', 'dropped', 'context closed']);
});

// The page's half of agents.follow (24.12.2026, ui/lib/follow-work.ts): it holds the PC's list by numbered changes, asks for the
// whole list again whenever a number is missing, and follows only while somebody sees the page or talks on it.
// WorkFollow against a hand-played PC, then followWork on the page's own connection (a fake socket).
// Owns: these assertions only. Never: a real browser, socket or runtime (both halves together: rpc/follow-runs.test.ts).

import { mock, test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { signal } from '@preact/signals';
import type { ParamsOf, ResultOf } from '../../../src/shared/api/methods.ts';
import type { AgentActivity } from '../../../src/shared/model/runs.ts';
import { RpcError } from '../../../src/ui/lib/rpc-error.ts';
import { OLDEST_PC } from '../../../src/ui/lib/pc-floor.ts';
import { resetNativePort } from '../../../src/ui/pwa/native-port.ts';

type Ask = ParamsOf<'agents.follow'>;
type Answer = ResultOf<'agents.follow'>;

const run = (id: string, step?: string): AgentActivity => ({ agentId: 'ag_ava', runId: id, note: '', startedAt: 1, ...(step ? { step } : {}) });
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

/** The page's globals, put back after the test; `see` hides or shows the page, sockets collect what it sends. */
function pageGlobals(t: TestContext) {
  const globals = globalThis as Record<string, unknown>;
  const keys = ['window', 'document', 'location', 'WebSocket'] as const;
  const saved = keys.map((key) => [key, globals[key]] as const);
  const watching: Array<() => void> = [];
  const page = { visibilityState: 'visible', addEventListener: (name: string, fn: () => void) => { if (name === 'visibilitychange') watching.push(fn); } };
  const sockets: FakeSocket[] = [];
  class FakeSocket {
    readonly sent: Array<{ id: number; method: string; params?: unknown }> = [];
    onopen: (() => void) | null = null;
    onmessage: ((event: { data: string }) => void) | null = null;
    onclose: ((event: { code: number }) => void) | null = null;
    constructor() { sockets.push(this); }
    send(data: string) {
      const frame = JSON.parse(data) as { id: number; method: string; params?: unknown };
      if (frame.method === 'system.info') { this.say({ id: frame.id, result: { version: OLDEST_PC, deviceName: 'PC' } }); return; }
      if (frame.method) this.sent.push(frame);
    }
    say(frame: unknown) { this.onmessage?.({ data: JSON.stringify(frame) }); }
    close() { /* the fake never closes by itself */ }
  }
  globals.window = { addEventListener: () => undefined };
  globals.document = page;
  globals.location = { protocol: 'https:', host: 'phone.test', hash: '', pathname: '/', search: '' };
  globals.WebSocket = FakeSocket;
  resetNativePort();
  mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  t.after(() => {
    mock.timers.reset();
    resetNativePort();
    for (const [key, value] of saved) { if (value === undefined) delete globals[key]; else globals[key] = value; }
  });
  return { sockets, see: (seen: boolean) => { page.visibilityState = seen ? 'visible' : 'hidden'; for (const fn of watching) fn(); } };
}

/** A WorkFollow whose PC is played by hand: `asked` holds what it asked, `answer` and `fail` settle the ask with that index. */
async function played(t: TestContext) {
  pageGlobals(t);
  const { KEEP_MS, WorkFollow } = await import('../../../src/ui/lib/follow-work.ts');
  const asked: Ask[] = [];
  const settle: Array<{ resolve: (answer: Answer) => void; reject: (error: Error) => void }> = [];
  const shown: string[][] = [];
  const follow = new WorkFollow(
    (ask) => new Promise((resolve, reject) => { asked.push(ask); settle.push({ resolve, reject }); }),
    ({ active }) => shown.push(active.map((entry) => (entry.step ? `${entry.runId} ${entry.step}` : entry.runId))),
  );
  return {
    follow, asked, shown, KEEP_MS,
    answer: async (at: number, answer: Answer) => { settle[at]!.resolve(answer); await flush(); },
    fail: async (at: number, code: 'not_found' | 'forbidden' | 'rate_limited' | 'unavailable') => { settle[at]!.reject(new RpcError({ code, message: code })); await flush(); },
  };
}

test('the changes are laid over the list, each number once', async (t) => {
  const p = await played(t);
  p.follow.start(true);
  await p.answer(0, { n: 4, active: [run('a'), run('b')], open: [] });
  p.follow.changed({ n: 5, runs: [run('b', 'Reading')] });
  p.follow.changed({ n: 5, runs: [run('b', 'again')] });
  p.follow.changed({ n: 3, ended: ['a'] });
  p.follow.changed({ n: 6, runs: [run('c')], ended: ['a'] });
  assert.deepEqual(p.shown, [['a', 'b'], ['a', 'b Reading'], ['b Reading', 'c']]);
  assert.deepEqual(p.asked, [{ on: true }]);
});

test('a missing number: the whole list again, and what comes until then is laid over it', async (t) => {
  const p = await played(t);
  p.follow.start(true);
  await p.answer(0, { n: 0, active: [run('a')] });
  p.follow.changed({ n: 2, runs: [run('b')] }); // 1 – "a ended" – got lost
  assert.deepEqual(p.asked, [{ on: true }, { on: true }]);
  p.follow.changed({ n: 5, ended: ['b'] }); // these two came before the list, the later one first
  p.follow.changed({ n: 4, runs: [run('c')] });
  await p.answer(1, { n: 3, active: [run('b')] });
  assert.deepEqual(p.shown, [['a'], ['b'], ['b', 'c'], ['c']]);
  assert.equal(p.asked.length, 2);
});

test('a lost last change shows at the renewal: a working mark never stays on', async (t) => {
  const p = await played(t);
  p.follow.start(true);
  await p.answer(0, { n: 0, active: [run('a')] });
  mock.timers.tick(p.KEEP_MS);
  assert.deepEqual(p.asked[1], { on: true, keep: true });
  await p.answer(1, { n: 0 });
  assert.equal(p.asked.length, 2, 'nothing was lost');
  mock.timers.tick(p.KEEP_MS);
  await p.answer(2, { n: 1 }); // the PC sent "a ended" as 1, it never came
  assert.deepEqual(p.asked[3], { on: true });
  await p.answer(3, { n: 1, active: [] });
  assert.deepEqual(p.shown, [['a'], []]);
});

test('a renewal the PC answers with the whole list (it had given up) is that list', async (t) => {
  const p = await played(t);
  p.follow.start(true);
  await p.answer(0, { n: 0, active: [run('a')] });
  mock.timers.tick(p.KEEP_MS);
  await p.answer(1, { n: 2, active: [run('b')] });
  p.follow.changed({ n: 3, ended: ['b'] });
  assert.deepEqual(p.shown, [['a'], ['b'], []]);
});

test('a renewal answered with the whole list and a lower number (the PC counts anew): it asks once more and shows that list', async (t) => {
  const p = await played(t);
  p.follow.start(true);
  await p.answer(0, { n: 500, active: [run('a')] });
  mock.timers.tick(p.KEEP_MS);
  await p.answer(1, { n: 0, active: [run('b')] });
  assert.deepEqual(p.asked.slice(2), [{ on: true }]);
  await p.answer(2, { n: 0, active: [run('b')] });
  p.follow.changed({ n: 1, runs: [run('c')] });
  assert.deepEqual(p.shown, [['a'], ['b'], ['b', 'c']]);
  assert.equal(p.asked.length, 3);
});

test('hidden, it says so and is quiet: no renewal, no answer or change of before counts; seen again it asks for the whole list', async (t) => {
  const p = await played(t);
  p.follow.start(true);
  await p.answer(0, { n: 0, active: [run('a')] });
  p.follow.want(false);
  p.follow.want(false);
  assert.deepEqual(p.asked.slice(1), [{ on: false }]);
  p.follow.changed({ n: 1, ended: ['a'] });
  await p.answer(1, { n: 1 });
  mock.timers.tick(p.KEEP_MS * 5);
  assert.deepEqual([p.asked.length, p.shown], [2, [['a']]]);
  p.follow.want(true);
  p.follow.want(false);
  p.follow.want(true); // quick looks: only the newest ask's answer counts
  assert.deepEqual(p.asked.slice(2), [{ on: true }, { on: false }, { on: true }]);
  await p.answer(2, { n: 1, active: [run('old')] });
  await p.answer(4, { n: 1, active: [run('b')] });
  assert.deepEqual(p.shown, [['a'], ['b']]);
});

for (const code of ['not_found', 'forbidden'] as const) {
  test(`an older PC does not know the call (${code}): it is not asked again until the next connection`, async (t) => {
    const p = await played(t);
    p.follow.start(true);
    await p.fail(0, code);
    p.follow.want(false);
    p.follow.want(true);
    p.follow.reload();
    mock.timers.tick(p.KEEP_MS * 3);
    assert.equal(p.asked.length, 1);
    p.follow.start(true); // the PC was updated meanwhile
    assert.equal(p.asked.length, 2);
  });
}

test('too many calls at once: it asks again; a lost connection waits for the next one', async (t) => {
  const p = await played(t);
  p.follow.start(true);
  await p.fail(0, 'rate_limited');
  mock.timers.tick(2_000);
  assert.deepEqual(p.asked, [{ on: true }, { on: true }]);
  await p.fail(1, 'unavailable');
  mock.timers.tick(p.KEEP_MS * 3);
  assert.equal(p.asked.length, 2);
});

test('a reload asks for the whole list again, but not while one is on its way', async (t) => {
  const p = await played(t);
  p.follow.start(true);
  p.follow.reload();
  assert.equal(p.asked.length, 1);
  await p.answer(0, { n: 0, active: [run('a')] });
  p.follow.reload();
  assert.deepEqual(p.asked, [{ on: true }, { on: true }]);
});

test('on the page: first thing on every connection, off when hidden, on while a call runs, nothing left over from the time without one, and the list reaches the signals', async (t) => {
  const { sockets, see } = pageGlobals(t);
  const { followWork, KEEP_MS } = await import('../../../src/ui/lib/follow-work.ts');
  const { rpc } = await import('../../../src/ui/lib/rpc.ts');
  const { activity } = await import('../../../src/ui/lib/store.ts');
  const { openWork } = await import('../../../src/ui/lib/working.ts');
  const calling = signal(false);
  rpc.subscribe(['org']);
  followWork(() => calling.value);
  rpc.start();
  const first = sockets[0]!;
  first.onopen!();
  await flush();
  const follows = (socket = sockets.at(-1)!) => socket.sent.filter((frame) => frame.method === 'agents.follow');
  assert.deepEqual(first.sent.map((frame) => frame.method).slice(0, 2), ['agents.follow', 'events.subscribe'], 'before its topics: no whole list comes first');
  first.say({ id: follows()[0]!.id, result: { n: 0, active: [run('a')], open: [{ agentId: 'ag_lea', open: 2 }] } });
  await flush();
  assert.deepEqual([activity.value.map((entry) => entry.runId), openWork.value], [['a'], [{ agentId: 'ag_lea', open: 2 }]]);
  first.say({ event: 'activity.changed', data: { n: 1, runs: [run('b')] } });
  assert.deepEqual([activity.value.map((entry) => entry.runId), openWork.value.length], [['a', 'b'], 1], '`open` stays when it is not named');

  see(false);
  await flush();
  assert.deepEqual(follows().map((frame) => frame.params), [{ on: true }, { on: false }]);
  calling.value = true; // a call begins behind the dark screen: its voice says who works
  await flush();
  assert.deepEqual(follows().at(-1)!.params, { on: true });
  calling.value = false;
  await flush();
  assert.deepEqual(follows().at(-1)!.params, { on: false });

  first.onclose!({ code: 1006 });
  see(true); // seen while there is no connection: the next one says it
  mock.timers.tick(2_000);
  const second = sockets.at(-1)!;
  assert.notEqual(second, first);
  assert.equal(follows(first).length, 4);
  second.onopen!();
  await flush();
  assert.deepEqual(follows(second).map((frame) => frame.params), [{ on: true }]);

  for (const seen of [true, false]) { // a renewal comes due without a connection: the next one says only what holds then
    const before = sockets.at(-1)!;
    before.say({ id: follows()[0]!.id, result: { n: 0, active: [run('c')] } });
    await flush();
    mock.timers.tick(KEEP_MS - 500);
    before.onclose!({ code: 1006 });
    mock.timers.tick(600);
    see(seen);
    assert.notEqual(sockets.at(-1), before);
    sockets.at(-1)!.onopen!();
    await flush();
    assert.deepEqual(follows().map((frame) => frame.params), [{ on: seen }]);
  }

  see(true);
  const last = sockets.at(-1)!;
  last.say({ id: follows()[1]!.id, error: { code: 'rate_limited', message: 'Too many calls.' } });
  await flush();
  last.onclose!({ code: 1006 });
  mock.timers.tick(2_100); // the second try comes due without a connection, too
  see(false);
  assert.notEqual(sockets.at(-1), last);
  sockets.at(-1)!.onopen!();
  await flush();
  assert.deepEqual(follows().map((frame) => frame.params), [{ on: false }]);
});

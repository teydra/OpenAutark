// The look through what is no table (devices/sync/pull.ts look, looks.ts) when it takes long or never ends: a phone or
// browser hears of a new line and gets it all the same; another PC waits for the short part of the look, not for the files,
// which follow by themselves (only incoming files wait for them); however many PC links come up, one look runs and
// one waits behind it, the same for the files; and the log says at which kind a look stands.
// Owns: these assertions. Never: a real channel, file scan (sync-late-files.test.ts) or keychain.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { agent } from '../chat/harness.ts';
import { CHANGED_METHOD, PULL_METHOD, type Page } from '../../../src/runtime/devices/sync/pull.ts';
import type { FeedPage } from '../../../src/shared/api/methods-receipts.ts';
import type { DeviceEntry } from '../../../src/runtime/numbers/types.ts';
import { PhoneUnits, type UnitBackend } from '../../../src/ui/pwa/units.ts';
import { PAGE_KINDS } from '../../../src/ui/pwa/unit-views.ts';
import { gate, link, makePc, Net, record, settle, slow, type Pc } from './sync-net.ts';
import { until } from './sync-kinds-rig.ts';

/** What `promise` came to; 'waits' when it did not end within a moment. */
const soon = <T>(promise: Promise<T>): Promise<T | 'waits'> => Promise.race([promise, new Promise<'waits'>((go) => { setTimeout(() => go('waits'), 50); })]);

/** `pc` knows a device of its owner's: a phone, a browser or another PC. */
function knows(pc: Pc, id: string, kind: DeviceEntry['kind']): void {
  pc.repo.upsert(record(id, { kind: kind === 'web' ? 'browser' : kind }));
  pc.numbers.know({ list: 'devices', entry: { n: 2, user: 1, kind, name: id, key: `key_${id}`, commOnly: false, addedAt: pc.h.clock.now() } });
}

/** A chat with Mara on `pc`; returns what writes a line in it. */
function chatOn(pc: Pc): (body: string) => { id: string } {
  pc.h.org.add(agent('ag_mara', 'Mara'));
  const chat = pc.h.chats.create({ agentIds: ['ag_mara'], createdBy: 'human' });
  return (body) => pc.h.chats.send({ conversationId: chat.id, authorId: 'human', body });
}

/** The phone app's own store of lines (ui/pwa/units.ts), asking `pc` as `id`. */
function appOf(pc: Pc, id: string): { units: PhoneUnits; bodies(): Promise<unknown[]> } {
  const data = new Map<string, unknown>();
  const backend: UnitBackend = {
    get: async (key) => data.get(key), set: async (key, value) => { data.set(key, value); }, delete: async (key) => { data.delete(key); },
    entries: async (prefix) => [...data].filter(([key]) => key.startsWith(prefix)),
  };
  const units = new PhoneUnits(backend, async (ask) => JSON.parse(JSON.stringify(await pc.sync.core.serve(ask, id))) as FeedPage);
  return { units, bodies: async () => (await units.read('messages')).map((row) => row.s?.body) };
}

for (const kind of ['phone', 'web'] as const) {
  test(`a ${kind} hears of a new line and gets it while a look never ends`, async () => {
    const net = new Net();
    const scan = gate();
    const pc = makePc(net, 'dev_a', { more: [slow('slow-files', { refresh: () => scan.passed })] });
    const other = makePc(net, 'dev_app', { kind });
    knows(pc, 'dev_app', kind);
    const app = appOf(pc, 'dev_app');
    let told = 0;
    other.handlers.set(CHANGED_METHOD, async () => { told++; void app.units.pull(); return { ok: true }; });
    const say = chatOn(pc);
    pc.sync.core.online('dev_app');
    await settle();
    const before = told;
    say('Hello');
    await settle();
    assert.ok(told > before, 'it is told that there is something new');
    assert.deepEqual(await app.bodies(), ['Hello'], 'and the PC answers what it asks for');
    scan.open();
    pc.detach(); other.detach();
  });
}

test('another PC still waits for the short part of the look: what that finds is in the answer', async () => {
  const scan = gate();
  const pc = makePc(new Net(), 'dev_a', { more: [slow('slow-files', { refresh: () => scan.passed })] });
  knows(pc, 'dev_b', 'pc');
  const line = chatOn(pc)('Hello');
  const asked = pc.sync.core.serve({ who: ['human:ceo', 'human:ceo'] }, 'dev_b');
  assert.equal(await soon(asked), 'waits');
  scan.open();
  const page = await soon(asked) as Page;
  assert.ok(page.rows.some((row) => row.k === 'messages' && row.id === line.id));
  assert.ok(pc.sync.core.feed.get('slow-files', 'one'), 'the look had ended');
  pc.detach();
});

test('every kind a phone keeps is noted when the sync starts, before any look ends – also what an app from before the list wrote', async () => {
  const pc = makePc(new Net(), 'dev_a', { more: [slow('slow-files', { refresh: () => new Promise(() => {}) })] });
  knows(pc, 'dev_app', 'phone');
  pc.detach();
  const { h } = pc;
  h.db.run('DELETE FROM feed');
  h.db.run(`INSERT INTO people (id, name, status, scopes, created_at, updated_at) VALUES ('per_isa', 'Isa', 'invited', '{}', 1, 1)`);
  h.db.run(`INSERT INTO agents (id, name, avatar, created_by, created_at, updated_at) VALUES ('ag_mara', 'Mara', '{}', 'human', 1, 1)`);
  const line = chatOn(pc)('Hello');
  const chat = h.db.get<{ id: string; seq: number }>('SELECT conversation_id AS id, seq FROM messages WHERE id = ?', [line.id])!;
  h.chats.markRead(chat.id, 'human', chat.seq);
  h.tasks.create({ title: 'Call the plumber', assigneeKind: 'human', createdBy: 'human' });
  assert.equal(h.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM feed')!.n, 0, 'nothing noted while there was no list');
  const page = await soon(pc.restart().core.serve({}, 'dev_app')); // asked in the same moment the sync starts
  assert.notEqual(page, 'waits');
  assert.deepEqual([...new Set((page as Page).rows.map((row) => row.k))].sort(), [...PAGE_KINDS].sort());
  pc.detach();
});

for (const kind of ['phone', 'web'] as const) {
  test(`reconnecting a ${kind} does not queue a fresh scan of the PC's folders`, async (t) => {
    const end = gate();
    let scans = 0;
    const files = slow('folder_files', { unlisted: () => { scans++; return []; } });
    delete files.async; // the folder index is checked synchronously
    const pc = makePc(new Net(), 'dev_a', { more: [files, slow('slow-files', { refresh: () => end.passed })] });
    t.after(() => { end.open(); pc.detach(); });
    const { core } = pc.sync;
    knows(pc, 'dev_app', kind);
    const ready = core.ready;
    assert.equal(scans, 1, 'startup scan');
    const reconnect = () => { core.offline('dev_app'); core.online('dev_app'); };
    for (let i = 0; i < 10; i++) reconnect();
    end.open();
    await core.ready;
    reconnect();
    await core.ready;
    assert.equal(core.ready, ready, 'no scan queued during or after startup');
    assert.equal(scans, 1);
  });
}

test('ten PC link-ups while a look runs: one more look, after it, and it finds what was saved without an event', async () => {
  const net = new Net();
  const end = gate();
  const saved = ['one'];
  let looks = 0;
  let running = 0;
  let most = 0;
  const pc = makePc(net, 'dev_a', { more: [
    slow('quick-files', { keys: () => [...saved] }),
    slow('slow-files', { refresh: async () => { looks++; most = Math.max(most, ++running); await end.passed; running--; } }),
  ] });
  const { core } = pc.sync;
  knows(pc, 'dev_app', 'pc');
  await settle();
  assert.ok(core.feed.get('quick-files', 'one'));
  saved.push('two'); // the look is past this kind already
  for (let i = 0; i < 10; i++) core.online('dev_app');
  await new Promise<void>((go) => { setImmediate(go); }); // a PC pull waits for the gate, so the mesh cannot settle yet
  assert.equal(looks, 1, 'none begins while one runs');
  const ready = core.ready; // what a pull after these link-ups waits for
  end.open();
  await ready;
  assert.equal(looks, 2, 'one for all ten');
  assert.ok(core.feed.get('quick-files', 'two'), 'and it was over before the pull went on');
  core.online('dev_app');
  await core.ready;
  assert.equal(looks, 3, 'a later link-up asks for its own');
  assert.equal(most, 1);
  pc.detach();
});

test('a look that stays at one kind says which one while it still stands there, once', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const turn = () => new Promise((go) => { setImmediate(go); });
  const ends = [gate(), gate()];
  const said: unknown[] = [];
  const pc = makePc(new Net(), 'dev_a');
  pc.detach();
  pc.h.services.log.warn = (text: string, data?: unknown) => { said.push([text, data]); };
  let looks = 0;
  const kinds = [slow('quick-files', {}), slow('slow-files', { refresh: () => (looks++ ? Promise.resolve() : ends[0].passed) }), slow('slow-keys', { refresh: () => ends[1].passed })];
  const { core } = pc.restart(undefined, kinds);
  await turn();
  t.mock.timers.tick(59_999);
  assert.deepEqual(said, []);
  t.mock.timers.tick(1);
  assert.deepEqual(said, [['sync: a look takes long, other PCs wait for it', { kind: 'slow-files', seconds: 60 }]]);
  t.mock.timers.tick(3_600_000);
  assert.equal(said.length, 1);
  ends[0].open();
  await turn();
  t.mock.timers.tick(60_000);
  assert.deepEqual(said.slice(1), [['sync: a look takes long, other PCs wait for it', { kind: 'slow-keys', seconds: 60 }]], 'the kind it stands at now, not only the first slow one');
  ends[1].open();
  await core.ready;
  t.mock.timers.tick(3_600_000);
  assert.equal(said.length, 2, 'nothing once it ended');
  pc.detach();
});

for (const part of [{}, { late: true }] as const) {
  test(`a sync that was switched off while a look stands ${'late' in part ? 'at its files ' : ''}says nothing more`, async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const said: unknown[] = [];
    const pc = makePc(new Net(), 'dev_a', { more: [slow('slow-files', { ...part, refresh: () => new Promise(() => {}) })] });
    pc.h.services.log.warn = (text: string) => { said.push(text); };
    await new Promise((go) => { setImmediate(go); });
    pc.detach();
    t.mock.timers.tick(3_600_000);
    assert.deepEqual(said, []);
  });
}

/** Whether `from` answered `to` with a line of `kind` (that one, when `id` is given). */
const answered = (net: Net, from: Pc, to: Pc, kind: string, id?: string) => net.calls.some((call) => call.method === 'rows' && call.from === from.id && call.to === to.id
  && (call.params as Page).rows.some((row) => row.k === kind && (id === undefined || row.id === id)));

/** Two PCs that had each other's lines once. Then `which` starts again, and its look through the files stands until `end` opens; it finds `found`. */
async function linkedOnce(t: TestContext, which: 'a' | 'b', found: string[] = []) {
  const net = new Net();
  const none = () => [slow('file', { late: true, keys: () => [] })];
  const pcs = { a: makePc(net, 'dev_a', { more: none() }), b: makePc(net, 'dev_b', { more: none() }) };
  const end = gate();
  t.after(() => { end.open(); pcs.a.detach(); pcs.b.detach(); });
  link(pcs.a, pcs.b);
  await settle();
  pcs[which].restart(undefined, [slow('file', { late: true, keys: () => found, refresh: () => end.passed })]);
  net.calls.length = 0;
  pcs.a.sync.core.online('dev_b'); pcs.b.sync.core.online('dev_a');
  return { net, ...pcs, end };
}

for (const [which, whose] of [['a', 'the PC that is asked'], ['b', 'the PC that asks']] as const) {
  test(`a pull waits for the files on ${whose}, even with no new lines to announce at the end`, async (t) => {
    const { a, b, end } = await linkedOnce(t, which);
    let complete = false;
    b.sync.core.onPulled(() => { complete = true; });
    const pulled = b.sync.core.pull(a.id);
    assert.equal(await soon(pulled), 'waits');
    assert.equal(complete, false);
    end.open();
    await until(() => complete, 3000);
    assert.ok(complete, 'the pull resumed by itself');
    assert.equal(await soon(pulled), true);
  });

  test(`a new line reaches another PC while the look through the files never ends on ${whose}, also after a link-up`, async (t) => {
    const { net, a, b } = await linkedOnce(t, which);
    const say = chatOn(a);
    const one = say('Hello');
    await until(() => answered(net, a, b, 'messages', one.id), 3000);
    assert.ok(answered(net, a, b, 'messages', one.id));
    net.part(a, b);
    const two = say('Again');
    net.together(a, b);
    a.sync.core.online('dev_b'); b.sync.core.online('dev_a');
    await until(() => answered(net, a, b, 'messages', two.id), 3000);
    assert.ok(answered(net, a, b, 'messages', two.id));
  });
}

test('what the look through the files finds goes to the other PC once it ended, with nothing else to bring it', async (t) => {
  const { net, a, b, end } = await linkedOnce(t, 'a', ['one']);
  await until(() => net.calls.some((call) => call.from === 'dev_b' && call.method === PULL_METHOD), 3000);
  await soon(new Promise(() => {}));
  assert.equal(answered(net, a, b, 'file'), false, 'nobody waited for it');
  end.open();
  await until(() => answered(net, a, b, 'file', 'one'), 3000);
  assert.ok(answered(net, a, b, 'file', 'one'));
});

test('a first pull gets chats and ordinary lines before the local file scan ends', async (t) => {
  const net = new Net();
  const end = gate();
  const a = makePc(net, 'dev_a');
  const b = makePc(net, 'dev_b', { more: [slow('file', { late: true, refresh: () => end.passed })] });
  t.after(() => { end.open(); a.detach(); b.detach(); });
  const message = chatOn(a)('First');
  link(a, b);
  const rows = gate();
  b.sync.core.onPulled(() => rows.open(), 'logins');
  const pulled = b.sync.core.pull(a.id);
  await rows.passed;
  assert.ok(b.sync.core.feed.get('messages', message.id));
  assert.ok(net.calls.some((call) => call.from === b.id && call.method === PULL_METHOD && !(call.params as { chatsFirst?: boolean }).chatsFirst));
  assert.equal(b.sync.core.feed.get('file', 'one'), undefined);
  end.open();
  await b.sync.core.looked;
  assert.equal(await pulled, true);
  assert.equal(b.sync.core.feed.get('file', 'one')?.l, 0);
});

test('looks through the files: one runs and one waits, however many PC links come up, and that one finds what was saved meanwhile', async () => {
  const end = gate();
  const saved = ['one'];
  let looks = 0;
  let running = 0;
  let most = 0;
  const pc = makePc(new Net(), 'dev_a', { more: [slow('slow-files', {
    late: true, keys: () => [...saved], refresh: async () => { looks++; most = Math.max(most, ++running); await end.passed; running--; },
  })] });
  const { core } = pc.sync;
  knows(pc, 'dev_app', 'pc');
  await core.ready;
  for (let i = 0; i < 5; i++) { core.online('dev_app'); await core.ready; }
  assert.equal(looks, 1, 'the short part of each look ended, and none of them began with the files');
  assert.equal(await soon(core.looked), 'waits');
  saved.push('two');
  end.open();
  await core.looked;
  assert.equal(looks, 2, 'one for all five');
  assert.equal(most, 1);
  assert.ok(core.feed.get('slow-files', 'two'));
  pc.detach();
});

test('the log tells a look that stands at its files from one that other PCs wait for, each once', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const turn = () => new Promise((go) => { setImmediate(go); });
  const said: unknown[] = [];
  const end = gate();
  const pc = makePc(new Net(), 'dev_a');
  pc.detach();
  pc.h.services.log.warn = (text: string, data?: unknown) => { said.push([text, data]); };
  let looks = 0;
  const { core } = pc.restart(undefined, [slow('slow-files', { late: true, refresh: () => end.passed }), slow('slow-keys', { refresh: () => (looks++ ? end.passed : Promise.resolve()) })]);
  knows(pc, 'dev_app', 'pc');
  await turn();
  t.mock.timers.tick(30_000);
  core.online('dev_app');
  await turn();
  t.mock.timers.tick(30_000);
  assert.deepEqual(said, [['sync: a look takes long, its files reach other PCs later', { kind: 'slow-files', seconds: 60 }]]);
  t.mock.timers.tick(30_000);
  assert.deepEqual(said.slice(1), [['sync: a look takes long, other PCs wait for it', { kind: 'slow-keys', seconds: 60 }]]);
  end.open();
  await turn();
  t.mock.timers.tick(3_600_000);
  assert.equal(said.length, 2);
  pc.detach();
});

test('a look that fails at its files says so in the log, and the next one runs', async () => {
  const said: string[] = [];
  const saved = ['one'];
  const pc = makePc(new Net(), 'dev_a', { more: [slow('slow-files', { late: true, keys: () => [...saved] })] });
  const { core } = pc.sync;
  knows(pc, 'dev_app', 'pc');
  await core.looked;
  pc.h.services.log.warn = (text: string) => { said.push(text); };
  const names = core.feed.names.bind(core.feed);
  let asked = 0;
  core.feed.names = () => { if (++asked < 2) return names(); core.feed.names = names; throw new Error('database is locked'); }; // the short part asks first
  saved.push('two');
  core.online('dev_app');
  await core.looked;
  assert.deepEqual(said, ['sync: the look did not end']);
  assert.equal(core.feed.get('slow-files', 'two'), undefined);
  core.online('dev_app');
  await core.looked;
  assert.ok(core.feed.get('slow-files', 'two'));
  pc.detach();
});

test('a look that fails in its first step says so in the log; whoever waited goes on, and the next one runs', async () => {
  const said: string[] = [];
  const saved = ['one'];
  const pc = makePc(new Net(), 'dev_a', { more: [slow('quick-files', { keys: () => [...saved] })] });
  const { core } = pc.sync;
  knows(pc, 'dev_app', 'pc');
  await core.ready;
  pc.h.services.log.warn = (text: string) => { said.push(text); };
  const names = core.feed.names.bind(core.feed);
  core.feed.names = () => { core.feed.names = names; throw new Error('database is locked'); };
  core.online('dev_app');
  await core.ready;
  assert.deepEqual(said, ['sync: the look did not end']);
  saved.push('two');
  core.online('dev_app');
  await core.ready;
  assert.ok(core.feed.get('quick-files', 'two'));
  pc.detach();
});

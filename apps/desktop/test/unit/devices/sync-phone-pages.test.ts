// How a phone or browser goes through a PC's change list (devices/sync/serve.ts): past the lines of what it does not keep
// in one step, without missing one it does keep – not between them, not at a full page and not one noted while an answer
// is being read. Another PC gets every line as before.
// Owns: these assertions. Never: a real channel or the look (sync-looks.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent } from '../chat/harness.ts';
import { CHANGED_METHOD } from '../../../src/runtime/devices/sync/notices.ts';
import { behindOf, syncHealth } from '../../../src/runtime/devices/sync/health.ts';
import type { Ask, Page } from '../../../src/runtime/devices/sync/serve.ts';
import type { FeedPage } from '../../../src/shared/api/methods-receipts.ts';
import type { DeviceEntry } from '../../../src/runtime/numbers/types.ts';
import { PhoneUnits, type UnitBackend } from '../../../src/ui/pwa/units.ts';
import { link, makePc, Net, record, settle, slow, type Pc } from './sync-net.ts';

const APP = 'dev_app';
const PC_ASKS: Ask = { who: ['human:ceo', 'human:ceo'] };

/** A PC with a chat, and a device of its owner's that asks it; `files`: notes that many lines of a kind no phone keeps. */
async function company(kind: DeviceEntry['kind'], pageSize: number) {
  // Stub the manifest, not the rule for sharing it: 'file' goes between CEO PCs, an unknown kind does not.
  const net = new Net();
  const pc = makePc(net, 'dev_a', { pageSize, more: [slow('file', { keys: () => [] }), slow('many-files', { keys: () => [] })] });
  pc.repo.upsert(record(APP, { kind: kind === 'web' ? 'browser' : kind }));
  pc.numbers.know({ list: 'devices', entry: { n: 2, user: 1, kind, name: APP, key: `key_${APP}`, commOnly: false, addedAt: pc.h.clock.now() } });
  pc.h.org.add(agent('ag_mara', 'Mara'));
  const chat = pc.h.chats.create({ agentIds: ['ag_mara'], createdBy: 'human' });
  await settle();
  let made = 0;
  return {
    pc, net,
    say: (body: string) => pc.h.chats.send({ conversationId: chat.id, authorId: 'human', body }),
    files: (count: number) => { for (let i = 0; i < count; i++) pc.sync.core.feed.touch('file', `f${++made}`, { gone: false, h: 'h', by: 'dev_a' }); },
    ask: (ask: Ask) => pc.sync.core.serve(ask, APP) as Promise<Page>,
  };
}

/** The phone app's own store of lines (ui/pwa/units.ts), asking `pc`; `asked`: the positions it asked after. */
function appOf(pc: Pc, onAnswer?: (n: number) => void) {
  const data = new Map<string, unknown>();
  const backend: UnitBackend = {
    get: async (key) => data.get(key), set: async (key, value) => { data.set(key, value); }, delete: async (key) => { data.delete(key); },
    entries: async (prefix) => [...data].filter(([key]) => key.startsWith(prefix)),
  };
  const asked: number[] = [];
  const units = new PhoneUnits(backend, async (ask) => {
    asked.push(ask.after ?? 0);
    const page = await pc.sync.core.serve(ask, APP);
    onAnswer?.(asked.length);
    return JSON.parse(JSON.stringify(page)) as FeedPage;
  });
  return { units, asked, bodies: async () => (await units.read('messages')).map((row) => row.s?.body).sort() };
}

for (const kind of ['phone', 'web'] as const) {
  test(`a ${kind} goes past 300 lines it does not keep in one step and has every line of the chat`, async () => {
    const { pc, say, files } = await company(kind, 10);
    files(100); say('one'); files(100); say('two'); files(100);
    const app = appOf(pc);
    await app.units.pull();
    assert.deepEqual(await app.bodies(), ['one', 'two']);
    assert.equal(app.units.filled.value, true, 'and knows that this is all');
    assert.ok(app.asked.length <= 4, `asked ${app.asked.length} times`);
    assert.equal(app.asked.at(-1), pc.sync.core.feed.latest(), 'the PC knows that it is at the end');

    const before = app.asked.length;
    files(100); // new files alone: nothing for it
    await app.units.pull();
    assert.equal(app.asked.length - before, 2, 'one step to the end, and the PC hears of it');
    say('three');
    await app.units.pull();
    assert.deepEqual(await app.bodies(), ['one', 'three', 'two']);
    pc.detach();
  });
}

for (const kind of ['phone', 'web'] as const) {
  test(`a ${kind} finishes while folders change between every answer, then wakes for a chat`, async (t) => {
    const { pc, net, say } = await company(kind, 500);
    const client = makePc(net, APP, { kind });
    t.after(() => { pc.detach(); client.detach(); });
    const core = pc.sync.core;
    let made = 0;
    const indexing = () => {
      core.feed.touch('folder_files', `docs/member/${++made}`, { gone: false, h: 'h', by: pc.id });
      core.feed.touch('folders', 'docs/member/state', { gone: false, h: String(made), by: pc.id });
    };
    say('first');
    const app = appOf(pc, (n) => {
      assert.ok(n <= 8, 'kept asking after every chat had arrived');
      indexing(); // between the answer and its acknowledgement, including the final one
      if (n === 1) { core.offline(APP); core.online(APP); }
    });
    core.online(APP);
    await app.units.pull();
    assert.equal(app.units.filled.value, true);
    assert.deepEqual(await app.bodies(), ['first']);
    const [health] = syncHealth(pc.h.services);
    assert.equal(health.behind, 0);
    const device = { ...pc.repo.get(APP)!, n: health.n };
    const behind = () => behindOf(pc.h.db, device, health.linkedAt! + 600_000);
    assert.deepEqual(behind(), {});

    const wakes: number[] = [];
    client.handlers.set(CHANGED_METHOD, async () => { wakes.push(made); await app.units.pull(); return { ok: true }; });
    core.offline(APP);
    indexing(); core.online(APP);
    await settle();
    for (let n = 0; n < 3; n++) { indexing(); core.poke(); await settle(); }
    assert.equal(wakes.length, 0, 'folder indexing alone needs no pull');
    say('second');
    indexing(); // the last change is NOT the chat
    assert.deepEqual(behind(), { behindSince: health.linkedAt });
    await settle();
    assert.equal(wakes.length, 1);
    assert.deepEqual(await app.bodies(), ['first', 'second']);
    indexing(); core.poke(); await settle();
    assert.equal(wakes.length, 1, 'quiet again after the chat');

    net.part(pc, client);
    indexing(); say('third'); indexing();
    await settle();
    assert.equal(wakes.length, 1);
    net.together(pc, client);
    core.online(APP); // no new message or manual pull to rescue the one sent while disconnected
    indexing();
    await settle();
    assert.equal(wakes.length, 2, 'one wake on reconnect for the chat between folder writes');
    assert.deepEqual(await app.bodies(), ['first', 'second', 'third']);
  });
}

test('a chat can take the place of a folder write that was rolled back', async (t) => {
  const { pc, say } = await company('phone', 500);
  t.after(() => pc.detach());
  const app = appOf(pc);
  await app.units.pull();
  const feed = pc.sync.core.feed;
  const after = feed.latest();
  assert.throws(() => pc.h.db.tx(() => {
    feed.touch('folder_files', 'docs/member/temp', { gone: false, h: 'h', by: pc.id });
    assert.equal(feed.onlyFolders(after, feed.latest()), true);
    throw new Error('rollback');
  }), /rollback/);
  assert.equal(feed.latest(), after);
  say('after rollback');
  assert.equal(feed.onlyFolders(after, after + 1), false);
  assert.ok(syncHealth(pc.h.services)[0].behind > 0);
  await app.units.pull();
  assert.deepEqual(await app.bodies(), ['after rollback']);
});

test('more lines for a phone than an answer takes: the next answer goes on where this one ended', async () => {
  const { pc, say, files } = await company('phone', 3);
  const bodies = Array.from({ length: 10 }, (_, i) => `line ${i}`);
  for (const body of bodies) { say(body); files(5); }
  const app = appOf(pc);
  await app.units.pull();
  assert.deepEqual(await app.bodies(), bodies);
  pc.detach();
});

test('an answer cut at its size does not go to the end of the list', async () => {
  const { pc, say } = await company('phone', 500);
  say('a'.repeat(1_100_000)); say('after it');
  const first = await pc.sync.core.serve({}, APP);
  assert.ok(!first.rows.some((row) => row.s?.body === 'after it'), 'the size ended it');
  assert.equal(first.more, true);
  const app = appOf(pc);
  await app.units.pull();
  assert.ok((await app.bodies()).includes('after it'));
  pc.detach();
});

test('a line noted while an answer is being read comes with the next one', async () => {
  const { say, files, ask, pc } = await company('phone', 500);
  say('one'); files(3);
  const asked = ask({}); // the lines of this answer are chosen, but not read yet
  say('two');
  const page = await asked;
  assert.equal(page.more, true, 'there is more');
  const next = await ask({ after: page.next, epoch: page.epoch });
  assert.ok(next.rows.some((row) => row.k === 'messages' && row.s?.body === 'two'));
  pc.detach();
});

test('a change to a synced folder alone wakes another PC and reaches it', async (t) => {
  const net = new Net();
  const pc = (id: string) => makePc(net, id, { more: [slow('folder_files', { keys: () => [] })] });
  const a = pc('dev_a'), b = pc('dev_b');
  t.after(() => { a.detach(); b.detach(); });
  link(a, b);
  await settle();
  net.calls.length = 0;
  const key = 'docs/member/note';
  a.sync.core.feed.touch('folder_files', key, { gone: false, h: 'new', by: a.id });
  a.sync.core.poke();
  assert.equal(syncHealth(a.h.services)[0].behind, 1);
  await settle();
  assert.ok(net.calls.some((c) => c.from === a.id && c.to === b.id && c.method === CHANGED_METHOD));
  assert.ok(net.calls.some((c) => c.from === a.id && c.to === b.id && c.method === 'rows'
    && (c.params as Page).rows.some((row) => row.k === 'folder_files' && row.id === key)));
  assert.equal(syncHealth(a.h.services)[0].behind, 0);
});

test('another PC gets the lines of every kind, page by page as before', async () => {
  const { pc, say, files, ask } = await company('pc', 10);
  files(25); say('one');
  pc.sync.core.feed.touch('many-files', 'unknown', { gone: false, h: 'h', by: 'dev_a' });
  await pc.sync.core.ready;
  const got: Page['rows'] = [];
  let pages = 0;
  for (let at: Ask = PC_ASKS; ;) {
    const page = await ask(at);
    pages++;
    got.push(...page.rows);
    if (!page.more) break;
    at = { ...PC_ASKS, after: page.next, epoch: page.epoch };
  }
  assert.deepEqual(got.filter((row) => row.k === 'file').map((row) => row.id), Array.from({ length: 25 }, (_, i) => 'f' + (i + 1)));
  assert.ok(!got.some((row) => row.k === 'many-files'));
  assert.ok(got.some((row) => row.k === 'messages' && row.s?.body === 'one'));
  assert.ok(pages >= 3, `${pages} pages`);
  pc.detach();
});

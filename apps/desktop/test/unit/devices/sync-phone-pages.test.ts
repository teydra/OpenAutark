// How a phone or browser goes through a PC's change list (devices/sync/serve.ts): past the lines of what it does not keep
// in one step, without missing one it does keep – not between them, not at a full page and not one noted while an answer
// is being read. Another PC gets every line as before.
// Owns: these assertions. Never: a real channel or the look (sync-looks.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent } from '../chat/harness.ts';
import type { Ask, Page } from '../../../src/runtime/devices/sync/serve.ts';
import type { FeedPage } from '../../../src/shared/api/methods-receipts.ts';
import type { DeviceEntry } from '../../../src/runtime/numbers/types.ts';
import { PhoneUnits, type UnitBackend } from '../../../src/ui/pwa/units.ts';
import { makePc, Net, record, settle, slow, type Pc } from './sync-net.ts';

const APP = 'dev_app';
const PC_ASKS: Ask = { who: ['human:ceo', 'human:ceo'] };

/** A PC with a chat, and a device of its owner's that asks it; `files`: notes that many lines of a kind no phone keeps. */
async function company(kind: DeviceEntry['kind'], pageSize: number) {
  // Stub the manifest, not the rule for sharing it: 'file' goes between CEO PCs, an unknown kind does not.
  const pc = makePc(new Net(), 'dev_a', { pageSize, more: [slow('file', { keys: () => [] }), slow('many-files', { keys: () => [] })] });
  pc.repo.upsert(record(APP, { kind: kind === 'web' ? 'browser' : kind }));
  pc.numbers.know({ list: 'devices', entry: { n: 2, user: 1, kind, name: APP, key: `key_${APP}`, commOnly: false, addedAt: pc.h.clock.now() } });
  pc.h.org.add(agent('ag_mara', 'Mara'));
  const chat = pc.h.chats.create({ agentIds: ['ag_mara'], createdBy: 'human' });
  await settle();
  let made = 0;
  return {
    pc,
    say: (body: string) => pc.h.chats.send({ conversationId: chat.id, authorId: 'human', body }),
    files: (count: number) => { for (let i = 0; i < count; i++) pc.sync.core.feed.touch('file', `f${++made}`, { gone: false, h: 'h', by: 'dev_a' }); },
    ask: (ask: Ask) => pc.sync.core.serve(ask, APP) as Promise<Page>,
  };
}

/** The phone app's own store of lines (ui/pwa/units.ts), asking `pc`; `asked`: the positions it asked after. */
function appOf(pc: Pc) {
  const data = new Map<string, unknown>();
  const backend: UnitBackend = {
    get: async (key) => data.get(key), set: async (key, value) => { data.set(key, value); }, delete: async (key) => { data.delete(key); },
    entries: async (prefix) => [...data].filter(([key]) => key.startsWith(prefix)),
  };
  const asked: number[] = [];
  const units = new PhoneUnits(backend, async (ask) => { asked.push(ask.after ?? 0); return JSON.parse(JSON.stringify(await pc.sync.core.serve(ask, APP))) as FeedPage; });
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

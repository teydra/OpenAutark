// A line the answering device cannot read (its kind's read throws: a row that does not parse, a file held elsewhere) is
// never lost (devices/sync/pull.ts serve → `skipped`): the position moves past it so the lines after it still arrive, the
// asker – another PC (pull.ts pullAll) or a phone (ui/pwa/units.ts) – keeps it and asks for it again with every request,
// STATUS.md's Sync line counts it, and once it reads it arrives. Before 16.12.2026 the position simply moved past it and
// that change never reached the other device.
// Owns: these assertions. Never: a real channel.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent } from '../chat/harness.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { restamp } from '../../../src/runtime/numbers/restamp.ts';
import { LISTS_METHOD } from '../../../src/runtime/devices/sync/lists.ts';
import { POSITION_NS, type Page } from '../../../src/runtime/devices/sync/pull.ts';
import { syncHealth } from '../../../src/runtime/devices/sync/health.ts';
import { statusLines } from '../../../src/runtime/root/status.ts';
import { PhoneUnits, type UnitBackend } from '../../../src/ui/pwa/units.ts';
import type { FeedPage } from '../../../src/shared/api/methods-receipts.ts';
import { link, makePc, Net, record, settle, type Pc } from './sync-net.ts';

/** A chat on `pc` with three lines; the middle one cannot be read there while `broken.on`. */
function threeLines(pc: Pc, stamp?: string) {
  pc.h.org.add(agent('ag_mara', 'Mara'));
  const chat = pc.h.chats.create({ agentIds: ['ag_mara'], createdBy: 'human' });
  const [, bad] = ['one', 'two', 'three'].map((body) => pc.h.chats.send({ conversationId: chat.id, authorId: 'human', body }));
  if (stamp) { // This harness makes msg_ ids. Give the waiting line an id that moves, as in sync-ids-move.
    for (const table of ['feed', 'messages']) pc.h.db.run(`UPDATE ${table} SET id = ? WHERE id = ?`, [stamp, bad.id]);
  }
  const keyOfBad = stamp ?? bad.id;
  const kind = pc.sync.core.kinds.get('messages')!;
  const read = kind.read.bind(kind);
  const broken = { on: true };
  kind.read = (key) => { if (broken.on && key === keyOfBad) throw new Error('the row does not parse'); return read(key); };
  return { chat, bad, broken };
}

test('PC to PC: the lines after an unreadable one arrive, it is kept, counted and asked for again, and comes once it reads', async () => {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const b = makePc(net, 'dev_b');
  b.h.org.add(agent('ag_mara', 'Mara'));
  const { chat, bad, broken } = threeLines(a);
  link(a, b);
  await settle();
  const bodies = () => b.h.chats.messages(chat.id).map((message) => message.body).sort();
  const retry = () => new KvRepo(b.h.db).get<{ retry: Array<[string, string]> }>(POSITION_NS, 'dev_a')?.retry;
  assert.deepEqual(bodies(), ['one', 'three'], 'the line after the unreadable one arrived');
  assert.deepEqual(retry(), [['messages', bad.id]], 'B keeps the unreadable line to ask for it again');

  const [health] = syncHealth(a.h.services);
  assert.equal(health.unread, 1, 'A counts it');
  const [line] = statusLines({ sync: [health], problems: [] });
  assert.equal(line.word, 'waits');
  assert.match(line.reason, /dev_b: 1 change not readable here \(asked for again until they read; the log says why\)/);

  await b.sync.core.pull('dev_a'); // a later pull (the retry timer, a notice or the next link-up) while it still fails
  await settle();
  assert.deepEqual(retry(), [['messages', bad.id]], 'still kept, not forgotten');

  broken.on = false;
  await b.sync.core.pull('dev_a');
  await settle();
  assert.deepEqual(bodies(), ['one', 'three', 'two'], 'it arrived once it could be read');
  assert.deepEqual(retry(), [], 'nothing left to ask for');
  assert.equal(syncHealth(a.h.services)[0].unread, undefined, 'and nothing counted');
  assert.equal(statusLines({ sync: syncHealth(a.h.services), problems: [] })[0].word, 'ok');
});

test('a line that waits to be asked for again still arrives after the number of the PC that wrote it moved', async () => {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const b = makePc(net, 'dev_b');
  b.h.org.add(agent('ag_mara', 'Mara'));
  const stamp = '1.1.203';
  const { broken } = threeLines(a, stamp);
  a.repo.upsert(record('dev_phone', { kind: 'phone' }));
  a.numbers.know({ list: 'devices', entry: { n: 3, user: 1, kind: 'phone', name: 'Pixel', key: 'key_dev_phone', commOnly: false, addedAt: a.h.clock.now() } });
  link(a, b);
  await settle();
  const bodies = () => b.h.db.all<{ body: string }>('SELECT body FROM messages').map((row) => row.body).sort();
  const listId = async (peer: string, relist = true) => (await a.sync.core.serve({ relist }, peer) as Page).epoch;
  const lists = () => net.calls.filter((call) => call.from === 'dev_b' && call.method === LISTS_METHOD).length;
  assert.deepEqual(bodies(), ['one', 'three']);
  const [pcId, phoneId, older] = [await listId('dev_b'), await listId('dev_phone'), await listId('dev_b', false)];

  // Both learn that the PC has another number now (two had taken the same one) and rewrite what carries it.
  assert.deepEqual(new KvRepo(b.h.db).get<{ retry: unknown[] }>(POSITION_NS, 'dev_a')?.retry, [['messages', stamp]]);
  const number = Number(stamp.split('.')[1]);
  for (const pc of [a, b]) pc.sync.core.feed.renamed([...pc.h.db.tx(() => restamp(pc.h.db, new Map(), new Map([[number, 6]]))).moved]);

  broken.on = false;
  const before = lists();
  await b.sync.core.pull('dev_a');
  await settle();
  assert.deepEqual(bodies(), ['one', 'three', 'two'], 'it came under its new id, and no other line stands here twice');
  assert.notEqual(await listId('dev_b'), pcId, 'a PC reads the list from its start again');
  assert.equal(await listId('dev_b', false), older, 'an older PC cannot take the lists first and gets no replay');
  assert.equal(await listId('dev_phone'), phoneId, 'a phone keeps its rows by id and is not sent them again');
  assert.ok(lists() > before, 'the number lists first: a PC that had not moved its rows yet does so before they come');
  assert.deepEqual(new KvRepo(b.h.db).get<{ retry: unknown[] }>(POSITION_NS, 'dev_a')?.retry, [], 'nothing left to ask for');
});

test('PC to phone: the phone keeps an unreadable line, asks for it again with every pull, and gets it once it reads', async () => {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const { bad, broken } = threeLines(a);
  a.repo.upsert(record('dev_phone', { kind: 'phone' }));
  a.numbers.know({ list: 'devices', entry: { n: 2, user: 1, kind: 'phone', name: 'Pixel', key: 'key_dev_phone', commOnly: false, addedAt: a.h.clock.now() } });
  const data = new Map<string, unknown>();
  const backend: UnitBackend = {
    get: async (key) => data.get(key), set: async (key, value) => { data.set(key, value); }, delete: async (key) => { data.delete(key); },
    entries: async (prefix) => [...data].filter(([key]) => key.startsWith(prefix)),
  };
  const asks: unknown[] = [];
  const units = new PhoneUnits(backend, async (ask) => { asks.push(ask); return JSON.parse(JSON.stringify(await a.sync.core.serve(ask, 'dev_phone'))) as FeedPage; });
  const bodies = async () => (await units.read('messages')).map((row) => row.s?.body).sort();

  await units.pull();
  assert.deepEqual(await bodies(), ['one', 'three'], 'the line after the unreadable one arrived');
  assert.deepEqual((data.get('units.pos') as { retry?: unknown }).retry, [['messages', bad.id]], 'the phone keeps it');

  await units.pull();
  assert.ok(asks.slice(-1).every((ask) => JSON.stringify((ask as { retry?: unknown }).retry) === JSON.stringify([['messages', bad.id]])), 'and asks for it again');

  broken.on = false;
  await units.pull();
  assert.deepEqual(await bodies(), ['one', 'three', 'two'], 'it arrived once it could be read');
  assert.equal((data.get('units.pos') as { retry?: unknown }).retry, undefined, 'nothing left to ask for');
});

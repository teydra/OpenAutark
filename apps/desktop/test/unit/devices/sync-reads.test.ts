// B-078 read cursors between my own PCs (devices/sync/tables.ts conversations, chat/conversation-repo.ts syncMembers /
// takeRead): the owner's cursor travels as the id of the last message read, lands on that message's own seq on the
// other PC (seqs are per PC), never moves back, and waits for a message that is not there yet (same batch: chats go
// before messages). A person's cursor stays per PC, and the owner's never reaches an employee's PC. Migration 150: the device
// the cursor moved on travels with it by its key and lands as that device's row here, over the same lines at this PC's seqs.
// Owns: these assertions only. Never: a real mesh.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent } from '../chat/harness.ts';
import { ConversationRepo } from '../../../src/runtime/chat/conversation-repo.ts';
import { link, makePc, Net, settle, unitsIn } from './sync-net.ts';

const LENA = 'per_lena000001';
const ownerRead = (pc: ReturnType<typeof makePc>, chat: string) => pc.h.chats.members(chat).find((member) => member.memberId === 'human')!.readSeq;

test('a read on one of my PCs moves the owner\'s cursor on the other onto the same message, at its own seq there', async () => {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const b = makePc(net, 'dev_b');
  link(a, b);
  for (const pc of [a, b]) pc.h.org.add(agent('ag_mara', 'Mara', { deviceId: 'dev_a' }));
  const chat = a.h.chats.create({ agentIds: ['ag_mara'], createdBy: 'human' });
  await settle();
  net.up = false;
  b.h.chats.send({ conversationId: chat.id, authorId: 'ag_mara', authorKind: 'agent', body: 'only on B' }); // B's seqs run ahead of A's
  await settle();
  net.up = true;
  const first = a.h.chats.send({ conversationId: chat.id, authorId: 'ag_mara', authorKind: 'agent', body: 'One' });
  const second = a.h.chats.send({ conversationId: chat.id, authorId: 'ag_mara', authorKind: 'agent', body: 'Two' });
  await settle();
  const seqOnB = (id: string) => b.h.chats.messages(chat.id).find((message) => message.id === id)!.seq;
  assert.ok(ownerRead(b, chat.id) < seqOnB(second.id), 'unread on B');

  a.h.chats.markRead(chat.id, 'human', a.h.chats.messages(chat.id).find((message) => message.id === first.id)!.seq);
  await settle();
  assert.equal(ownerRead(b, chat.id), seqOnB(first.id), 'B reads up to the same message');
  a.h.chats.markRead(chat.id, 'human', a.h.chats.messages(chat.id).find((message) => message.id === second.id)!.seq);
  await settle();
  assert.equal(ownerRead(b, chat.id), seqOnB(second.id), 'and to the end: the badge is gone on B too');
  assert.equal(b.h.chats.summary(chat.id).unread, 0);
  const calls = net.calls.length;
  await settle();
  assert.equal(net.calls.length, calls, 'nothing echoes');
});

test('a cursor naming a message that comes in the same batch waits for it, and a cursor never moves back', async () => {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const b = makePc(net, 'dev_b');
  link(a, b);
  for (const pc of [a, b]) pc.h.org.add(agent('ag_mara', 'Mara', { deviceId: 'dev_a' }));
  const chat = a.h.chats.create({ agentIds: ['ag_mara'], createdBy: 'human' });
  await settle();
  const line = a.h.chats.send({ conversationId: chat.id, authorId: 'ag_mara', authorKind: 'agent', body: 'Read at once' });
  a.h.chats.markRead(chat.id, 'human', line.seq); // the chat row (with read_id) and the message go in one batch
  await settle();
  assert.equal(ownerRead(b, chat.id), b.h.chats.message(line.id)!.seq, 'applied once the message arrived');

  const later = b.h.chats.send({ conversationId: chat.id, authorId: 'ag_mara', authorKind: 'agent', body: 'Later on B' });
  b.h.chats.markRead(chat.id, 'human', later.seq);
  // The read marks are a unit of their own ('reads', kinds/rows.ts): a newer version naming an older message moves nothing.
  const reads = (readId: string, at: number, counter: number) => ({ k: 'reads', id: chat.id, l: counter, at, by: a.id, s: { reads: [['human', readId]] } });
  await b.sync.receive([reads(line.id, 9e12, 9000)], 'dev_a');
  assert.equal(ownerRead(b, chat.id), later.seq, 'an older cursor never moves it back');
  await b.sync.receive([reads('msg_missing', 9e12 + 1, 9001)], 'dev_a');
  assert.equal(ownerRead(b, chat.id), later.seq, 'an unknown message changes nothing (it waits)');
});

test('a PC that joins later shows the dots of the one it learns from: neither more nor fewer, and it clears none there', async () => {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const b = makePc(net, 'dev_b');
  for (const pc of [a, b]) pc.h.org.add(agent('ag_mara', 'Mara', { deviceId: 'dev_a' }));
  const chat = () => a.h.chats.create({ agentIds: ['ag_mara'], createdBy: 'human' });
  const says = (id: string, body: string) => a.h.chats.send({ conversationId: id, authorId: 'ag_mara', authorKind: 'agent', body });
  const half = chat(), whole = chat(), never = chat();
  const one = says(half.id, 'One');
  const all = says(whole.id, 'All of it');
  says(never.id, 'Never opened');
  a.h.chats.markRead(half.id, 'human', one.seq);
  a.h.chats.markRead(whole.id, 'human', all.seq);
  const two = says(half.id, 'Two');
  const unread = (pc: typeof a) => [half, whole, never].map(({ id }) => pc.h.chats.summary(id).unread);
  assert.deepEqual(unread(a), [1, 0, 1], 'what he has not read on the old PC');

  link(a, b);
  await settle();
  assert.deepEqual(unread(b), [1, 0, 1], 'the new PC shows the same');
  assert.deepEqual(unread(a), [1, 0, 1], 'and the old one still does');

  b.h.chats.markRead(half.id, 'human', b.h.chats.message(two.id)!.seq);
  await settle();
  assert.deepEqual(unread(a), [0, 0, 1], 'what he reads on the new PC is read on the old one');
});

test('a read is no edit of the chat: a later read on one PC never undoes a rename made on the other', async () => {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const b = makePc(net, 'dev_b');
  link(a, b);
  for (const pc of [a, b]) pc.h.org.add(agent('ag_mara', 'Mara', { deviceId: 'dev_a' }));
  const chat = a.h.chats.create({ agentIds: ['ag_mara'], createdBy: 'human', title: 'Old name' });
  const line = a.h.chats.send({ conversationId: chat.id, authorId: 'ag_mara', authorKind: 'agent', body: 'Hello' });
  await settle();
  net.up = false;
  b.h.clock.advance(1_000);
  b.h.chats.update(chat.id, { title: 'New name' }, 'human'); // B's rename does not reach A yet
  await settle();
  net.up = true;
  assert.ok(await b.sync.catchUp('dev_a')); // the link is back: B's link-up brings its rename
  a.h.clock.advance(60_000); // A's clock runs later than B's rename
  a.h.chats.markRead(chat.id, 'human', line.seq);
  await settle();
  assert.equal(b.h.chats.get(chat.id)?.title, 'New name', 'the read did not win over the rename');
  assert.equal(ownerRead(b, chat.id), b.h.chats.message(line.id)!.seq, 'and the read arrived on B all the same');
  assert.equal(a.h.chats.get(chat.id)?.title, 'New name', 'B passes its newer row back, so A has the rename too');
});

test('the owner\'s cursor never reaches an employee\'s PC, and a person\'s line does not send the chat back', async () => {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const e = makePc(net, 'dev_e');
  link(a, e, LENA);
  a.h.db.run(`INSERT INTO people (id, name, status, created_at, updated_at) VALUES (?, 'Lena', 'active', 0, 0)`, [LENA]);
  const chat = a.h.chats.create({ agentIds: [], people: [LENA], createdBy: 'human', title: 'With Lena' });
  a.h.chats.send({ conversationId: chat.id, authorId: 'human', body: 'Hi Lena' });
  await settle();
  const toE = net.calls.filter((call) => call.to === 'dev_e');
  const members = toE.flatMap((call) => unitsIn(call, 'conversations')).flatMap((row) => (row?.members as Array<Record<string, unknown>> | undefined) ?? []);
  assert.ok(members.length > 0);
  assert.ok(members.every((member) => !('read_id' in member)), 'no read cursor on the employee link');
  assert.equal(toE.flatMap((call) => unitsIn(call, 'reads')).length, 0, 'and no read marks of their own');
});

test('migration 150: the device a read moved on travels by its key and lands as its row here, over the same lines', async () => {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const b = makePc(net, 'dev_b');
  link(a, b);
  // Each PC's own view names a device's row there (numbers/entries.ts fromRow: ref = the devices row id).
  for (const pc of [a, b]) for (const other of [a, b]) pc.numbers.know({ list: 'devices', entry: { ...other.device, ref: other.id } });
  for (const pc of [a, b]) pc.h.org.add(agent('ag_mara', 'Mara', { deviceId: 'dev_a' }));
  const chat = a.h.chats.create({ agentIds: ['ag_mara'], createdBy: 'human' });
  await settle();
  net.up = false;
  b.h.chats.send({ conversationId: chat.id, authorId: 'ag_mara', authorKind: 'agent', body: 'only on B' }); // B's seqs run ahead of A's
  await settle();
  net.up = true;
  const first = a.h.chats.send({ conversationId: chat.id, authorId: 'ag_mara', authorKind: 'agent', body: 'One' });
  const second = a.h.chats.send({ conversationId: chat.id, authorId: 'ag_mara', authorKind: 'agent', body: 'Two' });
  a.h.chats.markRead(chat.id, 'human', first.seq); // where is not known
  a.h.chats.markRead(chat.id, 'human', second.seq, 'dev_a'); // then read in A's window
  await settle();
  const seqOnB = (id: string) => b.h.chats.message(id)!.seq;
  const run = (pc: ReturnType<typeof makePc>) => ({ ...pc.h.db.get<Record<string, unknown>>(`SELECT read_seq, read_device, read_device_from, read_device_to FROM members WHERE conversation_id = ? AND member_id = 'human'`, [chat.id]) });
  assert.deepEqual(run(b), { read_seq: seqOnB(second.id), read_device: 'dev_a', read_device_from: seqOnB(first.id), read_device_to: seqOnB(second.id) }, 'the run (One, Two] read on A, at B\'s seqs');
  assert.notEqual(seqOnB(second.id), second.seq, 'B counts its own');
  assert.deepEqual(new ConversationRepo(b.h.db).readOn(chat.id, 'human'), ['dev_a', first.id, second.id], 'and B tells it on by the same lines');

  const later = a.h.chats.send({ conversationId: chat.id, authorId: 'ag_mara', authorKind: 'agent', body: 'Three' });
  await settle();
  const reads = (pair: unknown[]) => ({ k: 'reads', id: chat.id, l: 9000, at: 9e12, by: a.id, s: { reads: [pair] } });
  await b.sync.receive([reads(['human', later.id, 'key_unknown', second.id, later.id])], 'dev_a');
  assert.deepEqual(run(b), { read_seq: seqOnB(later.id), read_device: 'dev_a', read_device_from: seqOnB(first.id), read_device_to: seqOnB(second.id) }, 'a device not known here: the cursor moves, the run stays (never a guess)');
});

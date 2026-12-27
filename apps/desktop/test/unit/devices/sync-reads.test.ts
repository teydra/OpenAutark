// B-078 read cursors between my own PCs (devices/sync/tables.ts conversations, chat/conversation-repo.ts syncMembers /
// takeRead): the owner's cursor travels as the id of the last message read, lands on that message's own seq on the
// other PC (seqs are per PC), never moves back, and waits for a message that is not there yet (same batch: chats go
// before messages). Of two marks made apart the further one counts on both, whichever is the newer change (the older one never
// over a line its PC could not know, sync/read-marks.ts), and two PCs that hold the lines in another order do not answer each
// other for ever. A person's cursor stays per PC, and the owner's never reaches an employee's PC. Migration 150: the device
// the cursor moved on travels with it by its key and lands as that device's row here, over the same lines at this PC's seqs.
// Owns: these assertions only. Never: a real mesh.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent } from '../chat/harness.ts';
import { ConversationRepo } from '../../../src/runtime/chat/conversation-repo.ts';
import { PULL_METHOD } from '../../../src/runtime/devices/sync/pull.ts';
import type { Ask, Page } from '../../../src/runtime/devices/sync/serve.ts';
import { gate, link, makePc, Net, settle, unitsIn } from './sync-net.ts';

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

/** Two PCs of one person that both have two chats with a line each, nothing read yet; `says` and `reads` are a second apart. */
async function twoPcs() {
  const net = new Net();
  const [a, b] = [makePc(net, 'dev_a'), makePc(net, 'dev_b')];
  for (const pc of [a, b]) pc.h.org.add(agent('ag_mara', 'Mara', { deviceId: 'dev_a' }));
  const tick = () => { for (const pc of [a, b]) pc.h.clock.advance(1_000); };
  const says = (pc: typeof a, chat: string, body: string, human = false) => { tick(); return pc.h.chats.send({ conversationId: chat, authorId: human ? 'human' : 'ag_mara', authorKind: human ? 'human' : 'agent', body }); };
  const reads = (pc: typeof a, chat: string) => { tick(); pc.h.chats.markRead(chat, 'human', pc.h.chats.messages(chat).at(-1)!.seq); };
  const [chat, other] = [0, 1].map(() => { tick(); return a.h.chats.create({ agentIds: ['ag_mara'], createdBy: 'human' }).id; });
  for (const id of [chat, other]) says(a, id, 'Line 1');
  link(a, b);
  await settle();
  const together = async () => { net.together(a, b); a.sync.core.online(b.id); b.sync.core.online(a.id); await settle(); await settle(); };
  const readTo = (pc: typeof a) => pc.h.chats.messages(chat).filter((line) => line.seq <= ownerRead(pc, chat)).at(-1)?.body;
  return { net, a, b, chat, other, says, reads, together, readTo };
}

for (const asksFirst of ['earlier', 'further']) test(`the further of two marks counts on both PCs, also when the earlier line was read later: the PC with the ${asksFirst} one asks first`, async () => {
  const { net, a, b, chat, other, says, reads, together, readTo } = await twoPcs();
  net.part(a, b);
  says(b, chat, 'Line 2');
  reads(b, chat);
  for (let i = 0; i < 6; i++) says(a, other, 'More'); // by its own count of changes A reads later
  reads(a, chat);
  assert.ok(a.sync.core.feed.get('reads', chat)!.l > b.sync.core.feed.get('reads', chat)!.l, 'the mark on the earlier line is the newer change');
  const first = asksFirst === 'further' ? b : a;
  const held = gate(), serve = first.handlers.get(PULL_METHOD)!;
  first.handlers.set(PULL_METHOD, async (params, from) => { await held.passed; return serve(params, from); }); // it answers once it has the other one's mark
  const markOf = () => `${first.sync.core.feed.get('reads', chat)!.seq} ${first.sync.core.feed.passed(chat)}`, before = markOf(); // it moved, or it noted the other one's time
  const through = together();
  for (let i = 0; i < 1_000 && markOf() === before; i++) await new Promise((resolve) => setTimeout(resolve, 1));
  held.open();
  await through;
  assert.deepEqual([readTo(a), readTo(b)], ['Line 2', 'Line 2']);
  assert.deepEqual([a, b].map((pc) => pc.h.chats.summary(chat).unread), [0, 0]);
});

test('the mark of a chat the person wrote in arrives behind newer chats: their own line, read as it comes, does not outdo it', async () => {
  const { net, a, b, chat, other, says, reads, together, readTo } = await twoPcs();
  for (const id of [chat, other]) reads(a, id);
  await settle();
  net.part(a, b);
  says(a, chat, 'My question', true);
  says(a, chat, 'The answer');
  reads(a, chat);
  for (let i = 0; i < 6; i++) says(a, other, 'More');
  await together();
  assert.deepEqual([a, b].map((pc) => [readTo(pc), pc.h.chats.summary(chat).unread, pc.h.chats.summary(other).unread]), [['The answer', 0, 6], ['The answer', 0, 6]]);
});

test('two PCs that hold two lines in another order, both read to the end: each stays read, and nothing goes to and fro', async () => {
  const { net, a, b, chat, says, reads, together, readTo } = await twoPcs();
  net.part(a, b);
  for (const pc of [a, b]) { says(pc, chat, `From ${pc.id}`); reads(pc, chat); }
  await together();
  assert.deepEqual([a, b].map((pc) => pc.h.chats.messages(chat).map((line) => line.body)), [['Line 1', 'From dev_a', 'From dev_b'], ['Line 1', 'From dev_b', 'From dev_a']], 'each has its own line first');
  assert.deepEqual([a, b].map((pc) => pc.h.chats.summary(chat).unread), [0, 0]);
  const calls = net.calls.length;
  await settle();
  assert.equal(net.calls.length, calls, 'it came to rest');
  says(b, chat, 'Line 3');
  reads(b, chat);
  await settle();
  assert.deepEqual([readTo(a), readTo(b)], ['Line 3', 'Line 3'], 'and the next mark goes over as ever');
});

for (const comes of ['with its line', 'before its line']) test(`an older mark that comes ${comes} reads no line that was written here since, though that line stands before the one it names`, async () => {
  const { net, a, b, chat, other, says, reads, together } = await twoPcs();
  net.part(a, b);
  const x = says(a, chat, 'X');
  reads(a, chat);
  for (let i = 0; i < 8; i++) says(b, other, 'More');
  reads(b, chat); // only 'Line 1' is here
  const mark = a.sync.core.feed.get('reads', chat)!;
  assert.ok(b.sync.core.feed.get('reads', chat)!.l > mark.l, 'the mark on X is the older change');
  says(b, chat, 'Y');
  if (comes === 'before its line') {
    await b.sync.receive([{ k: 'reads', id: chat, l: mark.l, at: mark.at, by: a.id, s: { reads: [['human', x.id]] } }], a.id);
    assert.deepEqual(b.h.db.all<{ value: string }>("SELECT value FROM kv WHERE ns = 'sync.read'").map((row) => JSON.parse(row.value) as unknown), [[x.id]], 'it waits as an older mark');
  }
  await together();
  assert.deepEqual(b.h.chats.messages(chat).map((line) => line.body), ['Line 1', 'Y', 'X']);
  assert.ok(b.h.chats.summary(chat).unread > 0, 'nobody has seen Y');
  assert.equal(a.h.chats.summary(chat).unread, 1, 'and on the other PC neither');
  const unread = () => [a, b].map((pc) => pc.h.chats.summary(chat).unread);
  reads(b, chat);
  await settle();
  assert.deepEqual(unread(), [1, 0], 'read here, its last line is X; over there Y stands after X, and a dot too many stays rather than one too few');
  says(b, chat, 'Z');
  reads(b, chat);
  await settle();
  assert.deepEqual(unread(), [0, 0], 'until the next line that is read');
});

for (const earlier of [false, true]) for (const comes of ['together', 'first', 'last', 'first with no counter']) test(`an older mark arriving ${comes} cannot cover an unseen line with a lower counter written ${earlier ? 'earlier' : 'later'}`, async () => {
  const { net, a, b, chat, other, says, reads, together, readTo } = await twoPcs();
  net.part(a, b);
  for (let i = 0; i < 8; i++) says(a, other, 'More');
  const before = earlier ? says(b, chat, 'Y') : undefined;
  const x = says(a, chat, 'X');
  reads(a, chat);
  const mark = a.sync.core.feed.get('reads', chat)!;
  const y = before ?? says(b, chat, 'Y');
  for (let i = 0; i < 25; i++) says(b, other, 'More');
  b.h.chats.markRead(chat, 'human', 1); // only the first line was on screen
  assert.ok(b.sync.core.feed.get('reads', chat)!.l > mark.l);
  assert.ok(b.sync.core.feed.get('messages', y.id)!.l < mark.l);
  assert.ok(earlier ? y.createdAt < mark.at : y.createdAt > mark.at);
  if (comes === 'together') await together();
  else {
    const l = comes === 'first with no counter' ? 0 : mark.l;
    const sendMark = () => b.sync.receive([{ k: 'reads', id: chat, l, at: mark.at, by: a.id, s: { reads: [['human', x.id]] } }], a.id);
    if (comes !== 'last') await sendMark();
    const line = a.sync.core.feed.get('messages', x.id)!;
    const state = await a.sync.core.kinds.get('messages')!.read(x.id);
    await b.sync.receive([{ k: 'messages', id: x.id, l: line.l, at: line.at, by: a.id, s: state }], a.id);
    if (comes === 'last') await sendMark();
  }
  assert.deepEqual(b.h.chats.messages(chat).map((line) => line.body), ['Line 1', 'Y', 'X']);
  assert.equal(readTo(b), 'Line 1', 'nobody has seen Y');
});

test('three PCs in a row: the further mark of the first reaches the last one through the middle, and they come to rest', async () => {
  const net = new Net();
  const [a, b, c] = ['dev_a', 'dev_b', 'dev_c'].map((id) => makePc(net, id));
  const all = [a, b, c];
  for (const pc of all) pc.h.org.add(agent('ag_mara', 'Mara', { deviceId: 'dev_a' }));
  const tick = () => { for (const pc of all) pc.h.clock.advance(1_000); };
  const says = (pc: typeof a, id: string, body: string) => { tick(); pc.h.chats.send({ conversationId: id, authorId: 'ag_mara', authorKind: 'agent', body }); };
  const reads = (pc: typeof a, id: string) => { tick(); pc.h.chats.markRead(id, 'human', pc.h.chats.messages(id).at(-1)!.seq); };
  const [chat, other] = [0, 1].map(() => { tick(); return a.h.chats.create({ agentIds: ['ag_mara'], createdBy: 'human' }).id; });
  for (const id of [chat, other]) says(a, id, 'Line 1');
  link(a, b);
  link(b, c);
  for (let i = 0; i < 3; i++) await settle();
  net.part(a, b);
  says(a, chat, 'Line 2');
  reads(a, chat);
  for (let i = 0; i < 8; i++) says(b, other, 'More');
  reads(b, chat);
  await settle();
  assert.ok(b.sync.core.feed.get('reads', chat)!.l > a.sync.core.feed.get('reads', chat)!.l, 'the mark on the earlier line is the newer change');
  net.together(a, b);
  a.sync.core.online(b.id);
  b.sync.core.online(a.id);
  for (let i = 0; i < 3; i++) await settle();
  assert.deepEqual(all.map((pc) => [pc.h.chats.messages(chat).at(-1)!.body, pc.h.chats.summary(chat).unread]), all.map(() => ['Line 2', 0]));
  const calls = net.calls.length;
  await settle();
  assert.equal(net.calls.length, calls, 'nothing goes to and fro');
});

type Serve = (ask: Ask, from: string) => Promise<Page>;
/** How the first history can come: in one answer or in several, for each reason the other PC has for that. */
const COMES: Record<string, { pageSize?: number; long?: number; as?: (serve: Serve) => Serve }> = {
  'in one answer': {},
  'in two, as the other PC noted something while it answered': { as: (serve) => { let more = true; return async (ask, from) => { const page = await serve(ask, from), said = page.more || more; more = false; return { ...page, more: said }; }; } },
  'in several, as its lines are long': { long: 400_000 },
  'in several, from an app that does not know the chats': { pageSize: 2, as: (serve) => ({ chats: _unknown, chatsFirst: _too, ...ask }, from) => serve(ask, from) },
};

for (const [comes, { pageSize, long = 0, as }] of Object.entries(COMES)) test(`a PC that joins later shows the dots of the one it learns from, neither more nor fewer, and clears none there: its history comes ${comes}`, async () => {
  const net = new Net();
  const a = makePc(net, 'dev_a', { pageSize });
  const b = makePc(net, 'dev_b');
  const plain = a.handlers.get(PULL_METHOD) as Serve, serve = as?.(plain) ?? plain, pages: Page[] = [];
  a.handlers.set(PULL_METHOD, async (params, from) => { const page = await serve(params as Ask, from); pages.push(page); return page; });
  for (const pc of [a, b]) pc.h.org.add(agent('ag_mara', 'Mara', { deviceId: 'dev_a' }));
  const chat = () => a.h.chats.create({ agentIds: ['ag_mara'], createdBy: 'human' });
  const says = (id: string, body: string) => a.h.chats.send({ conversationId: id, authorId: 'ag_mara', authorKind: 'agent', body: body.padEnd(long, '.') });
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
  assert.equal(pages[0].more, comes !== 'in one answer');
  assert.ok(pages.every((page) => !page.chats), 'and no chat goes ahead of the other lines');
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

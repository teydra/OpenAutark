// PCs that updated at different times may hold different references for one chat (its number moved in between): they settle on
// one, and until then nothing written in it is lost, no draft either (devices/sync/chat-ref.ts).
// Owns: these assertions. Never: the migration itself (numbers/chat-ref.test.ts) or a phone's copy (ui/chat-history-ref.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { threadOf } from '../../../src/runtime/tasks/thread.ts';
import { holdChats } from '../../../src/runtime/devices/sync/chat-hold.ts';
import { getNotes, saveNotes } from '../../../src/runtime/notes/store.ts';
import { noteAgain } from '../../../src/runtime/devices/sync/chat-ref.ts';
import { chatRefOf } from '../../../src/shared/model/chat-ref.ts';
import { joinToday, link, makePc, Net, relink, settle, unitsIn, type Pc } from './sync-net.ts';

const settled = async (): Promise<void> => { for (let i = 0; i < 4; i++) await settle(); };
const refOn = (pc: Pc, id: string) => pc.h.db.get<{ chat_ref: string }>('SELECT chat_ref FROM conversations WHERE id = ?', [id])?.chat_ref;
const say = (pc: Pc, id: string, body: string) => pc.h.chats.send({ conversationId: id, authorId: 'human', authorKind: 'human', body });
const said = (pc: Pc, id: string) => pc.h.chats.messages(id).filter((message) => message.kind === 'text').map((message) => message.body).sort();
const versionOf = (pc: Pc, id: string) => { const { l, at, by } = pc.sync.core.feed.get('conversations', id)!; return { l, at, by }; };
const draftOn = (pc: Pc, id: string) => pc.h.db.get<{ text: string; chat_ref: string }>('SELECT text, chat_ref FROM drafts WHERE conversation_id = ?', [id]);

/** This PC updated by itself and gave the chat this reference: the version stays, the row goes out once more (migration 159). */
function updatedAlone(pc: Pc, id: string, ref: string): void {
  const line = pc.sync.core.feed.get('conversations', id)!;
  pc.h.db.run('UPDATE conversations SET chat_ref = ? WHERE id = ?', [ref, id]);
  noteAgain(pc.h.db, pc.sync.core.feed, line, pc.h.clock.now());
}
const write = (pc: Pc, id: string, text: string) => pc.h.db.run(
  "INSERT INTO drafts (conversation_id, text, attachments, updated_at, secret_ids, chat_ref) VALUES (?, ?, '[]', ?, '[]', ?)", [id, text, pc.h.clock.now(), refOn(pc, id)!]);

/** Two PCs with one chat on both, apart since. */
async function twoWithAChat(person?: string, stamp?: string): Promise<{ net: Net; a: Pc; b: Pc; id: string }> {
  const net = new Net();
  const a = makePc(net, 'dev_a'), b = makePc(net, 'dev_b');
  if (person) a.h.db.run("INSERT INTO people (id, name, status, created_at, updated_at) VALUES (?, 'Lena', 'active', 0, 0)", [person]);
  const { id } = a.h.chats.create({ ...(stamp ? { id: stamp } : {}), title: 'Plan', agentIds: [], createdBy: 'human' });
  if (person) a.h.chats.setMembers(id, { add: [person] }, 'human', { quiet: true });
  link(a, b, person);
  await settled();
  assert.equal(refOn(b, id), refOn(a, id), 'one reference from the start');
  net.up = false;
  return { net, a, b, id };
}

test('a PC that updates later derives a reference from the number and time, then takes the original', async () => {
  const { net, a, b, id } = await twoWithAChat();
  const ref = refOn(a, id);
  const derived = chatRefOf(id, b.h.chats.get(id)!.createdAt);
  assert.notEqual(ref, derived);
  updatedAlone(b, id, derived);
  net.up = true;
  relink(net);
  await settled();
  assert.deepEqual([refOn(a, id), refOn(b, id)], [ref, ref]);
});

test('two PCs independently start the same number in the same millisecond: both chats survive joining and restarting', async () => {
  const net = new Net();
  const a = makePc(net, 'dev_a'), b = makePc(net, 'dev_b');
  const id = '1.1.100', moved = '1.2.100';
  const create = (pc: Pc, title: string) => pc.h.chats.create({ id, title, agentIds: [], createdBy: 'human' });
  const company = create(a, 'Company'), local = create(b, 'Local');
  assert.equal(company.createdAt, local.createdAt);
  write(a, id, 'Draft A');
  write(b, id, 'Draft B');
  joinToday(a, b);
  assert.equal(b.h.chats.get(moved)?.title, 'Local');
  relink(net);
  await settled();
  const check = () => {
    for (const pc of [a, b]) {
      assert.deepEqual([id, moved].map(key => pc.h.chats.get(key)?.title), ['Company', 'Local']);
      assert.deepEqual([refOn(pc, id), refOn(pc, moved)], [company.chatRef, local.chatRef]);
    }
    assert.notEqual(company.chatRef, local.chatRef);
    assert.deepEqual([draftOn(a, id)?.text, draftOn(b, moved)?.text], ['Draft A', 'Draft B']);
    assert.equal(draftOn(a, moved) ?? draftOn(b, id), undefined);
  };
  check();
  a.restart();
  b.restart();
  relink(net);
  await settled();
  say(a, id, 'From A');
  say(b, moved, 'From B');
  await settled();
  check();
  for (const pc of [a, b]) assert.deepEqual([said(pc, id), said(pc, moved)], [['From A'], ['From B']]);
});

test('a window hears of a changed reference before a removal under that reference, even while the list is held', async () => {
  const { net, a, b, id } = await twoWithAChat();
  updatedAlone(a, id, '9_ff');
  updatedAlone(b, id, '1_aa');
  const heard: string[] = [];
  b.h.bus.on('conversation.upserted', (chat) => { if (chat.id === id) heard.push('row ' + chat.chatRef); });
  b.h.bus.on('conversation.removed', (chat) => { if (chat.id === id) heard.push('gone ' + chat.chatRef); });
  const release = holdChats(b.h.services, true);
  try {
    net.up = true;
    relink(net);
    await settled();
    assert.equal(refOn(b, id), '9_ff');
    b.h.chats.remove(id);
  } finally { release(); }
  assert.deepEqual(heard, ['row 9_ff', 'gone 9_ff']);
});

for (const [who, first, second] of [['the first PC', '9_ff', '1_aa'], ['the second PC', '1_aa', '9_ff']] as const) {
  test(`two company PCs with different references settle on the higher one, here of ${who}, and both keep hearing the chat`, async () => {
    const { net, a, b, id } = await twoWithAChat();
    updatedAlone(a, id, first);
    updatedAlone(b, id, second);
    const version = versionOf(a, id);
    write(a, id, 'Half on A');
    write(b, id, 'Half on B');
    say(a, id, 'From A, while apart');
    say(b, id, 'From B, while apart');
    net.up = true;
    relink(net);
    await settled();
    assert.deepEqual([refOn(a, id), refOn(b, id)], ['9_ff', '9_ff']);
    assert.deepEqual([draftOn(a, id), draftOn(b, id)].map((draft) => ({ ...draft })), [{ text: 'Half on A', chat_ref: '9_ff' }, { text: 'Half on B', chat_ref: '9_ff' }]);
    for (const pc of [a, b]) assert.equal(pc.h.db.all('SELECT 1 FROM held_drafts').length, 0);
    say(a, id, 'From A, after');
    say(b, id, 'From B, after');
    await settled();
    const all = ['From A, after', 'From A, while apart', 'From B, after', 'From B, while apart'];
    assert.deepEqual([said(a, id), said(b, id)], [all, all]);
    assert.ok(versionOf(a, id).l >= version.l);
  });
}

for (const [which, ref] of [['higher', 'z_ff'], ['lower', '0_aa']] as const) {
  test(`the PC that made the chat hears of the ${which} reference of one that updated after it, and nothing goes to it twice`, async () => {
    const { net, a, b, id } = await twoWithAChat();
    const own = refOn(a, id)!;
    updatedAlone(b, id, ref); // A has sent its row long ago, and B took no reference from it then
    net.up = true;
    relink(net);
    await settled();
    const agreed = ref > own ? ref : own;
    assert.deepEqual([refOn(a, id), refOn(b, id)], [agreed, agreed]);
    say(a, id, 'From A');
    say(b, id, 'From B');
    await settled();
    assert.deepEqual([said(a, id), said(b, id)], [['From A', 'From B'], ['From A', 'From B']]);
    const rows = () => net.calls.filter((one) => one.method === 'rows' && one.to === 'dev_a').flatMap((one) => unitsIn(one, 'conversations')).length;
    const before = rows();
    a.h.chats.update(id, { title: 'Plan, new' }, 'human');
    await settled();
    assert.deepEqual([b.h.chats.get(id)!.title, rows()], ['Plan, new', before], 'its own change does not come back');
  });
}

test("a member's PC takes the company's reference, also a lower one, and the company's PC keeps its own", async () => {
  const { net, a, b, id } = await twoWithAChat('per_lena0001');
  updatedAlone(a, id, '1_aa');
  updatedAlone(b, id, '9_ff');
  net.up = true;
  relink(net);
  await settled();
  assert.deepEqual([refOn(a, id), refOn(b, id)], ['1_aa', '1_aa']);
  say(a, id, 'After');
  await settled();
  assert.deepEqual(said(b, id), ['After']);
});

test('an older PC renames the chat without a reference: the chat keeps its own, and its draft', async () => {
  const { a, b, id } = await twoWithAChat();
  const ref = refOn(b, id);
  write(b, id, 'Half a line');
  const item = structuredClone(await a.sync.core.itemOf('conversations', id)) as unknown as { l: number; s: Record<string, unknown> };
  delete item.s.chat_ref;
  await b.sync.receive([{ ...item, l: item.l + 1, s: { ...item.s, title: 'Plan, new' } }], 'dev_a');
  assert.deepEqual([b.h.chats.get(id)!.title, refOn(b, id), draftOn(b, id)?.text], ['Plan, new', ref, 'Half a line']);
});

for (const gap of [0, 1_000]) test(`a restored PC gives a second chat the same number (${gap} ms apart): each history stays with its draft`, async () => {
  const net = new Net();
  const a = makePc(net, 'dev_a'), b = makePc(net, 'dev_b'), c = makePc(net, 'dev_c');
  link(a, b);
  link(a, c);
  link(b, c);
  await settled();
  net.up = false;
  const id = '1.1.100';
  const create = async (pc: Pc, title: string, person: string) => {
    const chat = pc.h.chats.create({ id, title, agentIds: [], createdBy: 'human' });
    pc.h.db.run("INSERT INTO people (id, name, status, created_at, updated_at) VALUES (?, ?, 'active', 0, 0)", [person, title]);
    pc.h.chats.setMembers(id, { add: [person] }, 'human', { quiet: true });
    const line = pc.h.chats.send({ conversationId: id, authorId: 'human', authorKind: 'human', body: title, clientId: 'same offline number' });
    const parent = await pc.sync.core.itemOf('conversations', id);
    const child = await pc.sync.core.itemOf('messages', line.id);
    assert.ok(parent && child);
    saveNotes(pc.h.services, id, title, 'human');
    const note = await pc.sync.core.itemOf('chat_notes', id);
    assert.ok(note);
    return { ref: chat.chatRef, title, person, note, rows: [parent, child, note] };
  };
  // B still has the first chat. After restoring, A makes a different one; C hears that one first.
  const first = await create(b, 'First', 'per_lena0001');
  a.h.clock.advance(gap);
  const second = await create(a, 'Second', 'per_lena0002');
  assert.notEqual(first.ref, second.ref);
  await c.sync.receive(second.rows, a.id);
  write(a, id, 'Second draft');
  write(b, id, 'First draft');
  write(c, id, 'Third PC draft');
  // Any of the three can be the first to edit while apart. Make the arriving edit win on version each way.
  const newer = (chat: typeof first) => chat.rows.map(row => ({ ...row, l: row.l + 100 }));
  const replies = [await b.sync.receive(newer(second), a.id), await a.sync.receive(newer(first), b.id), await c.sync.receive(newer(first), b.id)];
  // A note or a read mark may arrive separately from the chat on a later page.
  await b.sync.receive([{ ...second.note, l: second.note.l + 200 }], a.id);
  assert.equal(first.rows[1].id, second.rows[1].id, 'even the line number was given out twice');
  b.h.db.run("UPDATE members SET read_seq = 0 WHERE conversation_id = ? AND member_id = 'human'", [id]);
  const read = await a.sync.core.itemOf('reads', id);
  assert.ok(read);
  await b.sync.receive([{ ...read, l: read.l + 200 }], a.id);
  assert.equal(b.h.chats.members(id).find(m => m.memberId === 'human')!.readSeq, 0);
  const check = (pc: Pc, chat: typeof first, draft: string) => {
    assert.equal(getNotes(pc.h.services, id).text, chat.title);
    assert.equal(refOn(pc, id), chat.ref);
    assert.equal(pc.h.chats.get(id)?.title, chat.title);
    assert.deepEqual(said(pc, id), [chat.title]);
    assert.deepEqual({ ...draftOn(pc, id) }, { text: draft, chat_ref: chat.ref });
    const people = pc.h.db.all<{ member_id: string }>("SELECT member_id FROM members WHERE conversation_id = ? AND member_id <> 'human'", [id]);
    assert.deepEqual(people.map(person => person.member_id), [chat.person]);
  };
  const pcs = [[a, second, 'Second draft'], [b, first, 'First draft'], [c, second, 'Third PC draft']] as const;
  for (const [pc, chat, draft] of pcs) {
    check(pc, chat, draft);
    pc.restart();
    check(pc, chat, draft);
  }
  net.up = true;
  relink(net);
  await settled();
  for (const [pc, chat, draft] of pcs) check(pc, chat, draft);
  assert.deepEqual(replies, [[], [], []], 'a different chat never turns into this one by retrying');
  // Try both a direct removal (with a cascade) and going through C after a restart.
  if (gap) {
    net.part(a, b);
    net.up = false;
    await a.h.chats.removeMessage(second.rows[1].id, 'human');
    a.restart();
    net.up = true;
    relink(net);
    await settled();
    assert.deepEqual(said(c, id), []);
    check(b, first, 'First draft');
  }
  net.calls.length = 0;
  a.h.chats.remove(id);
  await settled();
  for (const pc of [a, c]) assert.deepEqual([refOn(pc, id), ...said(pc, id), getNotes(pc.h.services, id).text], [first.ref, 'First', 'First'], 'the one that lives has the number now, on every PC');
  if (gap) assert.ok(net.calls.some(call => call.method === 'rows' && call.from === c.id && call.to === b.id && unitsIn(call, 'conversations').includes(null)));
  check(b, first, 'First draft');
});

for (const first of ['the PC that deleted it', 'the PC that still has it'] as const) {
  test(`a chat deleted on a PC whose clock is behind stays deleted, although the other one knows it under a reference from its upgrade: ${first} asks first`, async () => {
    const { net, a, b, id } = await twoWithAChat(undefined, '1.1.100');
    updatedAlone(a, id, '9_ff');
    updatedAlone(b, id, '1_aa');
    a.h.clock.advance(-7 * 24 * 3_600_000);
    a.h.chats.remove(id);
    const [from, to] = first === 'the PC that deleted it' ? [b, a] : [a, b];
    await to.sync.receive([(await from.sync.core.itemOf('conversations', id))!], from.id);
    net.up = true;
    relink(net);
    await settled();
    for (const pc of [a, b]) assert.equal(pc.h.chats.get(id), undefined, `gone on ${pc.id}`);
  });
}
test('a shared note written during an upgrade reaches the PC that kept the original reference first', async () => {
  const { a, b, id } = await twoWithAChat(undefined, '1.1.100');
  const ref = refOn(a, id);
  updatedAlone(b, id, chatRefOf(id, b.h.chats.get(id)!.createdAt));
  saveNotes(b.h.services, id, 'New address', 'human');
  const parent = await b.sync.core.itemOf('conversations', id);
  const note = await b.sync.core.itemOf('chat_notes', id);
  assert.ok(parent && note);
  assert.deepEqual(await a.sync.receive([parent, note], b.id), []);
  assert.equal(refOn(a, id), ref);
  assert.equal(getNotes(a.h.services, id).text, 'New address');
});

for (const remove of ['chat', 'task']) test(`a chat and task room with one restored number stay separate, also on removing the ${remove}`, async () => {
  const net = new Net();
  const a = makePc(net, 'dev_a'), b = makePc(net, 'dev_b');
  joinToday(a, b);
  await settled();
  net.up = false;
  const task = b.h.tasks.create({ title: 'Paint', assigneeKind: 'human', createdBy: 'human' });
  const id = task.id;
  assert.match(id, /^1\.2\./);
  const plain = a.h.chats.create({ id, title: 'Garden', agentIds: [], createdBy: 'human' });
  write(a, id, 'Plant');
  const parent = await a.sync.core.itemOf('conversations', id);
  const unopened = await b.sync.core.itemOf('tasks', id);
  assert.ok(parent && unopened);
  await b.sync.receive([parent], a.id);
  await a.sync.receive([unopened], b.id);
  assert.equal(b.h.chats.get(id), undefined);
  assert.equal(a.h.tasks.get(id), undefined);
  const room = threadOf(b.h.services, id);
  write(b, id, 'Brush');
  const other = await b.sync.core.itemOf('conversations', id);
  const todo = await b.sync.core.itemOf('tasks', id);
  assert.ok(other && todo);
  await b.sync.receive([{ ...parent, l: parent.l + 100 }], a.id);
  await a.sync.receive([{ ...other, l: other.l + 100 }], b.id);
  await a.sync.receive([todo], b.id);
  const check = () => {
    assert.equal(refOn(b, id), room.chatRef);
    assert.equal(refOn(a, id), plain.chatRef);
    assert.equal(a.h.tasks.get(id), undefined);
    assert.equal(threadOf(b.h.services, id).chatRef, room.chatRef);
    assert.equal(draftOn(a, id)?.text, 'Plant');
    assert.equal(draftOn(b, id)?.text, 'Brush');
  };
  check();
  a.restart();
  b.restart();
  net.up = true;
  relink(net);
  await settled();
  check();
  net.calls.length = 0;
  if (remove === 'task') {
    b.h.tasks.remove(id, 'human');
    await settled();
    assert.ok(net.calls.some(call => call.method === 'rows' && call.to === a.id && unitsIn(call, 'tasks').includes(null)));
    assert.equal(refOn(a, id), plain.chatRef);
    assert.equal(draftOn(a, id)?.text, 'Plant');
    assert.equal(a.sync.core.feed.get('tasks', id), undefined, 'even a removed task would make the chat look like its room');
    return;
  }
  a.h.chats.remove(id);
  await settled();
  assert.ok(net.calls.some(call => call.method === 'rows' && call.to === b.id && unitsIn(call, 'conversations').includes(null)));
  assert.equal(refOn(b, id), room.chatRef);
  assert.equal(draftOn(b, id)?.text, 'Brush');
});

for (const order of ['same room', 'task first', 'room first']) test(`two PCs opened the same task while a third loads its room (${order})`, async () => {
  const net = new Net();
  const a = makePc(net, 'dev_a'), b = makePc(net, 'dev_b'), c = makePc(net, 'dev_c');
  joinToday(a, b);
  link(b, c);
  await settled();
  net.up = false;
  const { id } = b.h.tasks.create({ title: 'Paint', assigneeKind: 'human', createdBy: 'human' });
  const task = await b.sync.core.itemOf('tasks', id);
  assert.ok(task);
  await a.sync.receive([task], b.id);
  const first = threadOf(a.h.services, id);
  const second = threadOf(b.h.services, id);
  assert.notEqual(first.chatRef, second.chatRef);
  const room = await b.sync.core.itemOf('conversations', id);
  assert.ok(room);
  await c.sync.receive([room], b.id);
  assert.equal(refOn(c, id), second.chatRef);
  assert.equal(c.h.tasks.get(id), undefined);
  c.restart();
  if (order !== 'same room') {
    // The other opening wins while C is away, before it can read the next page.
    const winner = await a.sync.core.itemOf('conversations', id);
    assert.ok(winner);
    await b.sync.receive([{ ...winner, l: winner.l + 100 }], a.id);
    assert.equal(refOn(b, id), first.chatRef);
  }
  const opened = await b.sync.core.itemOf('tasks', id);
  const latest = await b.sync.core.itemOf('conversations', id);
  assert.ok(opened && latest);
  for (const page of order === 'task first' ? [opened, latest] : [latest, opened]) await c.sync.receive([page], b.id);
  assert.equal(c.h.tasks.get(id)?.title, 'Paint');
  assert.equal(threadOf(c.h.services, id).chatRef, order === 'same room' ? second.chatRef : first.chatRef);
  assert.equal(c.h.db.get("SELECT 1 FROM kv WHERE ns = 'sync.room'"), undefined);
});

for (const together of [true, false]) test(`deleting the shared task removes both independent openings (same page: ${together})`, async () => {
  const net = new Net();
  const a = makePc(net, 'dev_a'), b = makePc(net, 'dev_b');
  joinToday(a, b);
  await settled();
  net.up = false;
  const { id } = b.h.tasks.create({ title: 'Paint', assigneeKind: 'human', createdBy: 'human' });
  const task = await b.sync.core.itemOf('tasks', id);
  assert.ok(task);
  await a.sync.receive([task], b.id);
  assert.notEqual(threadOf(a.h.services, id).chatRef, threadOf(b.h.services, id).chatRef);
  b.h.tasks.remove(id, 'human');
  b.restart();
  const { rows } = await b.sync.core.serve({ who: ['human:ceo', 'human:ceo'] }, a.id);
  const drop = rows.find(row => row.k === 'tasks' && row.id === id && !row.s);
  const room = rows.find(row => row.k === 'conversations' && row.id === id && !row.s);
  assert.ok(drop && room);
  if (together) await a.sync.receive([drop, room], b.id);
  else {
    await a.sync.receive([drop], b.id);
    a.restart();
    await a.sync.receive([room], b.id);
  }
  assert.equal(a.h.tasks.get(id), undefined);
  assert.equal(refOn(a, id), undefined);
  for (const pc of [a, b]) assert.equal(pc.h.db.get("SELECT 1 FROM kv WHERE ns = 'sync.room'"), undefined);
});

test('removing a message still reaches a PC that took the other opening of the same task', async () => {
  const net = new Net();
  const a = makePc(net, 'dev_a'), b = makePc(net, 'dev_b'), c = makePc(net, 'dev_c');
  joinToday(a, b);
  link(b, c);
  link(a, c);
  await settled();
  net.up = false;
  const { id } = b.h.tasks.create({ title: 'Paint', assigneeKind: 'human', createdBy: 'human' });
  const task = await b.sync.core.itemOf('tasks', id);
  assert.ok(task);
  await a.sync.receive([task], b.id);
  await c.sync.receive([task], b.id);
  const first = threadOf(a.h.services, id);
  const second = threadOf(b.h.services, id);
  const message = say(b, id, 'Blue');
  const room = await b.sync.core.itemOf('conversations', id);
  const line = await b.sync.core.itemOf('messages', message.id);
  const winner = await a.sync.core.itemOf('conversations', id);
  assert.ok(room && line && winner);
  await c.sync.receive([room, line], b.id);
  assert.equal(refOn(c, id), second.chatRef);
  await c.sync.receive([{ ...winner, l: winner.l + 100 }], a.id);
  assert.equal(refOn(c, id), first.chatRef);
  assert.deepEqual(said(c, id), ['Blue']);
  await b.h.chats.removeMessage(message.id, 'human');
  const { rows } = await b.sync.core.serve({ who: ['human:ceo', 'human:ceo'] }, c.id);
  const drop = rows.find(row => row.k === 'messages' && row.id === message.id && !row.s);
  assert.ok(drop);
  await c.sync.receive([drop], b.id);
  assert.deepEqual(said(c, id), []);
});

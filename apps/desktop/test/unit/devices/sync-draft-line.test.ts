// A draft line (status 'draft', runtime/tasks/draft.ts) between linked PCs: it goes only to a PC that says it knows the
// state (caps.draftLines, devices/sync/access.ts mayHave; said in its sync.have answer) – an older one would show it as a
// task – and the sync to it goes on; at Send it gets the line. The task id travels with the row, so a draft made on one PC is sent from another once.
// Owns: these assertions only. Never: the draft door itself (tasks/draft-line.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addLine } from '../../../src/runtime/tasks/line.ts';
import { HAVE_METHOD } from '../../../src/runtime/devices/sync/engine.ts';
import { pid } from '../tasks/draft-id.ts';
import { link, makePc, Net, settle, type Pc } from './sync-net.ts';

/** A peer as 0.3.57 and older are: its sync.have answer says nothing about what it knows. */
function older(pc: Pc): Pc {
  const have = pc.handlers.get(HAVE_METHOD)!;
  pc.handlers.set(HAVE_METHOD, async (params, from) => { const { caps: _, ...answer } = await have(params, from) as Record<string, unknown>; return answer; });
  return pc;
}

const write = (pc: Pc, input: Parameters<typeof addLine>[1]) => addLine(pc.h.services as Parameters<typeof addLine>[0], input, 'human');
const rows = (pc: Pc) => pc.h.db.all<{ id: string; status: string }>('SELECT id, status FROM tasks').map((row) => [row.id, row.status]);

test('a PC before 0.3.58 gets no draft row and keeps syncing; it gets the line at Send', async () => {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const old = older(makePc(net, 'dev_old'));
  const now = makePc(net, 'dev_new');
  link(a, old);
  link(a, now);
  await settle();

  const id = (await write(a, { draft: true, clientId: 'd1', taskId: pid('d1'), text: 'half a thought' })).tasks[0].id;
  const chat = a.h.chats.create({ agentIds: [], createdBy: 'human' });
  a.h.chats.send({ conversationId: chat.id, authorId: 'human', body: 'after the draft' });
  await settle();
  assert.deepEqual(rows(old), []);
  assert.deepEqual(old.h.chats.messages(chat.id).map((message) => message.body), ['after the draft'], 'the sync goes on');
  assert.deepEqual(rows(now), [[id, 'draft']]);

  await write(a, { clientId: 'd1', taskId: id, text: 'half a thought, finished' });
  await settle();
  assert.deepEqual(rows(old), [[id, 'open']]);
});

test('a draft made through PC A and sent through PC B is one task on both', async () => {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const b = makePc(net, 'dev_b');
  link(a, b);
  await settle();

  const id = (await write(a, { draft: true, clientId: 'd2', taskId: pid('d2'), text: 'ask the printer' })).tasks[0].id;
  await settle();
  const sent = await write(b, { clientId: 'd2', taskId: id, text: 'ask the printer about Friday' });
  assert.deepEqual(sent.tasks.map((task) => task.id), [id]);
  await settle();
  const again = await write(b, { clientId: 'd2', taskId: id, text: 'ask the printer about Friday' });
  await settle();
  assert.equal(again.tasks[0].id, id);
  for (const pc of [a, b]) assert.deepEqual(rows(pc), [[id, 'open']]);
});

test('a phone gets the draft row when it says it knows drafts, an older one does not – one rule for PCs and phones', async () => {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const phone = makePc(net, 'dev_phone', 0, { kind: 'phone' });
  const stale = older(makePc(net, 'dev_stale', 0, { kind: 'phone' }));
  link(a, phone);
  link(a, stale);
  await settle();
  const id = (await write(a, { draft: true, clientId: 'd3', taskId: pid('d3'), text: 'on the way' })).tasks[0].id;
  await settle();
  assert.deepEqual(rows(phone), [[id, 'draft']]);
  assert.deepEqual(rows(stale), []);
});

// A Send through a PC that has not synced the draft row yet (the phone links to whichever PC it reaches): the line is made
// under the draft's id, and the draft row that syncs in later never takes its place – the two meet whichever arrives first.
const piece = (n: number) => ({ fileId: String(n).repeat(64), name: `piece-${n}.m4a`, mime: 'audio/mp4', size: 10 });
const ids = (pc: Pc) => pc.h.db.all<{ id: string; status: string; files: string }>('SELECT id, status, files FROM tasks').map((row) => ({ id: row.id, status: row.status, files: (JSON.parse(row.files || '[]') as Array<{ fileId: string }>).map((file) => file.fileId).sort() }));

async function apartPair() {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const b = makePc(net, 'dev_b');
  link(a, b);
  await settle();
  net.part(a, b);
  return { net, a, b };
}

async function meet(net: Net, a: Pc, b: Pc): Promise<void> {
  net.together(a, b);
  a.sync.engine.online(b.id);
  b.sync.engine.online(a.id);
  await settle();
}

test('draft written through A, sent through B before the row synced: one task on both, all pieces, no draft card', async () => {
  const { net, a, b } = await apartPair();
  const id = (await write(a, { draft: true, clientId: 'g1', taskId: pid('g1'), text: 'ask the printer', attachments: [piece(1), piece(2)] })).tasks[0].id;
  const sent = await write(b, { clientId: 'g1', taskId: id, text: 'ask the printer about Friday', attachments: [piece(3)] });
  assert.deepEqual(sent.tasks.map((task) => task.id), [id], 'B makes the line under the draft\'s id');
  assert.deepEqual(rows(b), [[id, 'open']]);
  await meet(net, a, b);
  const all = [piece(1), piece(2), piece(3)].map((file) => file.fileId).sort();
  for (const pc of [a, b]) assert.deepEqual(ids(pc), [{ id, status: 'open', files: all }], pc.id);
  const again = await write(b, { clientId: 'g1', taskId: id, text: 'ask the printer about Friday', attachments: [piece(3)] });
  await settle();
  assert.equal(again.tasks[0].id, id, 'a Send again is the same task');
  for (const pc of [a, b]) assert.equal(rows(pc).length, 1);
});

test('a late draft write of a sent line (newer than the Send) does not bring the draft back, on either PC', async () => {
  const { net, a, b } = await apartPair();
  const id = (await write(a, { draft: true, clientId: 'g2', taskId: pid('g2'), text: 'first words', attachments: [piece(1)] })).tasks[0].id;
  await write(b, { clientId: 'g2', taskId: id, text: 'first words, sent' });
  await write(a, { draft: true, clientId: 'g2', taskId: id, text: 'first words and more', seq: 5, attachments: [piece(2)] }); // A's bubble wrote again; its version is the newer
  await meet(net, a, b);
  const all = [piece(1), piece(2)].map((file) => file.fileId).sort();
  for (const pc of [a, b]) assert.deepEqual(ids(pc), [{ id, status: 'open', files: all }], pc.id);
  await write(a, { draft: true, clientId: 'g2', taskId: id, text: 'even later', seq: 9 }); // and a write that comes after the sync
  await settle();
  for (const pc of [a, b]) assert.deepEqual(rows(pc), [[id, 'open']], pc.id);
});

// A draft write through a PC that has not synced the row yet makes the row under the same id (no second draft that stays a card
// after Send); when the two rows meet, the words of the higher text version stay and the files of both – in either order.
const wordsOf = (pc: Pc) => pc.h.db.all<{ id: string; status: string; notes: string; files: string }>('SELECT id, status, notes, files FROM tasks').map((row) => ({ id: row.id, status: row.status, notes: row.notes, files: (JSON.parse(row.files || '[]') as Array<{ fileId: string }>).map((file) => file.fileId).sort() }));

for (const order of ['C writes last', 'A writes last'] as const) {
  test(`a draft written through A and again through C before the row synced is one draft row with the newer words and all pieces (${order})`, async () => {
    const { net, a, b: c } = await apartPair();
    const first = { draft: true, clientId: 'g3', taskId: pid('g3') } as const;
    const id = (await write(a, { ...first, text: 'ask the printer', seq: 1, attachments: [piece(1)] })).tasks[0].id;
    if (order === 'A writes last') await write(a, { ...first, taskId: id, text: 'ask the printer', seq: 1, attachments: [piece(1), piece(4)] });
    const viaC = await write(c, { ...first, taskId: id, text: 'ask the printer about Friday', seq: 2, attachments: [piece(2)] });
    assert.equal(viaC.tasks[0].id, id, 'C makes the draft under the id the phone holds');
    if (order === 'C writes last') await write(c, { ...first, taskId: id, text: 'ask the printer about Friday', seq: 2, attachments: [piece(2), piece(3)] });
    await meet(net, a, c);
    const all = (order === 'C writes last' ? [1, 2, 3] : [1, 2, 4]).map((n) => piece(n).fileId).sort();
    for (const pc of [a, c]) assert.deepEqual(wordsOf(pc), [{ id, status: 'draft', notes: 'ask the printer about Friday', files: all }], pc.id);
    await write(c, { clientId: 'g3', taskId: id, text: 'ask the printer about Friday' }); // Send through C
    await settle();
    for (const pc of [a, c]) assert.deepEqual(rows(pc), [[id, 'open']], pc.id);
  });
}

// The phone's Send carries the whole field text and every file the PC has not confirmed; a piece or words the draft's PC already has
// cannot go along (the other PC refuses a file it does not hold). A Send with nothing at all therefore waits (not a refusal for good).
test('a Send with no words and no new files through a PC without the draft row waits; asked again after the sync it is the draft\'s words and pieces', async () => {
  const { net, a, b } = await apartPair();
  const id = (await write(a, { draft: true, clientId: 'g4', taskId: pid('g4'), text: 'spoken and typed on A', attachments: [piece(1)] })).tasks[0].id;
  await assert.rejects(write(b, { clientId: 'g4', taskId: id, text: '' }), (error: { code?: string }) => error.code === 'unavailable');
  assert.deepEqual(rows(b), [], 'nothing made, nothing lost');
  await meet(net, a, b);
  const sent = await write(b, { clientId: 'g4', taskId: id, text: '' });
  await settle();
  assert.deepEqual(sent.tasks.map((task) => task.id), [id]);
  for (const pc of [a, b]) {
    assert.deepEqual(ids(pc), [{ id, status: 'open', files: [piece(1).fileId] }], pc.id);
    assert.equal(pc.h.db.get<{ title: string }>('SELECT title FROM tasks')!.title, 'spoken and typed on A', pc.id);
  }
});

// An attach-only write (the phone's upload loop: no text) through a PC without the row makes a row without words: it claims no
// text version, so it never takes the words away from the PC that has them.
test('a piece attached through C before the row synced leaves the words written through A', async () => {
  const { net, a, b: c } = await apartPair();
  const first = { draft: true, clientId: 'g5', taskId: pid('g5') } as const;
  const id = (await write(a, { ...first, text: 'order the flyers', seq: 7, attachments: [piece(1)] })).tasks[0].id;
  await write(c, { ...first, taskId: id, keepText: true, text: '', seq: 7, attachments: [piece(2)] });
  await meet(net, a, c);
  for (const pc of [a, c]) assert.deepEqual(wordsOf(pc), [{ id, status: 'draft', notes: 'order the flyers', files: [piece(1).fileId, piece(2).fileId].sort() }], pc.id);
});

// The same words with other pieces on two PCs that never met: nothing but the files differs, and they still meet (a draft's files
// merge from every incoming row, tables.ts draftFiles) – on both PCs, and so at Send through either.
test('the same words with other pieces written through A and through C: every piece on both, one task at Send', async () => {
  const { net, a, b: c } = await apartPair();
  const first = { draft: true, clientId: 'g6', taskId: pid('g6'), text: 'order the flyers', seq: 3 } as const;
  const id = (await write(a, { ...first, attachments: [piece(3), piece(1)] })).tasks[0].id;
  await write(c, { ...first, attachments: [piece(2)] });
  await meet(net, a, c);
  const all = [1, 2, 3].map((n) => piece(n).fileId);
  for (const pc of [a, c]) assert.deepEqual(wordsOf(pc), [{ id, status: 'draft', notes: 'order the flyers', files: all }], pc.id);
  const ordered = (pc: Pc) => JSON.parse(pc.h.db.get<{ files: string }>('SELECT files FROM tasks WHERE id = ?', [id])!.files).map((file: { fileId: string }) => file.fileId);
  for (const pc of [a, c]) assert.deepEqual(ordered(pc), all, pc.id);
  const versions = [a, c].map((pc) => pc.sync.engine.units.get('tasks', id)?.v);
  net.part(a, c);
  await meet(net, a, c);
  assert.deepEqual([a, c].map((pc) => pc.sync.engine.units.get('tasks', id)?.v), versions, 'no repeat merge on the next link-up');
  await write(c, { clientId: 'g6', taskId: id, text: 'order the flyers' });
  await settle();
  for (const pc of [a, c]) assert.deepEqual(ids(pc), [{ id, status: 'open', files: all }], pc.id);
});

// The bubble reaches whichever PC is nearest: words and pieces go to A, then more words and a piece to B, and Send goes to B.
for (const synced of [true, false]) {
  test(`draft written through A, more words through B, Send through B: one task with all words and all files, on both PCs (${synced ? 'synced between the writes' : 'the PCs apart'})`, async () => {
    const { net, a, b } = await apartPair();
    if (synced) net.together(a, b);
    const first = { draft: true, clientId: 'g7', taskId: pid('g7') } as const;
    const id = (await write(a, { ...first, text: 'ask the printer', seq: 1, attachments: [piece(1)] })).tasks[0].id;
    if (synced) await settle();
    await write(b, { ...first, text: 'ask the printer about Friday', seq: 2, attachments: [piece(1), piece(2)] });
    if (synced) await settle();
    const sent = await write(b, { clientId: 'g7', taskId: id, text: 'ask the printer about Friday, and the price', attachments: [piece(3)] });
    assert.equal(sent.tasks.length, 1);
    await meet(net, a, b);
    const all = [1, 2, 3].map((n) => piece(n).fileId).sort();
    for (const pc of [a, b]) {
      assert.deepEqual(ids(pc), [{ id, status: 'open', files: all }], pc.id);
      assert.equal(pc.h.db.get<{ title: string }>('SELECT title FROM tasks')!.title, 'ask the printer about Friday, and the price', pc.id);
    }
  });
}

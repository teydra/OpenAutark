// A draft line (status 'draft', runtime/tasks/draft.ts) between linked PCs: it goes only to a PC that says it knows the
// state (caps.draftLines, devices/sync/access.ts mayHave; said in its sync.have answer) – an older one would show it as a
// task – and the sync to it goes on; at Send it gets the line. The task id travels with the row, so a draft made on one PC is sent from another once.
// Owns: these assertions only. Never: the draft door itself (tasks/draft-line.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addLine } from '../../../src/runtime/tasks/line.ts';
import { HAVE_METHOD } from '../../../src/runtime/devices/sync/engine.ts';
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

  const id = (await write(a, { draft: true, clientId: 'd1', text: 'half a thought' })).tasks[0].id;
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

  const id = (await write(a, { draft: true, clientId: 'd2', text: 'ask the printer' })).tasks[0].id;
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
  const id = (await write(a, { draft: true, clientId: 'd3', text: 'on the way' })).tasks[0].id;
  await settle();
  assert.deepEqual(rows(phone), [[id, 'draft']]);
  assert.deepEqual(rows(stale), []);
});

// The name of a plugin away from the PC it runs on: a phone and a second PC of the same person do not have its folder, and a
// notification is only words. Its lines, its to-dos and every notice about them still name it (shared/model/external-contacts.ts
// carries the title in the id, tasks/names.ts noticeTitle).
// Owns: these assertions, over linked PCs and the notices as they are pushed. Never: how the window draws a name
// (ui/plugin-author.test.ts) or whose a synced row is (devices/sync-plugin-author.test.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pushPayload } from '../../../src/runtime/pwa/push.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { pluginAuthor } from '../../../src/shared/model/external-contacts.ts';
import { pluginLabel, pluginsHere } from '../../../src/ui/lib/plugin-author.ts';
import { agent } from '../chat/harness.ts';
import { link, makePc, Net, settle, type Pc } from '../devices/sync-net.ts';

const FOCUS = pluginAuthor('focus', 'Focus');
const NAME = 'Focus (plugin)';
const settled = async (): Promise<void> => { for (let i = 0; i < 4; i++) await settle(); };
const todo = (pc: Pc, title: string, more: object = {}) => pc.h.tasks.create({ title, assigneeKind: 'human', createdBy: FOCUS, ...more });
/** The newest notice of this PC, as a phone gets it. */
const pushed = (pc: Pc) => pushPayload(pc.h.notified.at(-1)!);

test('a second PC and a phone without the plugin name it on its line and its to-do', async () => {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const b = makePc(net, 'dev_b');
  link(a, b);
  a.h.org.add(agent('ag_ava', 'Ava'));
  const chat = a.h.chats.create({ agentIds: ['ag_ava'], createdBy: 'human', title: 'Plans' });
  const line = a.h.chats.send({ conversationId: chat.id, authorId: FOCUS, authorKind: 'external', body: 'The plan is ready.' });
  const made = todo(a, 'Water the plants');
  await settled();
  const there = b.h.chats.message(line.id);
  assert.equal(there?.body, 'The plan is ready.', 'the line came over');
  assert.equal(there.authorKind, 'external');
  assert.deepEqual(pluginsHere.value, [], 'a device that has no list of plugins');
  assert.deepEqual([pluginLabel(there.authorId), pluginLabel(b.h.tasks.get(made.id)?.createdBy)], [NAME, NAME]);
});

test('every notice about a to-do of a plugin names the plugin: given, due, ready, handed on', () => {
  const pc = makePc(new Net(), 'dev_a');
  pc.h.org.add(agent('ag_ava', 'Ava'));
  todo(pc, 'Water the plants', { notes: 'Two cans' });
  assert.equal(pushed(pc).title, `${NAME}: Water the plants`);

  todo(pc, 'Close the roof', { at: pc.h.clock.now() + 60_000 });
  pc.h.clock.advance(60_000);
  pc.h.ring();
  assert.equal(pushed(pc).title, `Due: ${NAME}: Close the roof`, 'at its time');

  const first = pc.h.tasks.create({ title: 'Buy soil', assigneeKind: 'human', createdBy: 'human' });
  todo(pc, 'Plant the beans', { dependsOn: [first.id] });
  pc.h.tasks.finish(first.id, { status: 'done', summary: 'Ten bags' }, 'human');
  assert.equal(pushed(pc).title, `Ready: ${NAME}: Plant the beans`, 'once it is free');

  const work = pc.h.tasks.create({ title: 'Check the pump', assigneeKind: 'agent', assigneeId: 'ag_ava', createdBy: FOCUS });
  pc.h.tasks.give(work.id, HUMAN_ID, 'ag_ava');
  assert.equal(pushed(pc).title, `Ava: ${NAME}: Check the pump`, 'an agent hands it on: the words stay the plugin\'s');
});

test('a to-do nobody\'s plugin made has the notice it always had', () => {
  const pc = makePc(new Net(), 'dev_a');
  pc.h.org.add(agent('ag_ava', 'Ava'));
  pc.h.tasks.create({ title: 'Close the roof', assigneeKind: 'human', createdBy: 'ag_ava', at: pc.h.clock.now() + 60_000 });
  pc.h.clock.advance(60_000);
  pc.h.ring();
  assert.equal(pushed(pc).title, 'Due: Close the roof');
});

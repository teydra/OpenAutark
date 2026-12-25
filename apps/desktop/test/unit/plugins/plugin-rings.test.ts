// How often a plugin's to-dos ring a person (chat/plugin-account.ts ring, tasks/tell.ts): 20 notices an hour and 60 a day. Past
// that the to-do is made and falls due as ever, only without a notice, and the last notice says so.
// Owns: these rules over the real task service, due times and database. Never: what a notice says (plugin-names.test.ts) or the
// limits on waking agents (plugin-account.test.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PLUGIN_RINGS, PluginAccount } from '../../../src/runtime/chat/plugin-account.ts';
import { pluginAuthor } from '../../../src/shared/model/external-contacts.ts';
import { agent } from '../chat/harness.ts';
import { makePc, Net, type Pc } from '../devices/sync-net.ts';
import { HOUR } from './plugin-rig.ts';

const FOCUS = pluginAuthor('focus', 'Focus');
const GARDEN = pluginAuthor('garden', 'Garden');
const pcOf = (): Pc => {
  const pc = makePc(new Net(), 'dev_a');
  pc.h.org.add(agent('ag_ava', 'Ava'));
  return pc;
};
const todo = (pc: Pc, title: string, more: object = {}) => pc.h.tasks.create({ title, assigneeKind: 'human', createdBy: FOCUS, ...more });
const many = (pc: Pc, times: number, more: object = {}) => { for (let n = 0; n < times; n++) todo(pc, `Look ${n}`, more); };

test('past 20 an hour its to-dos are made without a notice; the last one says so, and time lifts it', () => {
  const pc = pcOf();
  many(pc, PLUGIN_RINGS.perHour - 1);
  assert.doesNotMatch(pc.h.notified.at(-1)!.body, /without a notice/);
  todo(pc, 'The twentieth', { notes: 'By the shed' });
  assert.match(pc.h.notified.at(-1)!.body, /^By the shed · .*without a notice/);
  const quiet = todo(pc, 'The one after');
  assert.equal(pc.h.notified.length, PLUGIN_RINGS.perHour);
  assert.equal(pc.h.tasks.get(quiet.id)?.status, 'open', 'it is made all the same');
  pc.h.clock.advance(HOUR);
  todo(pc, 'An hour on');
  assert.equal(pc.h.notified.length, PLUGIN_RINGS.perHour + 1);
});

test('60 a day in all, however slowly', () => {
  const pc = pcOf();
  for (let n = 0; n < PLUGIN_RINGS.perDay + 10; n++) { todo(pc, `Look ${n}`); pc.h.clock.advance(10 * 60_000); }
  assert.equal(pc.h.notified.length, PLUGIN_RINGS.perDay);
});

test('a to-do that falls due or is free now counts too, and past the limit it does so without a notice', () => {
  const pc = pcOf();
  const first = pc.h.tasks.create({ title: 'Buy soil', assigneeKind: 'human', createdBy: 'human' });
  const later = todo(pc, 'Close the roof', { at: pc.h.clock.now() + 60_000 });
  const freed = todo(pc, 'Plant the beans', { dependsOn: [first.id] }); // it waits, so it rings when it is free
  many(pc, PLUGIN_RINGS.perHour);
  const before = pc.h.notified.length;
  pc.h.clock.advance(60_000);
  pc.h.ring();
  pc.h.tasks.finish(first.id, { status: 'done', summary: 'Ten bags' }, 'human');
  assert.equal(pc.h.notified.length, before);
  assert.equal(pc.h.tasks.get(freed.id)?.status, 'open');
  assert.ok(pc.h.tasks.get(later.id)?.ledger.ringedAt, 'its time was handled, so it does not ring late either');
});

test('several that fall due together leave out only the plugin\'s', () => {
  const pc = pcOf();
  const at = pc.h.clock.now() + 60_000;
  todo(pc, 'Close the roof', { at });
  pc.h.tasks.create({ title: 'Call the plumber', assigneeKind: 'human', createdBy: 'ag_ava', at });
  many(pc, PLUGIN_RINGS.perHour);
  pc.h.clock.advance(60_000);
  pc.h.ring();
  assert.equal(pc.h.notified.at(-1)!.title, 'Due: Call the plumber');
});

test('to-dos of a plugin that fall due together are one notice and count once', () => {
  const pc = pcOf();
  const at = pc.h.clock.now() + 2 * HOUR;
  many(pc, PLUGIN_RINGS.perHour + 5, { at });
  pc.h.clock.advance(2 * HOUR); // what they rang when they were given is out of the hour
  const before = pc.h.notified.length;
  pc.h.ring();
  assert.equal(pc.h.notified.length, before + 1);
  assert.doesNotMatch(pc.h.notified.at(-1)!.body, /without a notice/);
  many(pc, PLUGIN_RINGS.perHour - 1);
  assert.equal(pc.h.notified.length, before + PLUGIN_RINGS.perHour, 'the others of this hour still ring');
});

test('the last notice says so among others too', () => {
  const pc = pcOf();
  const at = pc.h.clock.now() + 60_000;
  todo(pc, 'Close the roof', { at });
  pc.h.tasks.create({ title: 'Call the plumber', assigneeKind: 'human', createdBy: 'ag_ava', at });
  many(pc, PLUGIN_RINGS.perHour - 2); // the roof rang once when it was given
  pc.h.clock.advance(60_000);
  pc.h.ring();
  assert.equal(pc.h.notified.at(-1)!.title, '2 to-dos due');
  assert.match(pc.h.notified.at(-1)!.body, /Call the plumber · .*without a notice/);
});

test('another plugin, an agent and what the person took in hand ring as ever', () => {
  const pc = pcOf();
  const mine = todo(pc, 'Close the roof', { at: pc.h.clock.now() + 2 * 60_000 });
  pc.h.tasks.update(mine.id, { notes: 'With the long pole' }, 'human');
  many(pc, PLUGIN_RINGS.perHour + 5);
  let count = pc.h.notified.length;
  todo(pc, 'Cut the hedge', { createdBy: GARDEN });
  assert.equal(pc.h.notified.length, ++count);
  todo(pc, 'Sign the plan', { createdBy: 'ag_ava' });
  assert.equal(pc.h.notified.length, ++count);
  pc.h.clock.advance(2 * 60_000);
  pc.h.ring();
  assert.equal(pc.h.notified.length, ++count, 'theirs since they changed it');
});

test('what an agent does with a plugin\'s task rings as ever', async () => {
  const pc = pcOf();
  const task = pc.h.tasks.create({ title: 'Order the beans', assigneeKind: 'agent', assigneeId: 'ag_ava', createdBy: FOCUS });
  const orphan = pc.h.tasks.create({ title: 'Mend the fence', assigneeKind: 'agent', assigneeId: 'ag_ava', createdBy: FOCUS });
  many(pc, PLUGIN_RINGS.perHour + 1);
  const count = pc.h.notified.length;
  await pc.h.tasks.give(task.id, 'human', 'ag_ava');
  assert.equal(pc.h.notified.length, count + 1, 'the agent hands it to the person');
  assert.doesNotMatch(pc.h.notified.at(-1)!.body, /without a notice/);
  pc.h.org.get('ag_ava')!.archivedAt = pc.h.clock.now();
  pc.h.bus.emit('agent.removed', { id: 'ag_ava' });
  assert.equal(pc.h.notified.length, count + 2, 'nobody has it any more');
  assert.equal(pc.h.notified.at(-1)!.taskId, orphan.id);
});

test('the same plugin under a new title has no new count, and a restart takes none away', () => {
  const pc = pcOf();
  many(pc, PLUGIN_RINGS.perHour);
  const count = pc.h.notified.length;
  todo(pc, 'Under a new name', { createdBy: pluginAuthor('focus', 'Focus 2') });
  assert.equal(pc.h.notified.length, count);
  assert.equal(new PluginAccount(pc.h.db).ring('focus', pc.h.clock.now()), 'quiet');
});

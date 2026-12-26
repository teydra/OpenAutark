// The code half of the skill page "plugins": its three whole examples run as they stand there, in real processes.
// An AI builds from exactly these lines, so a change of the interface that breaks them has to break here first.
// Owns: that the page's examples work. Never: the interface itself (host.test.ts) or the page's wording.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createSecurity } from '../../../src/runtime/security/service.ts';
import { securityDefaults } from '../../../src/shared/model/security-settings.ts';
import type { SettingsPatch } from '../../../src/shared/model/system.ts';
import { agent } from '../chat/harness.ts';
import { plugin, until } from './host-helpers.ts';

const page = readFileSync(new URL('../../../resources/skills/autark/plugins.md', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const examples = [...page.matchAll(/```ts\n([\s\S]*?)```/g)].map((found) => found[1]);

test('the smallest example gives its tool', { timeout: 120_000 }, async (t) => {
  const { plugin: dice } = plugin(t, { 'plugin.ts': examples[0] }, {}, 'dice');
  const rolled = Number(await dice.ask('tool', 'dice', {}));
  assert.ok(rolled >= 1 && rolled <= 6);
});

test('the whole example has a tool with an input, two methods, a listener and a turn line', { timeout: 120_000 }, async (t) => {
  const { plugin: focus, fixture } = plugin(t, { 'plugin.ts': examples[1] }, {}, 'focus');
  const turn = { agent: { id: 'ag_tom', name: 'Tom' }, reason: 'message', text: '' };
  const offers = await focus.start();
  assert.deepEqual([offers.tools.map((tool) => tool.name), offers.methods, offers.turn], [['begin'], ['begin', 'now'], true]);
  assert.deepEqual(offers.tools[0].input.required, ['minutes']);
  assert.deepEqual(await focus.ask('method', 'now', null), { until: 0, missed: 0, on: false });
  assert.equal(await focus.ask('hook', 'turn', turn), '');
  const begun = await focus.ask('tool', 'begin', { minutes: 5 }) as { on: boolean; until: number };
  assert.ok(begun.on && begun.until > Date.now());
  assert.match(String(await focus.ask('hook', 'turn', turn)), /in a focus time until \d\d:\d\d:\d\d/);
  const line = (authorKind: string): void => { fixture.bus.emit('message.created', { id: 'msg_1', conversationId: 'c', authorId: 'x', authorKind, kind: 'text', body: 'Hi' } as never); };
  line('agent');
  line('human');
  let missed = 0;
  for (let tries = 0; tries < 100 && !missed; tries++) {
    ({ missed } = await focus.ask('method', 'now', null) as { missed: number });
    if (!missed) await new Promise((resolve) => { setTimeout(resolve, 50); });
  }
  assert.equal(missed, 1, 'the agent\'s line counts, the person\'s does not');
});

test('the watching example tells the person of a long wait, once, also after a restart', { timeout: 120_000 }, async (t) => {
  const { plugin: stuck, fixture: f, again } = plugin(t, { 'plugin.ts': examples[2] }, {}, 'stuck');
  f.services.settings.update({ security: securityDefaults('trust') } as SettingsPatch);
  Object.assign(f.services, { security: createSecurity(() => f.services), plugins: { list: async () => [{ id: 'stuck', title: 'Stuck' }], get: async (id: string) => ({ id }) } });
  f.org.add(agent('ag_ava', 'Ava'));
  const DAY = 24 * 60 * 60_000;
  const wait = (title: string, since: number): string => { // the plugin reads this PC's own time
    f.clock.set(since);
    const { id } = f.tasks.create({ title, assigneeKind: 'agent', assigneeId: 'ag_ava', createdBy: 'human' });
    f.tasks.update(id, { status: 'waiting', waitingOn: { on: 'outside', why: 'The supplier answers' } }, 'ag_ava');
    return id;
  };
  const old = wait('Get the price list', Date.now() - 4 * DAY);
  wait('Order the paper', Date.now() - DAY);
  const told = () => f.tasks.list({ status: ['open'] }).filter((task) => task.title.startsWith('Stuck: '));

  await stuck.start();
  await until('the person is told', () => told().length > 0);
  await stuck.stop();
  const later = wait('Call the printer', Date.now() - 5 * DAY);
  await again().start();
  await until('the second one is told', () => told().length > 1);
  await new Promise((resolve) => { setTimeout(resolve, 300); }); // a double would come right behind it

  assert.deepEqual(told().map((task) => task.title).sort(), ['Stuck: Call the printer', 'Stuck: Get the price list']);
  for (const task of told()) {
    assert.deepEqual([task.assigneeKind, task.createdBy], ['human', 'ext:plugin:stuck:Stuck']);
    assert.ok(task.notes.startsWith(task.title.includes('printer') ? later : old), 'the notes name the task, so its link stands there');
  }
});

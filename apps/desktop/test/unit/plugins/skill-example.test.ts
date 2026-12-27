// The skill pages "plugins-code" and "plugins": the whole examples of a plugin's code run as they stand there, in real processes.
// An AI builds from exactly these lines, so a change of the interface that breaks them has to break here first.
// Owns: that the page's examples work. Never: the interface itself (host.test.ts) or the page's wording.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import { readSettings } from '../../../src/runtime/plugins/settings-fields.ts';
import { createSecurity } from '../../../src/runtime/security/service.ts';
import { securityDefaults } from '../../../src/shared/model/security-settings.ts';
import type { SettingsPatch } from '../../../src/shared/model/system.ts';
import { agent } from '../chat/harness.ts';
import { plugin, until } from './host-helpers.ts';

const pageOf = (name: string): string => readFileSync(new URL(`../../../resources/skills/autark/${name}.md`, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const examples = [...pageOf('plugins-code').matchAll(/```ts\n([\s\S]*?)```/g)].map((found) => found[1]);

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

test('the example with a key asks the service with what the person filled in, and its plugin.json has these fields', { timeout: 120_000 }, async (t) => {
  const manifest = [...pageOf('plugins').matchAll(/```json\n([\s\S]*?)```/g)].map((found) => JSON.parse(found[1]) as { settings?: unknown }).find((one) => one.settings);
  const read = readSettings(manifest?.settings);
  assert.deepEqual(read.fields.map((field) => [field.name, field.type, field.optional, field.default]), [
    ['town', 'string', false, undefined], ['unit', 'choice', false, 'C'], ['token', 'key', false, undefined],
  ]);
  assert.deepEqual(read.notes, []);

  const asked: string[] = [];
  const service = createServer((request, response) => {
    asked.push(`${request.url} ${request.headers.authorization}`);
    if (request.headers.authorization !== 'Bearer tok-1') { response.writeHead(401).end(); return; }
    response.setHeader('content-type', 'application/json');
    response.end('{"degrees":3}');
  });
  await new Promise<void>((resolve) => { service.listen(0, '127.0.0.1', resolve); });
  t.after(() => { service.close(); service.closeAllConnections(); });
  const code = examples[3].replace('https://api.weather.example', `http://127.0.0.1:${(service.address() as AddressInfo).port}`);
  assert.notEqual(code, examples[3]);
  let token = 'tok-1';
  const { plugin: weather, again } = plugin(t, { 'plugin.ts': code }, {}, 'weather', { settings: async () => ({ town: 'Bad Ischl', unit: 'C', token }) });

  assert.deepEqual(await weather.ask('tool', 'now', {}), { degrees: 3 });
  assert.deepEqual(await weather.ask('method', 'now', null), { degrees: 3 });
  assert.deepEqual(asked, Array(2).fill('/now?q=Bad%20Ischl&unit=C Bearer tok-1'));
  await weather.stop();
  token = 'tok-2';
  await assert.rejects(again().ask('tool', 'now', {}), /The weather service answered 401\./);
});

// Three handoff failures other agent frameworks reported (research 16.12.2026), pinned for Autark:
// a reply to a waiting handed-over task wakes its owner; a malformed split or give is a tool error the caller can
// repair and schedules nobody; "after" refers to task ids, so equal titles never collide.
// Owns: these assertions only. Never: real engines or timers.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { Registry } from '../../../src/runtime/tools/registry.ts';
import { taskTools } from '../../../src/runtime/tools/builtin/tasks.ts';
import { splitTools } from '../../../src/runtime/tools/builtin/agents-split.ts';
import type { ModeInfo } from '../../../src/shared/model/knowledge.ts';
import { threadOf } from '../../../src/runtime/tasks/thread.ts';
import { agent, harness, tick } from '../chat/harness.ts';
import { world } from '../splits/fixture.ts';

function setup() {
  const h = harness();
  for (const [id, name] of [['ag_ada', 'Ada'], ['ag_tom', 'Tom'], ['ag_lin', 'Lin']]) h.org.add(agent(id, name));
  h.services.runs = { item: () => undefined } as never;
  return { ...h, s: h.services as RuntimeServices };
}

test('a reply in a waiting handed-over task\'s thread wakes the agent that owns it now – no new routing', async () => {
  const h = setup();
  const task = h.tasks.create({ title: 'Sign the installer', assigneeKind: 'agent', assigneeId: 'ag_tom', createdBy: 'ag_ada' });
  threadOf(h.s, task.id);
  h.tasks.update(task.id, { status: 'waiting', waitingOn: { on: 'outside', why: 'the certificate' } }, 'ag_tom');
  const reply = async () => {
    await tick();
    h.db.run('DELETE FROM wakes');
    h.chats.send({ conversationId: task.id, authorId: HUMAN_ID, body: 'Here is the certificate.' });
    await tick();
    return h.wakeRows().map((row) => [row.agent_id, row.task_id]);
  };
  assert.deepEqual(await reply(), [['ag_tom', task.id]]);
  await h.tasks.give(task.id, 'ag_lin', 'ag_tom'); // handed on: the reply follows the owner
  assert.deepEqual(await reply(), [['ag_lin', task.id]]);
});

test('a malformed split or give is a tool error for the caller: nothing is stored, nobody is woken', async () => {
  const w = world();
  const h = setup();
  const general = { key: 'general', name: 'General', tools: ['*'] } as unknown as ModeInfo;
  const call = async (services: RuntimeServices, tools: typeof taskTools, name: string, args: unknown, id: string) => {
    const registry = new Registry({ services: () => services });
    for (const tool of tools) registry.register(tool);
    const out = await registry.call(name, args, { agent: agent('ag_ava', 'Ava'), runId: 'run_parent', conversationId: 'ch_launch', mode: 'general', signal: new AbortController().signal, status: () => {} }, id);
    return out;
  };
  Object.assign(w.services, { modes: { get: () => general }, tasks: { get: () => undefined }, paths: { workspace: 'C:/ws' } });
  const good = { title: 'Check', brief: 'Check it.' };
  const badSplits: unknown[] = [
    {}, { goal: 'g', parts: 'two of them' }, { goal: 'g', parts: [{ title: 'No brief' }] },
    { goal: 'g', parts: [good, { ...good, after: [2] }] }, { goal: 'g', parts: [good, { ...good, model: 'no-such-model' }] },
  ];
  for (const [i, args] of badSplits.entries()) {
    const out = await call(w.services, splitTools as never, 'agents.split', args, `split_${i}`);
    assert.equal(out.isError, true, `split #${i}`);
    assert.match(JSON.stringify(out.content), /Invalid arguments|Nothing was split/, `split #${i}`);
  }
  assert.equal(w.db.get<{ n: number }>('SELECT (SELECT COUNT(*) FROM split_groups) + (SELECT COUNT(*) FROM splits) + (SELECT COUNT(*) FROM wakes) AS n')!.n, 0);

  h.org.add(agent('ag_ava', 'Ava'));
  h.services.modes = { get: () => general } as never;
  const give = { title: 'Ship it', for: 'Tom', doneWhen: 'It is shipped' };
  const badGives: unknown[] = [
    { ...give, title: undefined }, { ...give, for: 'Nobody Atall' }, { ...give, doneWhen: ' ' },
    { ...give, after: 'Build it' }, { ...give, after: ['Build it'] }, { ...give, after: ['task_zz9zz9zz'] }, { ...give, effort: 'huge' },
  ];
  for (const [i, args] of badGives.entries()) {
    const out = await call(h.s, taskTools, 'tasks.add', args, `give_${i}`);
    assert.equal(out.isError, true, `give #${i}`);
  }
  await tick();
  assert.equal(h.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM tasks')!.n, 0);
  assert.deepEqual(h.wakeRows(), []);
  // the control: the same calls, repaired, go through – so the errors above are about the arguments
  const split = await call(w.services, splitTools as never, 'agents.split', { goal: 'g', parts: [good] }, 'split_ok');
  assert.equal(split.isError ?? false, false, JSON.stringify(split.content));
  const given = await call(h.s, taskTools, 'tasks.add', give, 'give_ok');
  assert.equal(given.isError ?? false, false, JSON.stringify(given.content));
  await tick();
  assert.deepEqual(h.wakeRows().map((row) => row.agent_id), ['ag_tom']);
});

test('"after" goes by task id: two tasks with one title do not collide', async () => {
  const h = setup();
  const make = (title: string, dependsOn?: string[]) => h.tasks.create({ title, assigneeKind: 'agent', assigneeId: 'ag_tom', createdBy: HUMAN_ID, ...(dependsOn ? { dependsOn } : {}) });
  const first = make('Build the app');
  const twin = make('Build the app');
  const next = make('Release', [twin.id]);
  h.tasks.finish(first.id, { status: 'done', summary: 'built', evidence: [] }, 'ag_tom');
  await tick();
  assert.equal(h.tasks.get(next.id)!.status, 'waiting', 'the twin with the same title releases nothing');
  h.tasks.finish(twin.id, { status: 'done', summary: 'built', evidence: [] }, 'ag_tom');
  await tick();
  assert.equal(h.tasks.get(next.id)!.status, 'open');
  assert.deepEqual(h.tasks.get(next.id)!.dependsOn, [twin.id]);
});

// "for: team" and paused agents (live test 01.12.2026 on 0.3.25, task B: the manager and the developer were paused, the
// free reviewer got nothing – the task went to the paused manager): a paused agent starts no turn, so neither the pick
// nor its fallback may hand it work. With nobody left who runs, the task stays open on a person's list and says it waits.
// Owns: these assertions only. Never: real engines or timers.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import { taskTools } from '../../../src/runtime/tools/builtin/tasks.ts';
import type { Agent } from '../../../src/shared/model/org.ts';
import { agent, harness } from '../chat/harness.ts';

type Decide = (request: { options: string[] }) => Promise<{ choice?: string; confidence: number; by: string }>;
const unsure: Decide = async (request) => ({ choice: request.options[0], confidence: 0.2, by: 'test' });

/** Manager, Developer and Reviewer as in the test company; `paused` names the ones on pause. */
function company(paused: string[], decide?: Decide, extra: Agent[] = []) {
  const asked: string[][] = [];
  const decisions = decide ? { available: () => true, decide: async (request: { options: string[] }) => { asked.push(request.options); return decide(request); } } : undefined;
  const h = harness({ decisions: decisions as never });
  const team = [
    agent('ag_manager', 'Manager', { role: 'Lead', mode: 'manager', createdAt: 1 }),
    agent('ag_developer', 'Developer', { role: 'Dev', createdAt: 2 }),
    agent('ag_reviewer', 'Reviewer', { role: 'Review', createdAt: 3 }),
    ...extra,
  ];
  for (const member of team) h.org.add(paused.includes(member.id) ? { ...member, status: 'paused' } : member);
  const give = (by: string = HUMAN_ID) => h.tasks.createTo({ title: 'Codezeile prüfen', createdBy: by }, 'team');
  return { ...h, asked, give };
}

test('the live case: manager and developer paused, one reviewer free – the reviewer gets it, not the paused manager', async () => {
  const h = company(['ag_manager', 'ag_developer'], unsure);
  const task = await h.give();
  assert.equal(task.assigneeId, 'ag_reviewer');
  assert.equal(task.status, 'open');
  assert.equal(h.asked.length, 0, 'one candidate: no model decision, the fallback decides');
});

test('no decision model: the paused manager is passed over too', async () => {
  const h = company(['ag_manager']);
  assert.notEqual((await h.give()).assigneeId, 'ag_manager');
});

test('an unsure decision between two free agents never ends at the paused manager', async () => {
  const h = company(['ag_manager'], unsure);
  const task = await h.give();
  assert.equal(h.asked.length, 1);
  assert.ok(['ag_developer', 'ag_reviewer'].includes(task.assigneeId!), `got ${task.assigneeId}`);
});

test('a failing decision with a paused manager never ends at it either', async () => {
  const h = company(['ag_manager'], async () => { throw new Error('model down'); });
  assert.ok(['ag_developer', 'ag_reviewer'].includes((await h.give()).assigneeId!));
});

test('a paused manager: the next manager that runs takes it, before a free colleague', async () => {
  const head = agent('ag_head', 'Head', { role: 'Head', mode: 'manager', status: 'working', createdAt: 9 });
  const h = company(['ag_manager'], unsure, [head]);
  assert.equal((await h.give()).assigneeId, 'ag_head');
});

test('a paused manager and no other: a free colleague before a busy one, and before the giver keeps it', async () => {
  const h = company(['ag_manager']);
  h.org.get('ag_reviewer')!.createdAt = 4;
  h.org.add(agent('ag_busy', 'Busy', { status: 'working', createdAt: 3 }));
  const task = await h.give('ag_developer');
  assert.equal(task.assigneeId, 'ag_reviewer');
});

test('an agent giver keeps it when every other agent is paused – never a paused one', async () => {
  const h = company(['ag_manager', 'ag_reviewer']);
  const task = await h.give('ag_developer');
  assert.deepEqual([task.assigneeId, task.status], ['ag_developer', 'open']);
});

test('all paused: it stays open on the person\'s list and says that it waits', async () => {
  const h = company(['ag_manager', 'ag_developer', 'ag_reviewer'], unsure);
  const task = await h.give();
  assert.equal(task.assigneeKind, 'human', 'never a paused agent');
  assert.equal(task.assigneeId, undefined);
  assert.equal(task.status, 'waiting');
  assert.equal(task.waitingOn?.who, HUMAN_ID);
  assert.match(task.waitingOn?.why ?? '', /paused/i);
  assert.equal(h.wakeRows().length, 0, 'nobody is woken for work that cannot start');
});

test('all paused, an agent asks through tasks.add: the answer says the task waits and why', async () => {
  const h = company(['ag_manager', 'ag_developer', 'ag_reviewer']);
  const outside = agent('ag_outside', 'Outside');
  const ctx: ToolContext = { agent: outside, runId: 'run_1', mode: 'general', services: h.services as RuntimeServices, signal: new AbortController().signal, status: () => {} };
  const out = await taskTools.find((tool) => tool.name === 'tasks.add')!.run({ title: 'Codezeile prüfen', for: 'team' } as never, ctx);
  const result = JSON.parse(String((out.content[0] as { text?: string }).text));
  assert.equal(result.status, 'waiting');
  assert.match(result.waiting ?? '', /paused/i);
});

test('handing the waiting task to a resumed agent ends the wait; handing a task to "team" with all paused starts it', async () => {
  const h = company(['ag_manager', 'ag_developer', 'ag_reviewer']);
  const waiting = await h.give();
  h.org.get('ag_reviewer')!.status = 'idle';
  const given = await h.tasks.give(waiting.id, 'team', HUMAN_ID);
  assert.deepEqual([given.assigneeId, given.status, given.waitingOn], ['ag_reviewer', 'open', undefined]);
  h.org.get('ag_reviewer')!.status = 'paused';
  const back = await h.tasks.give(given.id, 'team', HUMAN_ID);
  assert.deepEqual([back.assigneeKind, back.status], ['human', 'waiting']);
  assert.match(back.waitingOn?.why ?? '', /paused/i);
});

test('the picked agent was paused while the model decided: the fallback takes over', async () => {
  let h!: ReturnType<typeof company>;
  h = company([], async (request) => {
    h.org.get('ag_developer')!.status = 'paused';
    return { choice: request.options.find((option) => option.startsWith('Developer')), confidence: 0.95, by: 'test' };
  });
  assert.notEqual((await h.give()).assigneeId, 'ag_developer');
});

test('nobody paused: the fallback stays with the responsible manager', async () => {
  const h = company([], unsure);
  assert.equal((await h.give()).assigneeId, 'ag_manager');
});

// 08.12.2026 "Working forever" (first-setup test): a first task whose model refused the request ended 'failed' with
// no line anywhere the person looks – the task's room stayed "<agent> has it" until the next check-in, half an hour later,
// failed the same way. The person's request in a task's room that its owner's turn could not answer now gets the failed
// line (with Retry) a chat gets; once, not one per retry. Task work nobody asked for stays in the run journal.
// Owns: these assertions only. Never: real engines, a model, timers or sleeps.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { finishTurn } from '../../../src/runtime/agents/turn-finish.ts';
import { planTurn } from '../../../src/runtime/agents/turn-prepare.ts';
import { quickCreate } from '../../../src/runtime/tasks/quick.ts';
import { threadOf } from '../../../src/runtime/tasks/thread.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { setup } from '../agents/fixture.ts';

const REFUSED = 'The model did not accept this request. Check the selected model.';

function rig() {
  const h = setup();
  const fail = async (taskId: string, runId: string, message = REFUSED) => {
    const request = h.request({ runId, agentId: h.tom.id, conversationId: taskId, taskId, reason: 'task', control: { lastSeq: 0, steeredSeq: 0 } });
    const plan = (await planTurn(h.services, request))!;
    const seen = h.chats.messages(taskId, { limit: 50 }).at(-1)?.seq ?? 0;
    return finishTurn(h.services, plan, { ...h.routed(), lastSeq: seen }, request, h.attempt({ text: '', stop: 'error', error: { code: 'bad_request', message } }));
  };
  const own = (taskId: string) => h.chats.messages(taskId, { limit: 50 }).filter((message) => message.kind === 'text' && message.authorId === h.tom.id);
  return { ...h, fail, own };
}

test('the person\'s task whose turn fails says so in its room, once – a retry with the same error adds no second line', async () => {
  const h = rig();
  const { task } = await quickCreate(h.services, { text: 'Write three bakery jobs' }, HUMAN_ID);
  assert.equal(h.tasks.get(task.id)!.assigneeId, h.tom.id); // the router places it with the only agent
  await h.fail(task.id, 'run_1');
  assert.deepEqual(h.own(task.id).map((message) => [message.state, message.meta.error]), [['failed', REFUSED]]);
  await h.fail(task.id, 'run_2');
  assert.equal(h.own(task.id).length, 1, 'the same failure is already said');
  await h.fail(task.id, 'run_3', 'The model request failed (HTTP 418).');
  assert.deepEqual(h.own(task.id).map((message) => message.meta.error), [REFUSED, 'The model request failed (HTTP 418).'], 'another reason is news');
});

test('once per request: a post between two retries does not repeat the failure, a new request of the person gets its own', async () => {
  const h = rig();
  const { task } = await quickCreate(h.services, { text: 'Write three bakery jobs' }, HUMAN_ID);
  assert.equal(h.tasks.get(task.id)!.assigneeId, h.tom.id); // the router places it with the only agent
  const failed = () => h.own(task.id).filter((message) => message.state === 'failed').length;
  await h.fail(task.id, 'run_1');
  h.chats.postAgentMessage(task.id, h.tom.id, 'run_other', { body: 'Meanwhile: the list of bakeries is saved.' });
  await h.fail(task.id, 'run_2');
  assert.equal(failed(), 1, 'already said for this request');
  h.chats.send({ conversationId: task.id, body: 'Make it five', authorId: HUMAN_ID, authorKind: 'human', taskId: task.id });
  await h.fail(task.id, 'run_3');
  assert.equal(failed(), 2, 'the new request is owed its own line');
  await h.fail(task.id, 'run_4');
  assert.equal(failed(), 2);
});

test('task work no person waits on in its room: the failure stays in the run journal', async () => {
  const h = rig();
  const task = h.tasks.create({ title: 'Nightly index', assigneeKind: 'agent', assigneeId: h.tom.id, createdBy: h.tom.id });
  const room = threadOf(h.services, task.id, h.tom.id).id;
  assert.equal(room, task.id);
  await h.fail(task.id, 'run_1');
  assert.deepEqual(h.own(task.id), []);
});

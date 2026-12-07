// A person's first task answered where they look (07.12.2026, Sara's first-task test on 0.3.35: a task typed on the Tasks
// page ended "Done" in 26 s, its checklist only in the run log). The person's words stand in the task's room without a
// delivery (tasks/quick.ts firstLine), so they were nobody's own (chat/addressed.ts) and the safety net
// (agents/turn-finish.ts personChat) kept the closing words internal – unless the agent happened to write a <chat> block
// itself (the soup task of the same test did). tasks/thread.ts ownRequest makes those words the agent owner's own – when
// the line is stored and when a person's task reaches an agent, either first. Lines between agents stay as they were.
// Owns: these assertions only. Never: real engines, a model, timers or sleeps.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { finishTurn } from '../../../src/runtime/agents/turn-finish.ts';
import { planTurn } from '../../../src/runtime/agents/turn-prepare.ts';
import { quickCreate } from '../../../src/runtime/tasks/quick.ts';
import { addressedSeqs } from '../../../src/runtime/chat/addressed.ts';
import { startOf } from '../../../src/ui/chat/task-start.ts';
import type { EngineTurnResult } from '../../../src/runtime/engines/types.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { agent } from '../chat/harness.ts';
import { setup } from '../agents/fixture.ts';

const ASK = 'Mach mir bitte eine Checkliste für morgen früh in der Bäckerei, mit drei Punkten.';
const LIST = 'Checkliste für morgen früh:\n\n1. Öfen vorheizen\n2. Teig aus der Kühlung\n3. Kasse vorbereiten';

function rig() {
  const h = setup();
  /** Ends `agentId`'s task turn in the task's room with closing words `text` and no <chat> block. */
  const turn = async (agentId: string, taskId: string, text: string, runId = 'run_1', during?: () => void) => {
    const request = h.request({ runId, agentId, conversationId: taskId, taskId, reason: 'task', control: { lastSeq: 0, steeredSeq: 0 } });
    const plan = (await planTurn(h.services, request))!;
    during?.(); // what the turn's tools did
    const seen = h.chats.messages(taskId, { limit: 50 }).at(-1)?.seq ?? 0;
    const result: EngineTurnResult = { text, stop: 'done' };
    return finishTurn(h.services, plan, { ...h.routed(), lastSeq: seen }, request, h.attempt(result));
  };
  const lines = (taskId: string) => h.chats.messages(taskId, { limit: 50 }).filter((message) => message.kind === 'text');
  return { ...h, turn, lines };
}

test('the failing case: a Tasks-page task closed quietly – the closing words stand as one visible line in its room, the request once', async () => {
  const h = rig();
  const { task } = await quickCreate(h.services, { text: ASK, target: { kind: 'agent', id: h.tom.id } }, HUMAN_ID);
  // what Opus did on 0.3.35: the checklist only as closing words, the task closed quiet in that turn, its result pointing at "the chat"
  await h.turn(h.tom.id, task.id, LIST, 'run_1', () => h.tasks.finish(task.id, { status: 'done', summary: 'Checkliste im Chat geschickt.', quiet: true }, h.tom.id));
  assert.equal(h.tasks.get(task.id)!.status, 'done');
  const tom = h.lines(task.id).filter((message) => message.authorId === h.tom.id);
  assert.deepEqual(tom.map((message) => [message.body, message.silent]), [[LIST, false]], 'one visible line of the owner with the closing words');
  const asked = h.lines(task.id).filter((message) => message.authorId === HUMAN_ID);
  assert.deepEqual(asked.map((message) => message.body), [ASK], 'the request is stored once');
  // the UI draws no second bubble of the same words (TaskStart): the stored line holds them
  assert.equal(startOf(h.tasks.get(task.id)!, task.id, asked[0]), null);
  assert.notEqual(startOf(h.tasks.get(task.id)!, task.id, undefined), null, 'a room without that line still starts with the task');
});

test('either order: the person gives their own to-do to an agent after its words stand – the new owner answers in the room', async () => {
  const h = rig();
  const { task } = await quickCreate(h.services, { text: ASK, private: true }, HUMAN_ID); // the person's own to-do first
  const asked = h.lines(task.id).find((message) => message.authorId === HUMAN_ID)!;
  assert.equal(addressedSeqs(h.services, h.tom.id, task.id).has(asked.seq), false);
  await h.tasks.give(task.id, h.tom.id, HUMAN_ID);
  assert.equal(addressedSeqs(h.services, h.tom.id, task.id).has(asked.seq), true, 'given by the person: the request is the owner\'s own');
  await h.turn(h.tom.id, task.id, LIST);
  assert.deepEqual(h.lines(task.id).filter((message) => message.authorId === h.tom.id).map((message) => message.body), [LIST]);
});

test('between agents nothing changes: work an agent hands on does not make the person\'s words the next agent\'s own', async () => {
  const h = rig();
  const ida = h.org.add(agent('ag_ida', 'Ida'));
  const { task } = await quickCreate(h.services, { text: ASK, target: { kind: 'agent', id: h.tom.id } }, HUMAN_ID);
  await h.tasks.give(task.id, ida.id, h.tom.id);
  const asked = h.lines(task.id).find((message) => message.authorId === HUMAN_ID)!;
  assert.equal(addressedSeqs(h.services, ida.id, task.id).has(asked.seq), false);
  await h.turn(ida.id, task.id, 'Done, Tom – three points.', 'run_2');
  assert.deepEqual(h.lines(task.id).filter((message) => message.authorId === ida.id), [], 'Ida\'s closing words stay in her run log');
});

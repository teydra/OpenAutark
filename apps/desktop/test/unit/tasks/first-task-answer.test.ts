// A person's first task answered where they look (07.12.2026, Sara's first-task test on 0.3.35: a task typed on the Tasks
// page ended "Done" in 26 s, its checklist only in the run log). The person's words stand in the task's room without a
// delivery (tasks/quick.ts firstLine), so no addressed mark named them (chat/addressed.ts) and the safety net kept the
// closing words internal – unless the agent happened to write a <chat> block itself (the soup task of the same test did).
// CEO 19.12.2026: closing words are never posted; what personChat still routes is a written call's failed line (turn-finish.ts),
// so these cases end with one and check that it stands where the person looks.
// agents/turn-finish.ts personChat now reads it from the task row and the line (taskRequest): the request of the person who
// made or gave the task is its current agent owner's own – no stored mark, so an owner change and a turn on another PC
// (lines arrive there by sync, undelivered) hold too. Other lines stay as they were.
// Owns: these assertions only. Never: real engines, a model, timers or sleeps.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { finishTurn } from '../../../src/runtime/agents/turn-finish.ts';
import { planTurn } from '../../../src/runtime/agents/turn-prepare.ts';
import { quickCreate } from '../../../src/runtime/tasks/quick.ts';
import { addressedSeqs } from '../../../src/runtime/chat/addressed.ts';
import { threadOf } from '../../../src/runtime/tasks/thread.ts';
import { startOf } from '../../../src/ui/chat/task-start.ts';
import type { TurnRequest } from '../../../src/runtime/agents/turn-types.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { agent } from '../chat/harness.ts';
import { setup } from '../agents/fixture.ts';

const ASK = 'Mach mir bitte eine Checkliste für morgen früh in der Bäckerei, mit drei Punkten.';
const LIST = '[ran Bash: {"command":"echo checklist"}]'; // a written call: ran nothing, so the person who waits gets one failed line

function rig() {
  const h = setup();
  /** Ends `agentId`'s turn in the task's room with final text `text` and no <chat> block; `during`: what its tools did. */
  const turn = async (agentId: string, taskId: string, text: string, options: { runId?: string; reason?: TurnRequest['reason']; during?: () => void } = {}) => {
    const request = h.request({ runId: options.runId ?? 'run_1', agentId, conversationId: taskId, taskId, reason: options.reason ?? 'task', control: { lastSeq: 0, steeredSeq: 0 } });
    const plan = (await planTurn(h.services, request))!;
    options.during?.();
    const seen = h.chats.messages(taskId, { limit: 50 }).at(-1)?.seq ?? 0;
    return finishTurn(h.services, plan, { ...h.routed(), lastSeq: seen }, request, h.attempt({ text, stop: 'done' }));
  };
  const lines = (taskId: string, authorId?: string) => h.chats.messages(taskId, { limit: 50 }).filter((message) => message.kind === 'text' && (!authorId || message.authorId === authorId));
  return { ...h, turn, lines };
}

test('the failing case: a Tasks-page task closed quietly – the person who waits sees its one failed line in its room, the request once', async () => {
  const h = rig();
  const { task } = await quickCreate(h.services, { text: ASK }, HUMAN_ID); // the router places it with the only agent, Tom
  assert.equal(h.tasks.get(task.id)!.assigneeId, h.tom.id);
  const asked = h.lines(task.id, HUMAN_ID);
  assert.deepEqual(asked.map((message) => message.body), [ASK], 'the request is stored once');
  assert.equal(addressedSeqs(h.services, h.tom.id, task.id).size, 0, 'no stored mark: the rule is read at the turn\'s end');
  // as on 0.3.35 the task closed quiet in that turn, its result pointing at "the chat" – here the turn's text was a written call
  await h.turn(h.tom.id, task.id, LIST, { during: () => h.tasks.finish(task.id, { status: 'done', summary: 'Checkliste im Chat geschickt.', quiet: true }, h.tom.id) });
  assert.equal(h.tasks.get(task.id)!.status, 'done');
  assert.deepEqual(h.lines(task.id, h.tom.id).map((message) => [message.body, message.state, message.silent ?? false]), [['', 'failed', false]], 'one visible failed line of the owner');
  assert.deepEqual(h.lines(task.id, HUMAN_ID).map((message) => message.body), [ASK], 'still once');
  // the UI draws no second bubble of the same words (TaskStart): the stored line holds them
  assert.equal(startOf(h.tasks.get(task.id)!, task.id, h.chats.messages(task.id, { limit: 50 })), null);
  assert.notEqual(startOf(h.tasks.get(task.id)!, task.id), null, 'a room without that line still starts with the task');
});

// B-054 return path (src/runtime/tasks/human.ts answer, answer-receipt.ts, decline.ts): a to-do with no
// chat and no message is answered and declined like any other – the answer is stored on its row, no
// line is posted anywhere and the author agent is woken on its task with no chat (never a hidden
// one), the person's line in its note. A line the person typed (tasks/quick.ts) has no chat either, nor does a to-do only
// started in a chat (rebuild tasks P2). A to-do from an ask block in a chat keeps the person's line there (B-076: and its
// author is woken as for a typed line).
// 04.12.2026 (A3 rule 1): an agent's ask with no line answers into its task's room, as a line there; only the person's own
// to-do stays chat-free.
// Owns: these assertions only. Never: real timers or model calls.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent, harness } from '../chat/harness.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { quickCreate } from '../../../src/runtime/tasks/quick.ts';

function setup() {
  const h = harness();
  h.org.add(agent('ag_mara', 'Mara', { mode: 'manager', createdAt: 1 }));
  const messages = () => h.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM messages')!.n;
  return { ...h, messages };
}

const confirm = { type: 'confirm', instructions: 'Approve the newsletter text' } as const;

test('B-054: the person\'s own chat-free to-do is answered on its row – no line anywhere, nobody to wake', () => {
  const h = setup();
  const todo = h.tasks.create({ title: 'Approve the text', assigneeKind: 'human', widget: confirm, createdBy: HUMAN_ID });
  const before = h.messages();
  assert.equal(h.tasks.answer({ taskId: todo.id, answer: { confirmed: true }, by: HUMAN_ID })?.status, 'done');
  assert.deepEqual(h.tasks.get(todo.id)?.result?.answer, { confirmed: true });
  assert.equal(h.messages(), before, 'no receipt posted anywhere');
  assert.deepEqual(h.wakeRows().filter((row) => row.reason === 'answer' || row.reason === 'message'), []);
});

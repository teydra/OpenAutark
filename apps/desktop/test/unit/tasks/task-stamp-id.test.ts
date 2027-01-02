// A new task's id is a stamp (P0, 04.12.2026; runtime/tasks/create.ts syncedId): with stamps on the task and its room carry the
// stamp, an agent's <chat to="<stamp>"> lands in that room, a task spot in a line is made for the stamp and the chip is drawn
// only where the task cache has the task (a stamp no task has stays text); with stamps off the old task_ shape; a
// notification's `taskId` may be a stamp (main/host-services.ts navigateTarget).
// Owns: these assertions only. Never: real engines, timers or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Marked } from 'marked';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { isStamp } from '../../../src/shared/stamp.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { createNumbers } from '../../../src/runtime/numbers/index.ts';
import { ChatOutbox } from '../../../src/runtime/agents/chat-out.ts';
import { roomOf, threadOf } from '../../../src/runtime/tasks/thread.ts';
import { taskRefExtension, taskRefRenderer } from '../../../src/ui/tasks/task-refs.ts';
import { navigateTarget } from '../../../src/main/host-services.ts';
import { agent, harness } from '../chat/harness.ts';
import { SEED, clock, company } from '../numbers/rig.ts';

function setup(stamps: boolean) {
  const db = company(SEED);
  const h = harness({ db });
  createNumbers({ db, clock, stampIds: stamps });
  h.org.add(agent('ag_max', 'Max'));
  h.services.runs = { item: () => undefined, get: () => undefined } as never;
  return { ...h, s: h.services as RuntimeServices };
}

test('stamps on: <chat to="<stamp>"> lands in that task\'s room', async () => {
  const h = setup(true);
  const task = h.tasks.create({ title: 'Windows code signing', assigneeKind: 'agent', assigneeId: 'ag_max', createdBy: HUMAN_ID });
  const out = new ChatOutbox(h.s, { agentId: 'ag_max', runId: 'run_1' });
  out.segment(`<chat to="${task.id}">The certificate is ready.</chat>`, true);
  await out.done();
  assert.deepEqual(out.notes, []);
  assert.deepEqual(out.posted, [task.id]);
  const said = h.chats.messages(task.id, { limit: 50 }).find((line) => line.kind === 'text');
  assert.equal(said?.body, 'The certificate is ready.');
});

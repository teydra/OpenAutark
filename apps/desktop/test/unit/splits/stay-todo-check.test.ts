// Piece A: a part stays with a to-do of a quest, or with the quest. The room of both is the quest's (src/runtime/tasks/thread.ts
// roomOf), and the done check and the quiet pass (tasks/ownership.ts willWake) see it there: the main part gets no reminder of
// what its part looks after, and goes on getting those of the quest's other to-dos.
// Owns: these assertions only. Never: real engines, accounts, timers or sleeps.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lineTarget } from '../../../src/runtime/agents/chat-line.ts';
import { TurnExecutor } from '../../../src/runtime/agents/turn.ts';
import { Journal } from '../../../src/runtime/runs/journal.ts';
import { beginStay, stayIn } from '../../../src/runtime/splits/stays.ts';
import { NUDGES, QUIET_MS } from '../../../src/runtime/tasks/ownership.ts';
import type { WakeReason } from '../../../src/shared/model/runs.ts';
import { setup } from '../agents/fixture.ts';

function world() {
  const h = setup();
  Object.assign(h.services, {
    runs: new Journal({ db: h.db, bus: h.bus, clock: h.clock }),
    router: { route: async () => h.route },
    tools: { ...h.services.tools, get: (name: string) => ({ name, category: 'write_local' }) },
  });
  const quest = h.tasks.create({ title: 'Ten days of reports', assigneeKind: 'agent', assigneeId: h.tom.id, createdBy: 'human' });
  const todo = h.tasks.create({ title: 'Write the daily report', assigneeKind: 'agent', assigneeId: h.tom.id, createdBy: 'human', parentId: quest.id });
  let n = 0;
  /** One turn on the to-do as the dispatcher runs it; `during`: what it does while it runs. */
  const turn = async (reason: WakeReason, text: string, during?: () => void) => {
    h.wakes.claim(h.tom.id);
    h.state.script = async () => { during?.(); return { text, stop: 'done' }; };
    await new TurnExecutor(() => h.services).execute(h.request({ runId: `run_${++n}`, taskId: todo.id, reason }));
  };
  /** As agents.split_tell {stay: <a task's id>} files it (tools/builtin/agents-split-tell.ts settle). */
  const stay = (taskId = todo.id) => {
    const where = lineTarget(h.services, h.tom.id, taskId);
    assert.ok('conversationId' in where && where.taskRoom, 'a task id names its room');
    beginStay(h.services, { splitId: 'sp_1', agentId: h.tom.id, conversationId: where.conversationId, taskId, read: 0 });
    return where.conversationId;
  };
  const reminders = (taskId = todo.id) => h.wakes.list(h.tom.id).filter((wake) => wake.taskId === taskId && wake.claimedAt === undefined && wake.reason === 'retry');
  return { ...h, quest, todo, turn, stay, reminders };
}

test('a part stays with a to-do of a quest: the done check does not send the main turn back into it', async () => {
  const h = world();
  let room = '';
  await h.turn('task', 'A part of me looks after it.', () => { room = h.stay(); });
  assert.equal(room, h.quest.id, 'the to-do has no room of its own: the stay is filed under the quest');
  assert.ok(stayIn(h.db, h.tom.id, h.quest.id), 'the part stays');
  const reminded = h.reminders().map((wake) => wake.note);
  for (let i = 0; i < NUDGES; i++) await h.turn('retry', `My part has it ${i}.`);
  const told = h.chats.messages(h.quest.id).filter((line) => /waiting on you|paused this task/.test(line.body ?? '')).map((line) => line.body);
  // The turn that gave the to-do to the part is not reminded of it, the to-do does not end up waiting on the person as stuck,
  // and Autark writes no line about it into the room where the part answers.
  assert.deepEqual({ reminded, status: h.tasks.get(h.todo.id)!.status, told }, { reminded: [], status: 'open', told: [] });
});

for (const place of ['todo', 'quest'] as const) test(`a part stays with ${place === 'todo' ? 'a to-do of a quest' : 'the whole quest'}: a quiet day there is no reason to wake the main turn`, () => {
  const h = world();
  h.wakes.claim(h.tom.id);
  h.stay(h[place].id);
  h.clock.advance(QUIET_MS + 1);
  assert.equal(h.ownership.quietPass(), 0, 'the part rests there until a line comes');
  assert.deepEqual(h.reminders().map((wake) => wake.note), []);
});

test('the quest\'s other to-do is still the main part\'s: a quiet day brings its reminder', () => {
  const h = world();
  const other = h.tasks.create({ title: 'Print them', assigneeKind: 'agent', assigneeId: h.tom.id, createdBy: 'human', parentId: h.quest.id });
  h.wakes.claim(h.tom.id);
  h.stay();
  h.clock.advance(QUIET_MS + 1);
  assert.equal(h.ownership.quietPass(), 1);
  assert.deepEqual([h.reminders().length, h.reminders(other.id).length], [0, 1]);
});

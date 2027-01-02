// B-050 integration of the verification round's cross-area fixes in the chat core and delivery:
// K4 – a quiet reply to an agent's line mentions nobody by itself (no wake, no steer; that agent picks it up
// later), a quiet owner line never ends the owner's pause, and an important line past the brake is stored as
// normal (its badge agrees with the push it does not get); K2 – a notification of a room of two carries its topic, a chat started without a title stays untitled, and a
// default 1:1 its partner left keeps the partner's name.
// Owns: these assertions only. Never: real engines, timers or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { isPaused } from '../../../src/shared/model/tasks.ts';
import { findOrCreateDirect } from '../../../src/runtime/chat/direct.ts';
import { pickUpQuiet } from '../../../src/runtime/chat/quiet-pickup.ts';
import { chatTitleFor } from '../../../src/runtime/chat/titles.ts';
import { agent, harness } from './harness.ts';

function setup() {
  const h = harness();
  h.org.add(agent('ag_tom', 'Tom'));
  h.org.add(agent('ag_mara', 'Mara'));
  return h;
}

test('K4: a quiet owner line never ends the owner\'s pause; a normal one in the task\'s room does – one in a chat never (rebuild tasks P2)', () => {
  const h = setup();
  const chat = findOrCreateDirect(h.services, HUMAN_ID, 'ag_tom', { createdBy: HUMAN_ID });
  const task = h.tasks.create({ conversationId: chat, title: 'Cut the launch video', assigneeKind: 'agent', assigneeId: 'ag_tom', createdBy: HUMAN_ID });
  h.tasks.pause(task.id, HUMAN_ID); // its Paused line makes its room
  h.db.run('DELETE FROM wakes');
  h.chats.send({ conversationId: task.id, authorId: HUMAN_ID, body: 'note for later: blue logo', silent: true });
  assert.ok(isPaused(h.tasks.get(task.id)!), 'still paused');
  assert.deepEqual(h.wakeRows().filter((row) => row.task_id === task.id), [], 'no task wake');
  h.chats.send({ conversationId: chat, authorId: HUMAN_ID, body: 'how is the weather?' });
  assert.ok(isPaused(h.tasks.get(task.id)!), 'a line in the chat it came from is no line in the task');
  h.chats.send({ conversationId: task.id, authorId: HUMAN_ID, body: 'go on' });
  assert.ok(!isPaused(h.tasks.get(task.id)!), 'a normal line in its room resumes it');
});

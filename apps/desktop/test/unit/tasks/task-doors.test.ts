// The doors of the one task door (rebuild tasks P7, 30.11.2026; runtime/tasks/line.ts, handlers task-center.ts): the Android
// bubble, the float bar and the chat's /todo all send tasks.addLine and name themselves (`from`) – 'phone' and 'float' are
// the task's origin, `{ chat }` its chat (one the caller reads; the line rule runs as typed: one task per line, a time
// phrase gives the time); no door picks a receiver – the door's own default does; anything else in `from` is refused.
// Owns: these assertions only. Never: the line rule itself (add-line.test.ts) or a model.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { AddLineResult } from '../../../src/shared/model/task-center.ts';
import { OWNER, TODO_ONLY, TestClient, rpcFixture } from '../rpc/s1-helpers.ts';
import { peopleRig } from '../people/rig.ts';

function setup() {
  const f = rpcFixture({ table: createHandlerTable() });
  return { ...f, owner: new TestClient(f.server, OWNER), todo: new TestClient(f.server, TODO_ONLY) };
}

test('a colleague\'s /todo: from a chat she is in it stands with that chat as origin; a chat she does not read is not found', async (t) => {
  const r = peopleRig();
  t.after(() => r.cleanup());
  const anna = await r.join('Anna Berg', { scopes: { spaces: ['sp_company'], startChats: true, assignAgents: true } });
  const hers = r.chats.create({ title: 'Booth', agentIds: [], people: [anna.person.id], createdBy: HUMAN_ID });
  const other = r.chats.create({ title: 'Board', agentIds: [], createdBy: HUMAN_ID });
  const made = await anna.client.call<AddLineResult>('tasks.addLine', { text: 'Print the flyers', clientId: 'a1', from: { chat: hers.id } });
  assert.equal(r.tasks.get(made.tasks[0].id)!.origin?.source, `chat:${hers.id}`);
  await assert.rejects(anna.client.call('tasks.addLine', { text: 'x', clientId: 'a2', from: { chat: other.id } }), /not found/i);
});

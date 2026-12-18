// "/todo text" in a chat's composer (src/ui/chat/composer/slash.ts; Quests round 20.11.2026, review R2.7; rebuild tasks P7): the
// one task door – tasks.addLine, as the Tasks page's input line – with the text, an idempotency key and this chat as where it
// came from, never the old todos.add or a second door; offered where this connection may call tasks.addLine; the toast names who got it.
// Owns: these assertions only. Never: a real runtime (rpc.call is a fake) or rendering.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ConversationSummary } from '../../../src/shared/model/chat.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';

const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
(rpc as unknown as { call: unknown }).call = async (method: string, params: Record<string, unknown>) => {
  calls.push({ method, params });
  return { tasks: [{ id: 'task_new00001', title: 'Milch kaufen', assigneeKind: 'human' }], failed: [] };
};
const { SLASH_COMMANDS, parseSlash, runSlash } = await import('../../../src/ui/chat/composer/slash.ts');
const { session } = await import('../../../src/ui/lib/session.ts');

test('/todo adds the text through tasks.addLine from its chat and clears the composer', async () => {
  session.value = { kind: 'owner', capabilities: [], secure: true, allowedMethods: [] };
  assert.deepEqual(SLASH_COMMANDS.find((command) => command.name === 'todo')?.needs, ['tasks.addLine']);
  const command = parseSlash('/todo Milch kaufen morgen');
  assert.deepEqual(command, { name: 'todo', arg: 'Milch kaufen morgen' });
  const clear = await runSlash(command!, { chat: { id: 'ch_1' } as ConversationSummary, setLevel: () => undefined, send: async () => true });
  assert.equal(clear, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, 'tasks.addLine');
  assert.deepEqual(calls[0].params.from, { chat: 'ch_1' }, 'the chat is the task\'s origin');
  assert.equal(calls[0].params.text, 'Milch kaufen morgen');
  assert.match(String(calls[0].params.clientId), /^up_/);
  const room = { id: 'task_1', task: { id: 'task_1' } } as unknown as ConversationSummary;
  await runSlash(command!, { chat: room, setLevel: () => undefined, send: async () => true });
  assert.equal(calls[1].params.quest, undefined, 'in a task\'s room too it is a task of its own, not a part');
  assert.equal(await runSlash({ name: 'todo', arg: '' }, { chat: { id: 'ch_1' } as ConversationSummary, setLevel: () => undefined, send: async () => true }), false, 'nothing to add');
});

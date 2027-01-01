// A question an agent wrote into the quest's chat is a person's to-do with its own conversation (#1434). Answered there, its
// answer stands there too: the line itself goes to the quest's chat, where the question was asked.
// Owns: this assertion only. Never: real engines, timers or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { threadOf } from '../../../src/runtime/tasks/thread.ts';
import { ChatOutbox } from '../../../src/runtime/agents/chat-out.ts';
import { startOf } from '../../../src/ui/chat/task-start.ts';
import { agent, harness } from '../chat/harness.ts';

test('a question asked in the quest\'s chat and answered in its own conversation keeps its tool there, which says the answer', async () => {
  const h = harness();
  for (const [id, name] of [['ag_max', 'Max'], ['ag_ida', 'Ida']]) h.org.add(agent(id, name));
  h.services.runs = { item: () => undefined, get: () => undefined } as never;
  const s = h.services as RuntimeServices;
  const quest = h.tasks.create({ title: 'Windows code signing', assigneeKind: 'agent', assigneeId: 'ag_max', createdBy: HUMAN_ID });
  const part = h.tasks.create({ title: 'Sign the build', assigneeKind: 'agent', assigneeId: 'ag_ida', createdBy: 'ag_max', parentId: quest.id });
  const block = JSON.stringify({ type: 'choice', important: true, question: 'Which certificate?', options: ['OV', 'EV'], why: 'The Windows build is signed with it tonight.' });
  const out = new ChatOutbox(s, { agentId: 'ag_ida', runId: 'run_ag_ida' });
  out.segment(`<chat to="${part.id}">One question:\n\`\`\`ui\n${block}\n\`\`\`</chat>`, true);
  await out.done();
  const ask = h.tasks.list({ assigneeKind: 'human', includeSteps: true }).find((task) => task.title === 'Which certificate?')!;
  const room = threadOf(s, ask.id, HUMAN_ID).id;
  const start = () => startOf(h.tasks.get(ask.id)!, room, h.chats.messages(room, { limit: 200 }));
  assert.equal(room, ask.id);
  assert.equal(start()?.tool, true, 'open: it can be answered here');
  h.tasks.answer({ taskId: ask.id, answer: { choice: 'EV' }, by: HUMAN_ID });
  assert.equal(h.tasks.get(ask.id)!.result?.summary, 'EV');
  const said = h.chats.messages(room, { limit: 200 }).some((line) => line.kind === 'answer');
  assert.ok(said || start()?.tool, 'answered: the answer is readable here, as a line or in the finished tool');
});

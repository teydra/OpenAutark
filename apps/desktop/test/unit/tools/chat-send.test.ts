// chat.send (tools/builtin/chat-send.ts, 06.12.2026): a line posted by a tool call whose result confirms it – each message's
// chat, number and id –, the same rooms and levels as a <chat> block (agents/chat-line.ts): a member chat, a task's id as
// its room (quiet by default, a part's line names the part), push = important, quiet = silent; the turn's chat by default;
// a chat the agent is no member of is refused by name and gets nothing, the others still do; posted with the run's id so
// the closing-text safety net counts the chat as answered (agents/net-repeat.ts saidThisRun).
// Owns: these assertions only. Never: real engines, timers or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { saidThisRun } from '../../../src/runtime/agents/net-repeat.ts';
import { chatTools } from '../../../src/runtime/tools/builtin/chat.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import { agent, harness } from '../chat/harness.ts';

function setup() {
  const h = harness();
  h.org.add(agent('ag_ava', 'Ava'));
  h.org.add(agent('ag_ben', 'Ben'));
  h.services.runs = { item: () => undefined, get: () => undefined } as never;
  const send = async (args: Record<string, unknown>, conversationId?: string) => {
    const ctx = {
      agent: h.org.get('ag_ava')!, runId: 'run_ava', mode: 'general', conversationId,
      services: h.services as RuntimeServices, signal: new AbortController().signal, status: () => {},
    } as ToolContext;
    const out = await chatTools.find((item) => item.name === 'chat.send')!.run(args as never, ctx);
    const text = (out.content[0] as { text: string }).text;
    return { failed: out.isError === true, text, data: (out.structured ?? {}) as { ok?: boolean; sent?: Array<{ chatId: string; seq: number; messageId: string; task?: string }>; failed?: Array<{ to: string; why: string }> } };
  };
  return { ...h, send };
}

test('chat.send posts into a member chat and answers with its chat, number and id; push is important, quiet is silent', async () => {
  const h = setup();
  const chat = h.chats.create({ agentIds: ['ag_ava'], createdBy: HUMAN_ID });
  const out = await h.send({ to: chat.id, text: ' Draft is ready. ' });
  assert.equal(out.failed, false, out.text);
  assert.equal(out.data.ok, true);
  const [sent] = out.data.sent!;
  const message = h.chats.message(sent!.messageId)!;
  assert.deepEqual([sent!.chatId, sent!.seq], [chat.id, message.seq]);
  assert.deepEqual([message.body, message.authorId, message.authorKind, message.priority, message.silent], ['Draft is ready.', 'ag_ava', 'agent', 'normal', false]);
  assert.equal(saidThisRun(h.services as RuntimeServices, { runId: 'run_ava', agentId: 'ag_ava', chatId: chat.id }), true, 'the run\'s id: the safety net sees the chat answered');

  const push = await h.send({ to: chat.id, text: 'Build is broken', level: 'push' });
  assert.equal(h.chats.message(push.data.sent![0]!.messageId)!.priority, 'important');
  const quiet = await h.send({ to: chat.id, text: 'Step 2 of 5', level: 'quiet' });
  assert.equal(h.chats.message(quiet.data.sent![0]!.messageId)!.silent, true);
});

test('chat.send: the turn\'s chat by default; a chat I am no member of gets nothing and is named, the others still get the line', async () => {
  const h = setup();
  const mine = h.chats.create({ agentIds: ['ag_ava'], createdBy: HUMAN_ID });
  const bens = h.chats.create({ agentIds: ['ag_ben'], createdBy: HUMAN_ID });
  const here = await h.send({ text: 'Here' }, mine.id);
  assert.equal(here.data.sent![0]!.chatId, mine.id);

  const before = h.chats.messages(bens.id).length;
  const alone = await h.send({ to: bens.id, text: 'Hi Ben' });
  assert.equal(alone.failed, true);
  assert.match(alone.text, /^Nothing was sent\. .*I am no member of a chat/);
  assert.equal(h.chats.messages(bens.id).length, before, 'nothing posted there');

  const both = await h.send({ to: [mine.id, bens.id, mine.id], text: 'Status: green' });
  assert.equal(both.failed, false, 'one arrived');
  assert.equal(both.data.ok, false, 'but not all');
  assert.deepEqual(both.data.sent!.map((item) => item.chatId), [mine.id], 'each chat once');
  assert.deepEqual(both.data.failed!.map((item) => item.to), [bens.id]);

  assert.match((await h.send({ text: 'Nowhere' })).text, /Give to/, 'no chat named and none in the turn');
  assert.match((await h.send({ to: mine.id, text: '   ' })).text, /Nothing to send/);
});

test('chat.send to a task\'s id: its room, quiet by default unless it asks; a part\'s line lands in the top task\'s room naming the part', async () => {
  const h = setup();
  const job = h.tasks.create({ title: 'Ship the release', assigneeKind: 'agent', assigneeId: 'ag_ben', createdBy: HUMAN_ID });
  const part = h.tasks.create({ title: 'Sign the build', assigneeKind: 'agent', assigneeId: 'ag_ava', createdBy: 'ag_ben', parentId: job.id });
  const out = await h.send({ to: part.id, text: 'Certificate found.' });
  assert.equal(out.failed, false, out.text);
  const sent = out.data.sent![0]!;
  assert.deepEqual([sent.chatId, sent.task], [job.id, part.id]);
  const line = h.chats.message(sent.messageId)!;
  assert.deepEqual([line.taskId, line.silent], [part.id, true], 'progress in a task\'s room is quiet');
  const loud = await h.send({ to: part.id, text: 'Certificate expired', level: 'push' });
  assert.equal(h.chats.message(loud.data.sent![0]!.messageId)!.priority, 'important');
});

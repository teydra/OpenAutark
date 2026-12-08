// chat.send (tools/builtin/chat-send.ts, 06.12.2026): a line posted by a tool call whose result confirms it – each message's
// chat, number and id –, the same rooms and levels as a <chat> block (agents/chat-line.ts): a member chat, a task's id as
// its room (quiet by default, a part's line names the part), push = important, quiet = silent; the turn's chat by default;
// a chat the agent is no member of is refused by name and gets nothing, the others still do; posted with the run's id so
// the closing-text safety net counts the chat as answered (agents/net-repeat.ts saidThisRun). The pre-send look: in a chat
// with a person, lines others wrote since I last saw it hold the line (held: true, nothing posted) unless force: true;
// agent-only rooms and task threads post without it.
// Owns: these assertions only. Never: real engines, timers or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { saidThisRun } from '../../../src/runtime/agents/net-repeat.ts';
import { noteSeen, seenOf } from '../../../src/runtime/agents/pre-send.ts';
import { chatTools } from '../../../src/runtime/tools/builtin/chat.ts';
import { threadNews } from '../../../src/runtime/tasks/thread.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import { agent, harness, tick } from '../chat/harness.ts';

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

test('the owner\'s line once a person\'s task is done is its answer: unread for them (the task\'s dot), no colleague woken; quiet stays quiet (Sara\'s first setup, 0.3.37)', async () => {
  const h = setup();
  const job = h.tasks.create({ title: 'What should the bakery post?', assigneeKind: 'agent', assigneeId: 'ag_ava', createdBy: HUMAN_ID });
  const line = async (text: string, level?: string) => {
    const out = await h.send({ to: job.id, text, ...(level ? { level } : {}) });
    assert.equal(out.failed, false, out.text);
    return h.chats.message(out.data.sent![0]!.messageId)!;
  };
  assert.equal((await line('Looking at the shop first.')).silent, true, 'progress while it runs stays quiet');
  h.tasks.finish(job.id, { status: 'done', summary: 'Answered' }, 'ag_ava');
  h.chats.setMembers(job.id, { add: ['ag_ben'] }, HUMAN_ID); // a colleague in the room: the answer speaks to the person, not to him
  const before = h.wakeRows().filter((row) => row.agent_id === 'ag_ben').length;
  const answer = await line('Post the Saturday bread, with a photo.');
  assert.deepEqual([answer.silent, answer.meta.toAsker], [false, true]);
  assert.ok(threadNews(h.services as RuntimeServices, HUMAN_ID).includes(job.id), 'the dot on the task');
  await tick();
  assert.equal(h.wakeRows().filter((row) => row.agent_id === 'ag_ben').length, before, 'no colleague woken');
  assert.equal((await line('Filed the notes.', 'quiet')).silent, true);

  const agents = h.tasks.create({ title: 'Check the figures', assigneeKind: 'agent', assigneeId: 'ag_ava', createdBy: 'ag_ben' });
  h.tasks.finish(agents.id, { status: 'done', summary: 'Checked' }, 'ag_ava');
  const out = await h.send({ to: agents.id, text: 'All add up.' });
  assert.equal(h.chats.message(out.data.sent![0]!.messageId)!.silent, true, 'a task no person asked for: quiet as before');
});

test('chat.send in a chat with a person: lines others wrote since I last saw it hold it – nothing posted, held: true with them; force: true posts', async () => {
  const h = setup();
  const group = h.chats.create({ agentIds: ['ag_ava', 'ag_ben'], createdBy: HUMAN_ID });
  const asked = h.chats.send({ conversationId: group.id, authorId: HUMAN_ID, authorKind: 'human', body: 'Who checks the release?', deliver: false });
  h.chats.markRead(group.id, 'ag_ava', asked.seq); // the person's line came into my context
  assert.equal((await h.send({ to: group.id, text: 'I do.' })).data.ok, true, 'nothing new since: it posts');

  h.chats.send({ conversationId: group.id, authorId: 'ag_ben', authorKind: 'agent', body: 'I checked it already, all green.', deliver: false });
  const before = h.chats.messages(group.id).length;
  const held = await h.send({ to: group.id, text: 'The release looks fine.' });
  const data = held.data as { ok?: boolean; held?: boolean; heldIn?: Array<{ chatId: string; newLines: string }>; next?: string; sent?: unknown };
  assert.equal(held.failed, false, 'a hold is no error');
  assert.deepEqual([data.ok, data.held, data.sent], [false, true, undefined]);
  assert.equal(data.heldIn![0]!.chatId, group.id);
  assert.match(data.heldIn![0]!.newLines, /^Ben at .+ \(#\d+\): "I checked it already, all green\."$/);
  assert.equal(data.next, 'Read them; send again with force: true if your line still adds something.');
  assert.equal(h.chats.messages(group.id).length, before, 'nothing posted');

  const forced = await h.send({ to: group.id, text: 'The release looks fine.', force: true });
  assert.equal(forced.data.ok, true, 'force: true skips the look');
  assert.equal(h.chats.message(forced.data.sent![0]!.messageId)!.body, 'The release looks fine.');

  // What my running turn has seen counts first (agents/turn.ts notes it): a line it saw holds nothing.
  const thanks = h.chats.send({ conversationId: group.id, authorId: HUMAN_ID, authorKind: 'human', body: 'Thanks both.', deliver: false });
  const release = noteSeen('run_ava', (chatId) => (chatId === group.id ? thanks.seq : undefined));
  try {
    assert.equal((await h.send({ to: group.id, text: 'Welcome.' })).data.ok, true, 'my turn saw it');
  } finally {
    release();
  }
  assert.equal(seenOf('run_ava'), undefined, 'released at the turn\'s end');
});

test('chat.send: agent-only rooms and task threads post without the look', async () => {
  const h = setup();
  const room = h.chats.create({ agentIds: ['ag_ava', 'ag_ben'], humans: false, createdBy: 'ag_ava' });
  h.chats.send({ conversationId: room.id, authorId: 'ag_ben', authorKind: 'agent', body: 'Build 41 is signed.', deliver: false });
  assert.equal((await h.send({ to: room.id, text: 'Then I upload it.' })).data.ok, true, 'no person in the room');

  const job = h.tasks.create({ title: 'Upload build 41', assigneeKind: 'agent', assigneeId: 'ag_ava', createdBy: HUMAN_ID });
  const first = await h.send({ to: job.id, text: 'Starting.' });
  h.chats.send({ conversationId: first.data.sent![0]!.chatId, authorId: HUMAN_ID, authorKind: 'human', body: 'Go ahead.', deliver: false });
  assert.equal((await h.send({ to: job.id, text: 'Uploaded.' })).data.ok, true, 'a task thread');
});

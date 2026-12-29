// chat.send (tools/builtin/chat-send.ts, 06.12.2026): a line posted by a tool call whose result confirms it – each message's
// chat, number and id –, the same rooms and levels as a <chat> block (agents/chat-line.ts): a member chat, a task's id as
// its room (quiet by default, a part's line names the part), push = important, quiet = silent; the turn's chat by default;
// a chat the agent is no member of is refused by name and gets nothing, the others still do; posted with the run's id so
// the closing-text safety net counts the chat as answered (agents/net-repeat.ts answeredAlready). The pre-send look: in a chat
// with a person, lines others wrote since I last saw it hold the line (held: true, nothing posted) unless force: true;
// agent-only rooms and task threads post without it.
// Owns: these assertions only. Never: real engines, timers or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { answeredAlready } from '../../../src/runtime/agents/net-repeat.ts';
import { noteSeen, seenOf } from '../../../src/runtime/agents/pre-send.ts';
import { chatTools } from '../../../src/runtime/tools/builtin/chat.ts';
import { messageAt } from '../../../src/runtime/context/message-ref.ts';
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
    return { failed: out.isError === true, text, data: (out.structured ?? {}) as { ok?: boolean; sent?: Array<{ chatId: string; seq: number; task?: string }>; failed?: Array<{ to: string; why: string }> } };
  };
  /** A sent line, found as the agent names it: by its chat and number. */
  const at = (sent: { chatId: string; seq: number }) => messageAt(h.chats, sent.chatId, sent.seq);
  return { ...h, send, at };
}

test('25.12.2026: a finished mark reaches no chat where a to-do of mine still waits on the person, the other chats get it', async () => {
  const h = setup();
  const [asked, later, free] = ['Offer', 'Reminder', 'Site'].map((title) => h.chats.create({ agentIds: ['ag_ava'], createdBy: HUMAN_ID, title }));
  const ask = async (chatId: string, question: string) => {
    const out = await h.send({ to: chatId, text: `The offer is written, 4 pages. With a yes it goes out today.\n\n\`\`\`ui\n{"type":"choice","id":"go","question":"${question}","options":["Yes","No"],"todo":true}\n\`\`\`` });
    assert.equal(out.failed, false, out.text);
    return h.tasks.list({}).find((task) => task.messageId === h.at(out.data.sent![0]!)!.id)!;
  };
  const now = await ask(asked!.id, 'Shall I send the offer to the bank today?');
  const then = await ask(later!.id, 'Shall I send the offer to the insurer too?');
  h.tasks.update(then.id, { at: h.clock.now() + 86_400_000 }, 'ag_ava');
  const out = await h.send({ to: [asked!.id, later!.id, free!.id], text: ':finished: The site is online.' });
  assert.deepEqual(out.data.sent?.map((one) => one.chatId), [later!.id, free!.id], 'one that is due tomorrow asks nothing now');
  assert.deepEqual(out.data.failed?.map((one) => one.to), [asked!.id]);
  assert.ok(out.data.failed![0]!.why.includes(now.id), out.data.failed![0]!.why);
  assert.equal(h.at(out.data.sent![1]!)!.meta.finished, true);
  h.tasks.finish(now.id, { status: 'done', summary: 'Yes' }, HUMAN_ID);
  const again = await h.send({ to: asked!.id, text: ':finished: The offer is sent.' });
  assert.equal(h.at(again.data.sent![0]!)!.meta.finished, true, 'answered: nothing is left');
});

test('chat.send posts into a member chat and answers with its chat and number, never the store id; push is important, quiet is silent', async () => {
  const h = setup();
  const chat = h.chats.create({ agentIds: ['ag_ava'], createdBy: HUMAN_ID });
  const out = await h.send({ to: chat.id, text: ' Draft is ready. ' });
  assert.equal(out.failed, false, out.text);
  assert.equal(out.data.ok, true);
  const [sent] = out.data.sent!;
  const message = h.at(sent!)!;
  assert.deepEqual([sent!.chatId, sent!.seq], [chat.id, message.seq]);
  assert.doesNotMatch(`${out.text}${JSON.stringify(out.data)}`, /msg_/, 'the agent reads its line by chat and number only');
  assert.deepEqual([message.body, message.authorId, message.authorKind, message.priority, message.silent], ['Draft is ready.', 'ag_ava', 'agent', 'normal', false]);
  assert.equal(answeredAlready(h.services as RuntimeServices, { runId: 'run_ava', agentId: 'ag_ava', chatId: chat.id }), true, 'the run\'s id: the safety net sees the chat answered');

  const push = await h.send({ to: chat.id, text: 'Build is broken', push: true });
  assert.equal(h.at(push.data.sent![0]!)!.priority, 'important');
  const quiet = await h.send({ to: chat.id, text: 'Step 2 of 5', quiet: true });
  assert.equal(h.at(quiet.data.sent![0]!)!.silent, true);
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
  const line = h.at(sent)!;
  assert.deepEqual([line.taskId, line.silent], [part.id, true], 'progress in a task\'s room is quiet');
  const loud = await h.send({ to: part.id, text: 'Certificate expired', push: true });
  assert.equal(h.at(loud.data.sent![0]!)!.priority, 'important');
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
  assert.equal(h.at(forced.data.sent![0]!)!.body, 'The release looks fine.');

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

test('chat.send: a leading "ch_" on a real chat id still finds the chat (the tool texts say "ch_…"; a model wrote it for "1.1.2")', async () => {
  const h = setup();
  const logged: unknown[] = [];
  h.services.log = { ...h.services.log, info: (msg: string, data?: unknown) => { if (msg.includes('ch_')) logged.push(data); } } as never;
  const chat = h.chats.create({ agentIds: ['ag_ava'], createdBy: HUMAN_ID });
  const out = await h.send({ to: `ch_${chat.id}`, text: 'Hello' });
  assert.equal(out.failed, false, out.text);
  assert.equal(out.data.sent![0]!.chatId, chat.id);
  const none = await h.send({ to: 'ch_nonexistent', text: 'Hello' });
  assert.equal(none.failed, true, 'a prefix on an unknown chat is still refused, by the name given');
  const job = h.tasks.create({ title: 'Upload build 42', assigneeKind: 'agent', assigneeId: 'ag_ava', createdBy: HUMAN_ID });
  assert.equal((await h.send({ to: `ch_${job.id}`, text: 'Uploaded.' })).data.ok, true, 'a task id with the prefix reaches its thread');
  assert.equal(logged.length, 1, `logged once per agent, not per line: ${JSON.stringify(logged)}`);
});

test('29.12.2026: a question that went out silently in a task\'s room is named to the agent; progress, a link, an @mention and an ask are not', async () => {
  const h = setup();
  const job = h.tasks.create({ title: 'Pick the glasses', assigneeKind: 'agent', assigneeId: 'ag_ava', createdBy: HUMAN_ID });
  const unheard = async (text: string, more: Record<string, unknown> = {}) => {
    const out = await h.send({ to: job.id, text, ...more });
    assert.equal(out.failed, false, out.text);
    return out.text.includes('tasks.save with ask');
  };
  assert.equal(await unheard('I would take the lighter pair. Shall I order it?'), true);
  assert.equal(await unheard('Shall I order it?', { quiet: true }), true);
  assert.equal(await unheard('Three pairs compared.'), false, 'progress');
  assert.equal(await unheard('Source: https://example.com/glasses?size=m and `a ? b : c`'), false, 'a link and code ask nothing');
  assert.equal(await unheard('@Ben, which one is lighter?'), false, 'it names whom it asks');
  assert.equal(await unheard('Shall I order it?', { push: true }), false, 'the person hears it');
  assert.equal(await unheard('Compared.\n\n```ui\n{"type":"choice","id":"go","question":"Shall I order it?","options":["Yes","No"],"todo":true}\n```'), false, 'it is in their list');
});
// Lost <chat> blocks, feedback CC08DBC5, FA7ECE24, AC412A89 (30.11.2026): ways a block can fail to arrive without
// the agent learning it, or without a second writing getting another chance – and the Claude stream hypothesis
// (a full assistant text without deltas after a streamed one) checked against the parser and the outbox.
// Owns: these assertions only. Never: real engines.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ChatOutbox } from '../../../src/runtime/agents/chat-out.ts';
import { ClaudeStreamParser } from '../../../src/runtime/engines/claude/stream.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { agent, harness } from '../chat/harness.ts';

function room() {
  const h = harness();
  h.org.add(agent('ag_lena', 'Lena'));
  h.org.add(agent('ag_noah', 'Noah'));
  const mineChat = h.chats.create({ title: 'Konrad', agentIds: ['ag_lena'], createdBy: HUMAN_ID });
  const other = h.chats.create({ title: 'Noah', agentIds: ['ag_lena'], createdBy: HUMAN_ID });
  const foreign = h.chats.create({ title: 'Other', agentIds: ['ag_noah'], createdBy: HUMAN_ID });
  h.services.runs = { item: () => undefined } as never;
  const mine = (id: string) => h.chats.messages(id, { limit: 50 }).filter((m) => m.authorId === 'ag_lena').map((m) => m.body);
  const told: string[] = [];
  const out = new ChatOutbox(h.services, { agentId: 'ag_lena', runId: 'run_lost' });
  out.attach((line) => { told.push(line); });
  return { h, mineChat, other, foreign, mine, told, out };
}

/** The next send into `chatId` fails once (a busy database, a passing error). */
function failOnce(h: ReturnType<typeof harness>, chatId: string) {
  const send = h.chats.send.bind(h.chats);
  let failed = false;
  h.services.chats.send = ((input: Parameters<typeof send>[0]) => {
    if (!failed && input.conversationId === chatId) { failed = true; throw new Error('database is locked'); }
    return send(input);
  }) as typeof send;
}

test('a block whose to= names no readable chat (no quotes, typographic quotes) is told, not dropped in silence', async () => {
  const { mineChat, mine, told, out } = room();
  out.segment(`<chat to=${mineChat.id}>Ohne Anführungszeichen.</chat>\n<chat to=„${mineChat.id}“>Typografisch.</chat>`);
  await out.done();
  assert.deepEqual(mine(mineChat.id), []);
  assert.equal(told.length, 2);
  assert.match(told[0], /was not posted/);
  assert.equal(out.notes.length, 2);
});

test('a block that failed to post goes out when it is written again – once, and the stream\'s own repeat adds nothing', async () => {
  const { h, mineChat, mine, told, out } = room();
  failOnce(h, mineChat.id);
  const text = `<chat to="${mineChat.id}">Freigabe bis 07:00?</chat>`;
  out.text(text);
  await new Promise((resolve) => setImmediate(resolve)); // the post fails before the whole text arrives
  out.segment(text); // the same text again, as a whole: no second try, no second note
  await out.done();
  assert.deepEqual(mine(mineChat.id), []);
  assert.equal(told.length, 1);
  out.segment(text); // the agent writes it again
  await out.done();
  assert.deepEqual(mine(mineChat.id), ['Freigabe bis 07:00?']);
  out.segment(text, true);
  await out.done();
  assert.deepEqual(mine(mineChat.id), ['Freigabe bis 07:00?'], 'once delivered, a repeat never doubles');
});

test('one of two chats fails: the other gets it, the note names only the failed one, a rewrite reaches only that one', async () => {
  const { h, mineChat, other, mine, told, out } = room();
  failOnce(h, mineChat.id);
  const text = `<chat to="${mineChat.id} ${other.id}">Stand.</chat>`;
  out.segment(text);
  await out.done();
  assert.deepEqual(mine(other.id), ['Stand.']);
  assert.equal(told.length, 1);
  assert.ok(told[0].includes(mineChat.id) && !told[0].includes(other.id), told[0]);
  out.segment(text);
  await out.done();
  assert.deepEqual(mine(mineChat.id), ['Stand.']);
  assert.deepEqual(mine(other.id), ['Stand.']);
});

test('Claude stream: a full assistant text without deltas after a streamed message still posts its block', async () => {
  const { mineChat, mine, out } = room();
  let streamed = '';
  const parser = new ClaudeStreamParser((event) => {
    if (event.type === 'text') { streamed += event.delta; out.text(event.delta); }
    if (event.type === 'commentary') { streamed = ''; out.segment(event.text); }
  }, () => 0);
  parser.push({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Ich schaue nach.' } } });
  parser.push({ type: 'assistant', message: { id: 'm1', content: [{ type: 'text', text: 'Ich schaue nach.' }] } });
  parser.push({ type: 'assistant', message: { id: 'm1', content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: {} }] } });
  parser.push({ type: 'assistant', message: { id: 'm2', content: [{ type: 'text', text: `<chat to="${mineChat.id}">Zwischen den Schritten.</chat>` }] } });
  parser.push({ type: 'assistant', message: { id: 'm2', content: [{ type: 'tool_use', id: 't2', name: 'Bash', input: {} }] } });
  parser.push({ type: 'assistant', message: { id: 'm3', content: [{ type: 'text', text: `<chat to="${mineChat.id}">Zum Schluss.</chat>` }] } });
  parser.push({ type: 'result', subtype: 'success', result: '' });
  out.segment(parser.answer() || streamed, true);
  await out.done();
  assert.deepEqual(mine(mineChat.id), ['Zwischen den Schritten.', 'Zum Schluss.']);
});

test('a to-do step that throws after the send does not call the block lost, and a repeat adds nothing', async () => {
  const { h, mineChat, mine, told, out } = room();
  const send = h.chats.send.bind(h.chats);
  h.services.chats.send = ((input: Parameters<typeof send>[0]) => {
    const sent = send(input);
    return { ...sent, get body(): string { throw new Error('to-do step broke'); } };
  }) as typeof send;
  const text = `<chat to="${mineChat.id}">Ist angekommen.</chat>`;
  out.segment(text);
  await out.done();
  out.segment(text);
  await out.done();
  assert.deepEqual(mine(mineChat.id), ['Ist angekommen.']);
  assert.deepEqual(told, []);
  assert.deepEqual(out.notes, []);
});

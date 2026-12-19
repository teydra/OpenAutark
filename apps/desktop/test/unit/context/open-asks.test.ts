// 16.12.2026 (research round 14 finding 2; context/delta.ts): a plain typed line – not a reply to the ask –
// reaches the asking agent with its open question in this chat named, so the agent can close it; the code itself
// answers nothing. Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './fixture.ts';
import { uiBlocksOf } from '../../../src/shared/blocks/parse.ts';

function setup() {
  const f = fixture();
  const chat = f.chats.create({ title: 'Logo', agentIds: [f.vid.id], createdBy: 'human' });
  const body = `Which one?\n\`\`\`ui\n${JSON.stringify({ type: 'choice', important: true, id: 'logo', question: 'Which logo do we use?', options: ['The blue one', 'The red one'], why: 'I order the print with it.' })}\n\`\`\``;
  const message = f.chats.send({ conversationId: chat.id, body, authorId: f.vid.id, authorKind: 'agent' });
  const blocks = uiBlocksOf(body);
  const [todo] = f.tasks.ingestBlocks(message, blocks.map((item) => item.block), blocks.map((item) => item.index));
  return { ...f, chat, message, todo };
}

test('a plain line (no reply) under an open ask: the delta names my open question and how to close it; the code leaves it open', () => {
  const f = setup();
  const line = f.chats.send({ conversationId: f.chat.id, body: 'the second one', authorId: 'human' });
  const delta = f.context.delta({ agent: f.vid, conversationId: f.chat.id, sinceSeq: f.message.seq });
  assert.match(delta.text, /the second one/);
  assert.match(delta.text, new RegExp(`An open question of mine in this chat: "Which logo do we use\\?" \\(${f.todo.id}\\) – if the line above answers it, I close it with tasks\\.update`));
  assert.equal(f.tasks.get(f.todo.id)?.status, 'open', 'no text matching in code: the agent decides');
  assert.ok(line.seq > f.message.seq);
});

test('the note takes no line\'s place when space is short: a colleague\'s newest line still comes', () => {
  const f = setup();
  f.chats.setMembers(f.chat.id, { add: [f.manager.id] }, 'human');
  f.chats.send({ conversationId: f.chat.id, body: `the second one ${'x'.repeat(47_800)}`, authorId: 'human' });
  f.chats.send({ conversationId: f.chat.id, body: `The printer needs it today ${'y'.repeat(500)}`, authorId: f.manager.id });
  const delta = f.context.delta({ agent: f.vid, conversationId: f.chat.id, sinceSeq: f.message.seq });
  assert.match(delta.text, /the second one x/);
  assert.match(delta.text, /The printer needs it today/);
  assert.match(delta.text, /\n\(An open question of mine in this chat: [^\n]+$/, 'the note stands last');
});

test('no note once the ask is answered, nor for a line that is not the person\'s, nor for another agent\'s ask', () => {
  const f = setup();
  const own = f.chats.send({ conversationId: f.chat.id, body: 'Still waiting', authorId: f.vid.id, authorKind: 'agent' });
  assert.doesNotMatch(f.context.delta({ agent: f.vid, conversationId: f.chat.id, sinceSeq: f.message.seq }).text, /open question/, 'only a person\'s line brings it');
  f.chats.send({ conversationId: f.chat.id, body: 'hm', authorId: 'human' });
  assert.doesNotMatch(f.context.delta({ agent: f.manager, conversationId: f.chat.id, sinceSeq: own.seq }).text, /open question/, 'Vic\'s ask is not Mia\'s');
  f.tasks.finish(f.todo.id, { status: 'done', summary: 'The red one', answer: { text: 'The red one' } }, 'human');
  assert.doesNotMatch(f.context.delta({ agent: f.vid, conversationId: f.chat.id, sinceSeq: own.seq }).text, /open question/);
});

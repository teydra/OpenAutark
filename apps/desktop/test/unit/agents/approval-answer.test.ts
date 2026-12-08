// 08.12.2026 (task 3.4.25, Stanislaus in Secure mode): the agent asked for a step, the person tapped "Allow once", the
// agent ran it – and its answer stayed in the run log, the chat ended with "I'll…". The wake after an approval (Security.wake,
// reason 'answer') carries no new person line, so the safety net (agents/turn-finish.ts personChat) found none to answer.
// A person's answer to the agent's own request awaits its reply like a typed line: the closing words go to the wake's chat.
// Owns: these assertions only. Never: real engines, accounts, timers or sleeps.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { finishTurn } from '../../../src/runtime/agents/turn-finish.ts';
import { planTurn } from '../../../src/runtime/agents/turn-prepare.ts';
import { ChatOutbox } from '../../../src/runtime/agents/chat-out.ts';
import type { TurnRequest } from '../../../src/runtime/agents/turn-types.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { setup } from './fixture.ts';

const ALLOWED = { text: 'Stanislaus answered my request "Run: install Chrome": Allow once. The same step goes through now – once.', at: 1, reason: 'answer' as const };

/** Tom asked for a step in his 1:1 earlier; that line is seen, nothing new stands there when the answer wakes him. */
function rig() {
  const h = setup();
  const asked = h.chats.send({ conversationId: h.chat.id, authorId: HUMAN_ID, body: 'Install Chrome please' });
  h.chats.postAgentMessage(h.chat.id, h.tom.id, 'run_0', { body: 'I asked for your OK; I go on once you answer.' });
  h.chats.markRead(h.chat.id, h.tom.id, h.chats.messages(h.chat.id, { limit: 50 }).at(-1)!.seq);
  const finish = async (text: string, patch: Partial<TurnRequest> = {}, out?: ChatOutbox) => {
    const request = h.request({ reason: 'answer', notes: [ALLOWED], ...patch });
    const plan = (await planTurn(h.services, request))!;
    return finishTurn(h.services, plan, { ...h.routed(), lastSeq: 0 }, request, h.attempt({ text, stop: 'done' }), out);
  };
  const tomLines = (chatId: string) => h.chats.messages(chatId, { afterSeq: asked.seq, limit: 50 }).filter((message) => message.authorId === h.tom.id && message.kind === 'text').map((message) => message.body);
  return { ...h, finish, tomLines };
}

test('3.4.25: the turn an approval woke posts its closing words in the chat it asked from', async () => {
  const h = rig();
  await h.finish('Chrome is installed.');
  assert.deepEqual(h.tomLines(h.chat.id), ['I asked for your OK; I go on once you answer.', 'Chrome is installed.']);
});

test('3.4.25: a declined request is answered too – the agent says what it does instead', async () => {
  const h = rig();
  await h.finish('Understood, I leave Chrome out.', { notes: [{ ...ALLOWED, text: 'Stanislaus declined my request "Run: install Chrome".' }] });
  assert.equal(h.tomLines(h.chat.id).at(-1), 'Understood, I leave Chrome out.');
});

test('3.4.25: an approval asked in a task goes back to the task\'s room', async () => {
  const h = rig();
  const task = h.tasks.create({ title: 'Set up the browser', notes: '', assigneeKind: 'agent', assigneeId: h.tom.id, createdBy: HUMAN_ID });
  await h.finish('Chrome is installed, the browser is set up.', { conversationId: undefined, taskId: task.id });
  const room = h.chats.messages(task.id, { limit: 50 }).filter((message) => message.authorId === h.tom.id && message.kind === 'text').map((message) => message.body);
  assert.deepEqual(room, ['Chrome is installed, the browser is set up.']);
  assert.deepEqual(h.tomLines(h.chat.id), ['I asked for your OK; I go on once you answer.'], 'not the 1:1');
});

test('3.4.25: a wake without the person\'s answer and without a new line still posts nothing', async () => {
  const h = rig();
  await h.finish('Checked the queue, nothing due.', { reason: 'schedule', notes: [{ text: 'Check the queue', at: 1, reason: 'schedule' }] });
  assert.deepEqual(h.tomLines(h.chat.id), ['I asked for your OK; I go on once you answer.']);
});

test('3.4.25: a block to that chat already answered it – no second line', async () => {
  const h = rig();
  const out = new ChatOutbox(h.services, { agentId: h.tom.id, runId: 'run_1' });
  const text = `<chat to="${h.chat.id}">Chrome is installed.</chat>\n\nInstalled via winget.`;
  out.segment(text, true);
  await out.done();
  await h.finish(text, {}, out);
  assert.deepEqual(h.tomLines(h.chat.id), ['I asked for your OK; I go on once you answer.', 'Chrome is installed.']);
});

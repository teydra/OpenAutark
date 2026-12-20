// 08.12.2026 (task 3.4.25, Stanislaus in Secure mode): the agent asked for a step, the person tapped "Allow once", the
// agent ran it – and its answer stayed in the run log, the chat ended with "I'll…". The wake after an approval (Security.wake,
// reason 'answer') carries no new person line, so agents/turn-finish.ts personChat found nobody who waits.
// A person's answer to the agent's own request awaits its reply like a typed line: the wake's chat is where they wait.
// CEO 19.12.2026: a final text outside blocks is never posted; the one line the app still posts for the person who waits is
// a written call's failed line (WRITTEN_CALL_LINE), so that is what shows where they wait.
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
const ASKED = 'I asked for your OK; I go on once you answer.';
const CALL = '[ran Bash: {"command":"winget install Google.Chrome"}]';

/** Tom asked for a step in his 1:1 earlier; that line is seen, nothing new stands there when the answer wakes him. */
function rig() {
  const h = setup();
  const asked = h.chats.send({ conversationId: h.chat.id, authorId: HUMAN_ID, body: 'Install Chrome please' });
  h.chats.postAgentMessage(h.chat.id, h.tom.id, 'run_0', { body: ASKED });
  h.chats.markRead(h.chat.id, h.tom.id, h.chats.messages(h.chat.id, { limit: 50 }).at(-1)!.seq);
  const finish = async (text: string, patch: Partial<TurnRequest> = {}, out?: ChatOutbox) => {
    const request = h.request({ reason: 'answer', notes: [ALLOWED], ...patch });
    const plan = (await planTurn(h.services, request))!;
    return finishTurn(h.services, plan, { ...h.routed(), lastSeq: 0 }, request, h.attempt({ text, stop: 'done' }), out);
  };
  /** Tom's lines after the person's request: a failed one shows as "(failed)". */
  const linesOf = (chatId: string, afterSeq = asked.seq) => h.chats.messages(chatId, { afterSeq, limit: 50 })
    .filter((message) => message.authorId === h.tom.id && message.kind === 'text')
    .map((message) => (message.state === 'failed' ? '(failed)' : message.body));
  return { ...h, finish, tomLines: (chatId: string) => linesOf(chatId), roomLines: (chatId: string) => linesOf(chatId, 0) };
}

test('3.4.25: after an approval the person waits in the chat it asked from – a written call leaves its failed line there', async () => {
  const h = rig();
  await h.finish(CALL);
  assert.deepEqual(h.tomLines(h.chat.id), [ASKED, '(failed)']);
  const plain = rig();
  await plain.finish('Chrome is installed.');
  assert.deepEqual(plain.tomLines(plain.chat.id), [ASKED], 'a final text stays in the run log');
});

test('3.4.25: after a declined request the person waits too', async () => {
  const h = rig();
  await h.finish(CALL, { notes: [{ ...ALLOWED, text: 'Stanislaus declined my request "Run: install Chrome".' }] });
  assert.deepEqual(h.tomLines(h.chat.id), [ASKED, '(failed)']);
});

test('3.4.25: an approval asked in a task – the person waits in the task\'s room', async () => {
  const h = rig();
  const task = h.tasks.create({ title: 'Set up the browser', notes: '', assigneeKind: 'agent', assigneeId: h.tom.id, createdBy: HUMAN_ID });
  await h.finish(CALL, { conversationId: undefined, taskId: task.id });
  assert.deepEqual(h.roomLines(task.id), ['(failed)']);
  assert.deepEqual(h.tomLines(h.chat.id), [ASKED], 'not the 1:1');
});

test('3.4.25: a wake without the person\'s answer and without a new line: nobody waits, nothing posts', async () => {
  const h = rig();
  await h.finish(CALL, { reason: 'schedule', notes: [{ text: 'Check the queue', at: 1, reason: 'schedule' }] });
  assert.deepEqual(h.tomLines(h.chat.id), [ASKED]);
});

test('3.4.25: a block to that chat answers it – the text after it stays in the run log', async () => {
  const h = rig();
  const out = new ChatOutbox(h.services, { agentId: h.tom.id, runId: 'run_1' });
  const text = `<chat to="${h.chat.id}">Chrome is installed.</chat>\n\nInstalled via winget.`;
  out.segment(text, true);
  await out.done();
  await h.finish(text, {}, out);
  assert.deepEqual(h.tomLines(h.chat.id), [ASKED, 'Chrome is installed.']);
});

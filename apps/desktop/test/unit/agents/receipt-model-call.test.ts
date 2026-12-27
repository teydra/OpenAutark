// Owner 24.11.2026 (task_3x012n3a): the third tick – two bold ticks once the agent had the line in a model call. 0.3.22 never
// showed it: receipts.ts knew only 'sent' and 'delivered', and the agent's cursor (the lines delivered into its context,
// moved by finishTurn when a turn ends done) was never read by the UI nor announced when it moved.
// 19.12.2026 (2.1.34, check 3): "read" is set by the model call that contained the line – never by the line merely standing in
// the chat's context: a line written after the call's input, a line only offered to a running turn (steered, not yet
// confirmed by a model request), a turn that failed or was interrupted, and the agent's own post all leave it at two thin
// ticks. The agent's cursor that moves also announces 'sync.seen' (the ticks of a phone read again).
// 25.12.2026 (26.1.15): that is the cursor, moved as the turn finishes. The mark a call sets while the turn runs, which holds also
// when that turn fails or is stopped later, is tested in had-line.test.ts.
// Real chats, real planTurn/finishTurn, a fake engine result; the UI's rule (receiptFor) reads the member list as the
// window gets it – from the `conversation.upserted` events the chat service emits.
// Owns: these assertions only. Never: real engines, timers or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Member, Message } from '../../../src/shared/model/chat.ts';
import { planTurn } from '../../../src/runtime/agents/turn-prepare.ts';
import { finishTurn } from '../../../src/runtime/agents/turn-finish.ts';
import { receiptFor } from '../../../src/ui/chat/receipts.ts';
import { setup } from './fixture.ts';

/** The members of a chat as the open window holds them: the newest `conversation.upserted` summary of it. */
function windowMembers(h: ReturnType<typeof setup>, chatId: string): Member[] {
  const summaries = h.events.filter((entry) => entry.event === 'conversation.upserted' && (entry.data as { id: string }).id === chatId);
  assert.ok(summaries.length, 'the window was told about the chat');
  return (summaries[summaries.length - 1].data as { members: Member[] }).members;
}

const person = (h: ReturnType<typeof setup>, body: string): Message => h.chats.send({ conversationId: h.chat.id, authorId: 'human', authorKind: 'human', body });
const cursorOf = (h: ReturnType<typeof setup>) => h.chats.members(h.chat.id).find((member) => member.memberId === h.tom.id)!.readSeq;
const tickOf = (h: ReturnType<typeof setup>, line: Message) => {
  const here = (agentId: string) => agentId === h.tom.id;
  return receiptFor(line, windowMembers(h, h.chat.id), here, here);
};
const syncSeen = (h: ReturnType<typeof setup>) => h.events.filter((entry) => entry.event === 'sync.seen').length;

test('the person\'s line shows two bold ticks once the agent answered it – through the event the window gets', async () => {
  const h = setup();
  const line: Message = h.chats.send({ conversationId: h.chat.id, authorId: 'human', authorKind: 'human', body: 'Please confirm with OK' });
  const here = (agentId: string) => agentId === h.tom.id;
  assert.equal(receiptFor(line, windowMembers(h, h.chat.id), here, here), 'delivered', 'stored on the agent\'s PC, not yet in a call: two thin ticks');

  const request = h.request({ runId: 'run_ok' });
  const plan = (await planTurn(h.services, request))!;
  finishTurn(h.services, plan, { ...h.routed(), lastSeq: line.seq }, request, h.attempt({ text: 'OK', stop: 'done' }), undefined);

  assert.equal(receiptFor(line, windowMembers(h, h.chat.id), here, here), 'seen', 'the line was in the call: two bold ticks');
  const later = h.chats.send({ conversationId: h.chat.id, authorId: 'human', authorKind: 'human', body: 'And one more thing' });
  assert.equal(receiptFor(later, windowMembers(h, h.chat.id), here, here), 'delivered', 'a line written after the call has not been in one');
});

test('a turn that failed leaves the line at two thin ticks – it comes again, nothing proves it was in a call', async () => {
  const h = setup();
  const line = h.chats.send({ conversationId: h.chat.id, authorId: 'human', authorKind: 'human', body: 'Please confirm with OK' });
  const request = h.request({ runId: 'run_failed' });
  const plan = (await planTurn(h.services, request))!;
  const error = { code: 'internal' as const, message: 'The model could not complete this turn.' };
  finishTurn(h.services, plan, { ...h.routed(), lastSeq: line.seq }, request, h.attempt({ text: '', stop: 'error', error }), undefined);
  assert.equal(receiptFor(line, windowMembers(h, h.chat.id), (agentId) => agentId === h.tom.id, (agentId) => agentId === h.tom.id), 'delivered');
});

test('finishing an interrupted turn moves no cursor: the line comes again and nothing is announced', async () => {
  const h = setup();
  const line = person(h, 'Please confirm with OK');
  const before = syncSeen(h);
  const request = h.request({ runId: 'run_interrupted' });
  const plan = (await planTurn(h.services, request))!;
  finishTurn(h.services, plan, { ...h.routed(), lastSeq: line.seq }, request, h.attempt({ text: 'Half of an ans', stop: 'interrupted' }), undefined);
  assert.equal(tickOf(h, line), 'delivered');
  assert.ok(cursorOf(h) < line.seq, 'the agent\'s cursor did not move');
  assert.equal(syncSeen(h), before, 'no cursor moved, so nothing to read again');
});

test('a line written after the turn\'s input is not "read" by that turn, even when the turn ends done', async () => {
  const h = setup();
  const first = person(h, 'Please confirm with OK');
  const request = h.request({ runId: 'run_input' });
  const plan = (await planTurn(h.services, request))!;
  const second = person(h, 'Written while the model was working'); // seq after the turn's input, not steered into it
  finishTurn(h.services, plan, { ...h.routed(), lastSeq: first.seq }, request, h.attempt({ text: 'OK', stop: 'done' }), undefined);
  assert.equal(tickOf(h, first), 'seen');
  assert.equal(tickOf(h, second), 'delivered', 'it stands in the chat that the turn answered in, but no model call had it');
  assert.ok(cursorOf(h) < second.seq);
});

test('a line only offered to a running turn is read once a model request has it – not while it is unconfirmed', async () => {
  const h = setup();
  const first = person(h, 'Please confirm with OK');
  const second = person(h, 'And while you are at it …');
  // The turn's input held `first`; `second` was steered in, an engine confirms later (control.unconfirmed, turn-types.ts hadTo).
  const offered = { conversationId: h.chat.id, after: first.seq, upTo: second.seq };
  const control = { lastSeq: first.seq, steeredSeq: second.seq, unconfirmed: new Set([offered]) };
  const request = h.request({ runId: 'run_steer', control });
  const plan = (await planTurn(h.services, request))!;
  finishTurn(h.services, plan, { ...h.routed(), lastSeq: first.seq }, request, h.attempt({ text: 'OK', stop: 'done' }), undefined);
  assert.equal(tickOf(h, first), 'seen');
  assert.equal(tickOf(h, second), 'delivered', 'offered, not yet in a request: still two thin ticks');

  // The same line, this time confirmed by a model request before the turn ended.
  const confirmed = h.request({ runId: 'run_steer_2', control: { lastSeq: first.seq, steeredSeq: second.seq } });
  const again = (await planTurn(h.services, confirmed))!;
  finishTurn(h.services, again, { ...h.routed(), lastSeq: first.seq }, confirmed, h.attempt({ text: 'And done', stop: 'done' }), undefined);
  assert.equal(tickOf(h, second), 'seen', 'a model request had it');
});

test('the agent\'s own post marks nothing when it was not caught up: the person\'s line stays at two thin ticks', () => {
  const h = setup();
  const line = person(h, 'Please confirm with OK');
  h.chats.send({ conversationId: h.chat.id, authorId: h.tom.id, authorKind: 'agent', body: 'A line of its own, written without a turn over the chat' });
  assert.ok(cursorOf(h) < line.seq, 'the cursor stays before the person\'s line');
  assert.equal(tickOf(h, line), 'delivered');
});

test('an agent\'s cursor that moves announces sync.seen once – the ticks of a phone read again', async () => {
  const h = setup();
  const line = person(h, 'Please confirm with OK');
  const before = syncSeen(h);
  const request = h.request({ runId: 'run_announce' });
  const plan = (await planTurn(h.services, request))!;
  finishTurn(h.services, plan, { ...h.routed(), lastSeq: line.seq }, request, h.attempt({ text: 'OK', stop: 'done' }), undefined);
  assert.ok(syncSeen(h) > before, 'the cursor moved: sync.seen');
  const after = syncSeen(h);
  h.chats.markRead(h.chat.id, 'human', line.seq); // a person reading is no news for the agents' ticks
  assert.equal(syncSeen(h), after);
});

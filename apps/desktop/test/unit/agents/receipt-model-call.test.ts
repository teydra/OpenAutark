// Owner 24.11.2026 (task_3x012n3a): the third tick – two bold ticks once the agent had the line in a model call. 0.3.22 never
// showed it: receipts.ts knew only 'sent' and 'delivered', and the agent's cursor (the lines delivered into its context,
// moved by finishTurn when a turn ends done) was never read by the UI nor announced when it moved.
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

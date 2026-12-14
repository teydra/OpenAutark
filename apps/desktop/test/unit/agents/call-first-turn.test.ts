// 11.12.2026 (task 3.4.69 b, Sara's repro: a call answered by Opus): a call usually starts in a warm chat, and off a boundary the
// turn stays on its session's model (routing/router.ts). So a call's FIRST agent turn is a boundary (agents/boundary.ts: the
// session's last turn is from before the call began) – one cache miss, then the turns after it stay on the model that turn chose.
// Owns: these assertions only. Never: real engines.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planTurn } from '../../../src/runtime/agents/turn-prepare.ts';
import { SessionStore } from '../../../src/runtime/agents/sessions.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { setup } from './fixture.ts';

test("a call's first agent turn is a boundary in a warm chat; the next call turns are not", async () => {
  const h = setup();
  const store = new SessionStore(h.db);
  const save = (updatedAt: number, ref: string) => store.save({ agentId: h.tom.id, conversationId: 'main', engine: 'claude', accountId: 'acc_claude', ref, generation: 1, cursorSeq: 0, contextTokens: 300_000, model: 'claude:claude-opus-5-5', updatedAt });
  const spoken = (body: string) => h.chats.send({ conversationId: h.chat.id, authorId: HUMAN_ID, body, meta: { call: { id: 'call_1', participant: 'device:pc', name: 'You' } } });
  h.clock.advance(120_000);
  save(h.clock.now() - 30_000, 's1'); // warm: a turn 30 s ago, on the big model
  assert.equal((await planTurn(h.services, h.request()))?.boundary, false, 'no call: a warm session is no boundary');

  h.clock.advance(10_000);
  h.chats.send({
    conversationId: h.chat.id, body: 'Call call_1', kind: 'status', silent: true, authorId: 'system', authorKind: 'system',
    meta: { status: { type: 'note', text: 'Call call_1' }, call: { id: 'call_1', participant: 'device:pc', name: 'PC', startedAt: h.clock.now(), lines: [] } },
  });
  h.clock.advance(5_000);
  spoken('Hallo?');
  const first = await planTurn(h.services, h.request());
  assert.equal(first?.callId, 'call_1');
  assert.equal(first?.boundary, true, 'the first call turn: the model may change');

  h.clock.advance(5_000);
  save(h.clock.now(), 's2'); // that turn ran (on the small model)
  spoken('Und noch eine Frage');
  const second = await planTurn(h.services, h.request());
  assert.equal(second?.callId, 'call_1');
  assert.equal(second?.boundary, false, 'the next call turns stay where the first one went');
});

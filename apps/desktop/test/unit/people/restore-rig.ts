// Owns: a synthetic authenticated call, a real #733 wake claim and an independent message capture.
// Never: fabricate a VerifiedCaller or use external services.
import assert from 'node:assert/strict';
import type { TestContext } from 'node:test';
import type { ConversationSummary, Message } from '../../../src/shared/model/chat.ts';
import { verifyWakeInitiator } from '../../../src/runtime/chat/delivery-initiator.ts';
import type { RestoreEntryRef } from '../../../src/runtime/people/restore-history.ts';
import { peopleRig } from './rig.ts';

export async function restoreRig(t: TestContext) {
  const r = peopleRig();
  t.after(() => { r.cleanup(); r.db.close(); });
  const { db, clock, services, wakes, dispatcher } = r;
  const person = await r.join('Fern');
  const scope = { ...person.scope, secure: true };
  const agent = r.org.require('ag_research');
  const direct = await person.client.call<ConversationSummary>('chats.direct', { memberId: agent.id });
  const conversationId = direct.id;
  const sent = await person.client.call<Message>('messages.send', { conversationId, body: 'Check the garden.' });
  const claims = wakes.claim(agent.id);
  const snapshot = wakes.takeRunInitiator(claims.map(wake => wake.id), source =>
    source.messageId === sent.id && verifyWakeInitiator(services, agent.id, conversationId, source));
  assert.ok(snapshot);
  assert.equal(snapshot.memberId, scope.personId);
  const runId = 'run_current';
  const initiator = { ...snapshot, runId, agentId: agent.id, conversationId };
  services.runs.start({ id: runId, agentId: agent.id, conversationId, trigger: 'message' }, initiator);
  dispatcher.active.push({ runId, agentId: agent.id, conversationId, note: '', startedAt: clock.now() });
  const controller = new AbortController();
  // Only this fixture supplies a current authenticated scope alongside the active tool invocation.
  const ctx = { services, agent, runId, conversationId, signal: controller.signal, initiator, restoreScope: scope, mode: agent.mode, status() {} };

  const at = clock.now() - 10;
  db.run("INSERT INTO conversations (id, title, created_by, created_at, updated_at) VALUES ('garden', 'Garden', 'human', ?, ?)", [at, at]);
  for (const [id, kind] of [[scope.personId, 'human'], [agent.id, 'agent']]) {
    db.run("INSERT INTO members (conversation_id, member_id, kind, joined_at) VALUES ('garden', ?, ?, ?)", [id, kind, at]);
  }
  db.run(`INSERT INTO runs (id, agent_id, conversation_id, trigger, status)
    VALUES ('capture', ?, 'garden', 'manual', 'done')`, [agent.id]);
  function line(n: number, body = 'Live garden line') {
    db.run(`INSERT INTO messages (id, conversation_id, seq, author_id, author_kind, body, created_at)
      VALUES (?, 'garden', ?, 'human', 'human', ?, ?)`, ['line' + n, n, body, at]);
    db.run(`INSERT INTO context_items (agent_id, conversation_id, item_id, kind, run_id, "order", created_at, ref, state, title, condensed)
      VALUES (?, 'main', ?, 'message', 'capture', ?, ?, ?, 'hidden', 'Old title', 'Old summary')`,
    [agent.id, 'm' + n, n, at, 'msg:line' + n]);
    return 'm' + n;
  }
  line(1);
  const entry = () => db.get<RestoreEntryRef>(`SELECT agent_id, conversation_id, item_id, run_id, ref, changed
    FROM context_items WHERE item_id = 'm1'`)!;
  return { ...r, agent, ctx, scope, controller, at, line, entry };
}

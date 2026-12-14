// Ordinary ledger rows and a tool invocation. No caller binding.
import type { TestContext } from 'node:test';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import { agent as fixtureAgent } from '../chat/harness.ts';
import { ledgerSetup } from './ledger-fixture.ts';

export function unbound(services: RuntimeServices, id: string, thread: string): ToolContext {
  // The lightweight ledger fixtures have no org.
  const agent = services.org?.get(id) ?? fixtureAgent(id, id);
  return { services, agent, runId: 'unbound', mode: 'general', status() {}, signal: new AbortController().signal,
    ...(thread.startsWith('split:') ? { split: { splitId: thread.slice(6) } as NonNullable<ToolContext['split']> } : {}) };
}

export function restoreRows(t: TestContext) {
  const h = ledgerSetup({ fixtureAgent: { id: 'ag_fixture_fern', name: 'Fern' } });
  t.after(() => { h.cleanup(); h.db.close(); });
  const { db, tom: agent, services, journal } = h;
  db.run("INSERT INTO conversations (id, title, created_by, created_at, updated_at) VALUES ('garden', 'Garden', 'human', 1, 1)");
  db.run("INSERT INTO members (conversation_id, member_id, kind, joined_at) VALUES ('garden', ?, 'agent', 1), ('garden', 'human', 'human', 1)", [agent.id]);
  journal.start({ id: 'capture', agentId: agent.id, conversationId: 'garden', trigger: 'message' });
  journal.start({ id: 'current', agentId: agent.id, conversationId: h.chat.id, trigger: 'message' });
  const ctx: ToolContext = { agent, services, runId: 'current', conversationId: h.chat.id,
    mode: 'general', signal: new AbortController().signal, status() {} };
  function line(n: number, body = 'Live garden line') {
    db.run(`INSERT INTO messages (id, conversation_id, seq, author_id, author_kind, body, created_at)
      VALUES (?, 'garden', ?, 'human', 'human', ?, 10)`, ['line' + n, n, body]);
    db.run(`INSERT INTO context_items (agent_id, conversation_id, item_id, kind, run_id, "order", created_at, ref, state, title, condensed)
      VALUES (?, 'main', ?, 'message', 'capture', ?, 10, ?, 'hidden', 'Old title', 'Old summary')`,
    [agent.id, 'm' + n, n, 'msg:line' + n]);
    return 'm' + n;
  }
  line(1);
  const pin = (id: string) => db.get<{ pinned_until: number | null }>('SELECT pinned_until FROM context_items WHERE item_id = ?', [id])!.pinned_until;
  return { ...h, agent, ctx, line, pin };
}

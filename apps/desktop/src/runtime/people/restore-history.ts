// Owns: current restore caller verification and the v1 live-message decision.
// Never: infer a person from a run, open historical payloads, or grant access from agent membership.

import type { ClientScope } from '../../shared/api/protocol.ts';
import type { ConversationSettings } from '../../shared/model/chat.ts';
import { KIND_PREFIX, normalizeItemId } from '../../shared/model/context-ledger.ts';
import { MAIN_THREAD } from '../../shared/model/origin.ts';
import { isPersonId } from '../../shared/model/people.ts';
import type { RunInitiatorCandidate } from '../contracts.ts';
import { matchesRunInitiator } from '../store/run-initiator.ts';
import type { ToolContext } from '../tools/types.ts';
import { mayReadMessage } from './access.ts';

/** Only the runtime can supply the authenticated scope of this invocation. The
 * agent lease and #733's initiator carry no such scope. Missing means deny. */
export type RestoreContext = Pick<ToolContext, 'services' | 'agent' | 'runId' | 'conversationId' | 'signal' | 'split' | 'fromPc'> & {
  readonly restoreScope?: ClientScope;
  /** The private candidate supplied to the journal for this invocation. */
  readonly initiator?: RunInitiatorCandidate;
};

type Binding = Readonly<{
  services: RestoreContext['services'];
  agentId: string;
  runId: string;
  conversationId: string;
  signal: AbortSignal;
  initiator: RunInitiatorCandidate;
  scope: Extract<ClientScope, { kind: 'person' }> & { tokenId: string };
}>;
const verified = Symbol('restore caller');
export type VerifiedCaller = Readonly<{ [verified]: Binding }>;

/** The scoped ledger key, capture and revision observed before opening any payload. */
export type RestoreEntryRef = Readonly<{
  agent_id: string;
  conversation_id: string;
  item_id: string;
  run_id: string | null;
  ref: string | null;
  changed: number;
}>;

// Join the payload transaction when present. Standalone checks still need one
// snapshot across the session, captured initiator, ledger and membership reads.
function inSnapshot(binding: Binding, check: () => boolean): boolean {
  const db = binding.services.db;
  return db.raw.isTransaction ? check() : db.tx(check);
}

function current({ services, agentId, runId, conversationId, signal, scope, initiator }: Binding): boolean {
  if (signal.aborted) return false;
  const active = services.dispatcher.activity().filter(run => run.runId === runId);
  if (active.length !== 1 || active[0].agentId !== agentId || active[0].conversationId !== conversationId || active[0].split) return false;
  const person = services.people?.caller(scope);
  if (!person || person.id !== scope.personId || person.status !== 'active' || person.owner) return false;
  if (initiator.memberId !== person.id || initiator.agentId !== agentId || initiator.conversationId !== conversationId) return false;

  // caller() checks token and person liveness independently. Check their exact
  // association too, including the browser row and duplicate JSON keys. Only
  // the *current* run corroborates this person, never the source capture run.
  return !!services.db.get(`SELECT 1 FROM runs r
    JOIN tokens t ON t.id = ? AND t.device_id = ?
    JOIN devices d ON d.id = t.device_id AND d.revoked_at IS NULL AND d.status <> 'revoked'
    WHERE r.id = ? AND r.agent_id = ? AND r.conversation_id = ?
      AND r.status = 'running' AND r.ended_at IS NULL AND r.split_id IS NULL
      AND r.trigger = 'message' AND r.initiator_person_id = ?
      AND (t.expires_at IS NULL OR t.expires_at > ?)
      AND (SELECT CASE WHEN count(*) = 1 THEN max(value) END FROM json_each(t.scope) WHERE key = 'personId') = r.initiator_person_id
      AND (SELECT CASE WHEN count(*) = 1 THEN max(value) END FROM json_each(d.allow) WHERE key = 'personId') = r.initiator_person_id`,
  [scope.tokenId, scope.deviceId, runId, agentId, conversationId, person.id, services.clock.now()])
    && matchesRunInitiator(services.db, runId, initiator, 'captured');
}

export function resolveVerifiedCaller(ctx: RestoreContext): VerifiedCaller | undefined {
  try {
    const { services, agent, runId, conversationId, signal, initiator, restoreScope: scope } = ctx;
    if (ctx.split || ctx.fromPc !== undefined || !runId || !agent.id || !conversationId || !initiator
      || scope?.kind !== 'person' || scope.secure !== true || !scope.tokenId || !scope.deviceId || !isPersonId(scope.personId)) return;
    const binding = Object.freeze({ services, agentId: agent.id, runId, conversationId, signal,
      initiator: Object.freeze({ ...initiator }),
      scope: Object.freeze({ ...scope, tokenId: scope.tokenId }) });
    if (inSnapshot(binding, () => current(binding))) return Object.freeze({ [verified]: binding });
  } catch { /* a missing service, revoked scope or unavailable evidence denies */ }
}

/** Call inside the same synchronous transaction as the payload read. A ledger
 * thread is not a chat. Capture records msg:<id> and the message's creation
 * time. Require corroboration by the capture run's actual agent and chat,
 * excluding ambiguous cross-chat steers. It need not have authored the line. */
export function mayRestoreHistory(caller: VerifiedCaller, entry: RestoreEntryRef): boolean {
  try {
    const binding = caller[verified];
    if (!binding || entry.agent_id !== binding.agentId || entry.conversation_id !== MAIN_THREAD
      || !entry.item_id.startsWith(KIND_PREFIX.message) || normalizeItemId(entry.item_id) !== entry.item_id
      || !entry.run_id || !entry.ref?.startsWith('msg:') || !entry.ref.slice(4).trim()
      || !Number.isSafeInteger(entry.changed)) return false;
    const messageId = entry.ref.slice(4);
    return inSnapshot(binding, () => current(binding) && readableCapture(binding, entry, messageId));
  } catch { return false; }
}

function readableCapture(binding: Binding, entry: RestoreEntryRef, messageId: string): boolean {
  const db = binding.services.db;
  const source = db.get<{ id: string; settings: string; createdAt: number }>(
    `SELECT c.id, c.settings, m.created_at AS createdAt
     FROM context_items i
     JOIN messages m ON m.id = ? AND m.created_at = i.created_at
     JOIN conversations c ON c.id = m.conversation_id
     JOIN runs capture ON capture.id = i.run_id AND capture.agent_id = i.agent_id AND capture.conversation_id = c.id
     WHERE i.agent_id = ? AND i.conversation_id = ? AND i.item_id = ?
       AND i.run_id = ? AND i.ref = ? AND i.changed = ?
       AND i.kind = 'message' AND i.pc IS NULL AND i.pruned_at IS NULL AND i.mark_reason IS NOT 'deleted by its author'
       AND m.state = 'final' AND m.kind = 'text'
       AND NOT EXISTS (SELECT 1 FROM json_each(c.settings) GROUP BY key HAVING count(*) > 1)
       AND NOT EXISTS (SELECT 1 FROM context_items other WHERE other.agent_id = i.agent_id
         AND other.conversation_id = i.conversation_id AND other.ref = i.ref AND other.item_id <> i.item_id)`,
    [messageId, entry.agent_id, entry.conversation_id, entry.item_id, entry.run_id, entry.ref, entry.changed]);
  if (!source?.id || !Number.isSafeInteger(source.createdAt)) return false;
  const settings = JSON.parse(source.settings) as ConversationSettings;
  return !!settings && typeof settings === 'object' && !Array.isArray(settings)
    && mayReadMessage(db, binding.scope.personId, { id: source.id, settings }, source);
}

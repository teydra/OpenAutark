// 24.12.2026 (6.1.24): an agent that is removed (archived – here, by an agent's agents.archive or on another linked PC) works no
// further. The dispatcher cuts its running turn (onAgentChanged), the split service its parts (splits/service.ts watch); this
// file ends what outlives a turn: its background and held commands, its cloud jobs and what Codex itself keeps running for its
// sessions. All hang on 'agent.upserted' with `archivedAt`, the one event a removal on another PC brings here too.
// Owns: that end, and the mark of a turn that removes its own agent. Never: archives an agent or cuts a turn.

import type { EngineId } from '../../shared/model/providers.ts';
import type { RuntimeServices } from '../contracts.ts';
import { stopBackgroundOfAgent } from '../tools/builtin/background.ts';

/** The run whose agents.archive call removes its own agent, while that call archives. */
let ownRun: string | undefined;

/** `archive` removes the agent whose run `runId` calls it: that turn ends right after the call, never inside it. The event comes within `archive`. */
export function removingMyself(runId: string, archive: () => void): void {
  ownRun = runId;
  try { archive(); } finally { ownRun = undefined; }
}

/** Whether run `runId` is removing its own agent right now. */
export const removesItself = (runId: string): boolean => ownRun === runId;

/** The commands and cloud jobs of a removed agent end, waking nobody. Safe to repeat. `ended`: when its running turn is over. */
export function endRemovedWork(s: RuntimeServices, agentId: string, ended: Promise<void> = Promise.resolve()): void {
  try { stopBackgroundOfAgent(s.db, agentId, 'its agent was removed'); } catch (error) { s.log.warn('commands of a removed agent not stopped', { agentId, error: String(error) }); }
  stopJobs(s, (id) => id === agentId);
  void ended.then(() => unloadSessions(s, agentId));
}

/** Its sessions leave their engine's process once no turn runs on them: a Codex app-server ends the commands such a session
 *  still runs (Engine.unload). The bindings stay, so a restored agent goes on in them. A part's session is splits/release.ts's. */
function unloadSessions(s: RuntimeServices, agentId: string): void {
  const lost = (error: unknown) => s.log.warn('session of a removed agent not unloaded', { agentId, error: String(error) });
  try {
    if (s.org.get(agentId)?.archivedAt === undefined) return; // restored meanwhile
    for (const row of s.db.all<{ engine: EngineId; account_id: string; session_ref: string }>(
      "SELECT engine, account_id, session_ref FROM engine_sessions WHERE agent_id = ? AND account_id IS NOT NULL AND substr(conversation_id, 1, 6) <> 'split:'", [agentId])) {
      const account = s.accounts.get(row.account_id);
      if (account) s.engines.get(row.engine).unload?.(account, row.session_ref).catch(lost);
    }
  } catch (error) { lost(error); }
}

/** At the start: cloud jobs that ran on for an agent removed while Autark was off here. Commands end with Autark itself. */
export function endRemovedJobs(s: RuntimeServices): void {
  stopJobs(s, (id) => s.org.get(id)?.archivedAt !== undefined);
}

function stopJobs(s: RuntimeServices, of: (agentId: string) => boolean): void {
  try {
    const jobs = s.cloud?.jobs;
    for (const job of jobs?.open() ?? []) if (of(job.agentId)) jobs!.stop(job.id);
  } catch (error) { s.log.warn('cloud jobs of a removed agent not stopped', { error: String(error) }); }
}
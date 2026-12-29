// 24.12.2026 (6.1.24): an agent that is removed (archived – here, by an agent's agents.archive or on another linked PC) works no
// further. The dispatcher cuts its running turn (onAgentChanged), the split service its parts (splits/service.ts watch); this
// file ends what outlives a turn: its background and held commands, its cloud jobs and what Codex itself keeps running for its
// sessions. All hang on 'agent.upserted' with `archivedAt`, the one event a removal on another PC brings here too.
// 29.12.2026: a stopped agent's work ends the same way (team-stop.ts).
// Owns: that end, and the mark of a turn that removes its own agent. Never: archives an agent or cuts a turn.

import type { EngineId } from '../../shared/model/providers.ts';
import type { RuntimeServices } from '../contracts.ts';
import { stopBackgroundOfAgent } from '../tools/builtin/background.ts';

/** The run whose agents.archive call removes its own agent, while that call archives. */
let ownRun: string | undefined;

/** `archive` removes the agent whose run `runId` calls it: that turn ends once no call of it runs any more, never inside this one. The event comes within `archive`. */
export function removingMyself(runId: string, archive: () => void): void {
  ownRun = runId;
  try { archive(); } finally { ownRun = undefined; }
}

/** Whether run `runId` is removing its own agent right now. */
export const removesItself = (runId: string): boolean => ownRun === runId;

/** The commands and cloud jobs of a removed agent end, waking nobody. Safe to repeat. `ended`: when its running turn is over. */
export function endRemovedWork(s: RuntimeServices, agentId: string, ended: Promise<void> = Promise.resolve()): void {
  endWorkOf(s, agentId, 'its agent was removed', () => s.org.get(agentId)?.archivedAt !== undefined, ended);
}

/** The same end for any reason `why`; `still`: whether the reason holds once the turn is over. */
export function endWorkOf(s: RuntimeServices, agentId: string, why: string, still: () => boolean, ended: Promise<void>): void {
  const stop = () => {
    each(s, agentId, 'commands', [agentId], (id) => { stopBackgroundOfAgent(s.db, id, why); });
    stopJobs(s, (id) => id === agentId);
  };
  stop();
  void ended.then(() => {
    if (!still()) return; // restored or asked again meanwhile: what it started since is wanted
    stop(); // what a call beside its own agents.archive, or a later step of the same script, still started
    unloadSessions(s, agentId);
  }).catch((error: unknown) => { s.log.warn('an agent\'s work not ended after its turn', { agentId, why, error: String(error) }); });
}

/** Its sessions leave their engine's process once no turn runs on them: a Codex app-server ends the commands such a session
 *  still runs (Engine.unload). The bindings stay, so a restored or stopped agent goes on in them. A part's session is splits/release.ts's. */
function unloadSessions(s: RuntimeServices, agentId: string): void {
  const rows = s.db.all<{ engine: EngineId; account_id: string; session_ref: string }>(
    "SELECT engine, account_id, session_ref FROM engine_sessions WHERE agent_id = ? AND account_id IS NOT NULL AND substr(conversation_id, 1, 6) <> 'split:'", [agentId]);
  each(s, agentId, 'session', rows, (row) => {
    const account = s.accounts.get(row.account_id);
    return account && s.engines.get(row.engine).unload?.(account, row.session_ref);
  });
}

/** At the start: cloud jobs that ran on for an agent removed while Autark was off here. Commands end with Autark itself. */
export function endRemovedJobs(s: RuntimeServices): void {
  stopJobs(s, (id) => s.org.get(id)?.archivedAt !== undefined);
}

function stopJobs(s: RuntimeServices, of: (agentId: string) => boolean): void {
  const jobs = s.cloud?.jobs;
  if (!jobs) return;
  try { each(s, undefined, 'cloud job', jobs.open().filter((job) => of(job.agentId)), (job) => { jobs.stop(job.id); }); }
  catch (error) { s.log.warn('cloud jobs of removed agents not read', { error: String(error) }); }
}

/** Ends every one of `items`; one that fails is logged and the others end all the same. */
function each<T>(s: RuntimeServices, agentId: string | undefined, what: string, items: readonly T[], end: (item: T) => unknown): void {
  const lost = (error: unknown) => s.log.warn(`${what} of an agent not ended`, { agentId, error: String(error) });
  for (const item of items) {
    try { Promise.resolve(end(item)).catch(lost); } catch (error) { lost(error); }
  }
}

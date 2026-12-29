// 29.12.2026 (3.1.65): how agents that the one Stop of a chat reached (team-stop.ts) go on
// again: the moment a person asks one of them for something (a line, an answer, a task, words in a call, "Try again"), that one and everyone under it. A line to
// someone lower down lets only that one and its own team go on; the manager above stays stopped.
// Owns: the end of a Stop. Never: ends work, or decides who may press.

import type { RuntimeServices } from '../contracts.ts';
import { stoppedNow } from '../../shared/model/org.ts';
import { teamOf } from '../../shared/model/org-chain.ts';
import { currentCaller } from '../rpc/caller.ts';

type RestDeps = Pick<RuntimeServices, 'clock'> & Partial<Pick<RuntimeServices, 'org' | 'log'>>;

/** A person asked these agents for something: they and everyone under them go on. What the Stop ended does not come back by itself.
 *  `asked`: when they asked, for words that arrive late (a recording's transcript, a call's end): a Stop pressed after them stays. */
export function goOn(s: RestDeps, agentIds: readonly string[], asked = Infinity): void {
  const org = s.org;
  if (!org?.mark || !agentIds.length) return;
  const scope = currentCaller()?.scope;
  if (scope?.kind === 'agent' || (scope?.kind === 'owner' && scope.agentId)) return; // an agent's own command line is not the person
  try {
    const rest = teamOf(org.list(), agentIds).map((id) => org.get(id)).filter((agent) => agent !== undefined && stoppedNow(agent) && agent.stoppedAt! <= asked);
    if (rest.length) org.mark(rest.map((agent) => agent!.id), { goesOnAt: Math.max(s.clock.now(), ...rest.map((agent) => (agent!.stoppedAt ?? 0) + 1)) });
  } catch (error) { s.log?.warn('stopped agents not set going again', { agentIds: [...agentIds], error: String(error) }); }
}

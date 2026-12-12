// Owns: who a Context read is answered for, until Rebuild A's scope module lands. Never: defines a scope type or policy.
// The one seam to Rebuild A: today the runtime has one data principal, 'company'. A's `scopeOf` / `runs.principal` and
// the authenticated acting principal replace the two legacy mappings here; nothing else knows them. Fails closed: a
// caller nobody can name a principal for (a member of the organisation, a linked PC, an external agent, a session that
// names nobody, an agent asking for another agent or between turns) gets undefined, and the caller refuses the read.
import type { Run } from '../../shared/model/runs.ts';
import type { ClientScope } from '../../shared/api/protocol.ts';
import { isPersonScope } from '../security/rpc-guard.ts';

type RunRow = Run & { principal?: string };
type Source = { run: RunRow } | { caller: ClientScope; target: string; liveRunsOf: (agentId: string) => readonly RunRow[] };

const ofRun = (run: RunRow): string => run.principal ?? 'company';

export function contextPrincipal(source: Source): string | undefined {
  if ('run' in source) return ofRun(source.run);
  const { caller, target } = source;
  if (isPersonScope(caller)) return 'company';
  // An agent's own look, nobody else's: the proven agent of its `wf` (http/ws.ts) is the one asked for, and a turn of it is
  // live now. It acts for that turn's principal (live turns for two principals: nobody's).
  if (caller.kind !== 'owner' || !caller.agentId || caller.agentId !== target) return undefined;
  // TODO(#716): A's resolver replaces this – scopeOf / callerPrincipal (runtime/scope.ts) take the db; wf names no run yet.
  const acting = new Set(source.liveRunsOf(caller.agentId).map(ofRun));
  return acting.size === 1 ? [...acting][0] : undefined;
}

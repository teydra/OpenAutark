// Owns: who a Context read is answered for, until Rebuild A's scope module lands. Never: defines a scope type or policy.
// The one seam to Rebuild A: today the runtime has one data principal, 'company'. A's `scopeOf` / `runs.principal` and
// the authenticated acting principal replace the two legacy mappings here; nothing else knows them. Fails closed: a
// caller nobody can name a principal for (a member of the organisation, a linked PC, an external agent, a session that
// names nobody, an agent between turns) gets undefined, and the caller refuses the read.
import type { Run } from '../../shared/model/runs.ts';
import type { ClientScope } from '../../shared/api/protocol.ts';
import { isPersonScope } from '../security/rpc-guard.ts';

type RunRow = Run & { principal?: string };
type Source = { run: RunRow } | { caller: ClientScope; runsOf: (agentId: string) => readonly RunRow[] };

const ofRun = (run: RunRow): string => run.principal ?? 'company';

export function contextPrincipal(source: Source): string | undefined {
  if ('run' in source) return ofRun(source.run);
  const { caller } = source;
  if (isPersonScope(caller)) return 'company';
  // An agent's own look: it acts for the principal of the turn it is in (turns for two principals: nobody's).
  if (caller.kind !== 'owner' || !caller.agentId) return undefined;
  const acting = new Set(source.runsOf(caller.agentId).filter((run) => run.status === 'running').map(ofRun));
  return acting.size === 1 ? [...acting][0] : undefined;
}

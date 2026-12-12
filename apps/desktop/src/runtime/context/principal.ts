// Owns: the Rebuild A integration seam and the legacy principal mapping. Never: defines a new scope type or policy.
// Rebuild A integration seam. Only this adapter knows the pre-migration, single data-principal runtime.
import type { Run } from '../../shared/model/runs.ts';
import type { ClientScope } from '../../shared/api/protocol.ts';
import { isPersonScope } from '../security/rpc-guard.ts';

type Source = { run: Run & { principal?: string } } | { caller: ClientScope };
/** Replace the legacy mapping with A's scopeOf(run) / authenticated acting principal before merge. */
export function contextPrincipal(source: Source): string | undefined {
  return 'run' in source ? source.run.principal ?? 'company' : isPersonScope(source.caller) ? 'company' : undefined;
}

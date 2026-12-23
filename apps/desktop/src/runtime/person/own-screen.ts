// Who may do something in the person's name (My ID, 23.12.2026): let a device in, remove one, begin anew. What the person key
// signs reaches every company of that person, so the doors that are wide enough for one company are too wide here.
// - The person: a press in this very window. Its connection alone carries `desktop` together with `person`
//   (runtime/entry-electron.ts). The same person over the loopback address, the repair page, a paired phone or browser, a
//   linked PC or a row that came over from another device is not that: there somebody presses who may not sit here.
// - This device's agent: in Trust AI and Full Autark, on the PC of the person whose company it is. It says its name.
// Owns: that one check, for every step of My ID that signs. Never: anything a company decides (security/rpc-guard.ts).

import { WorkforceError } from '../../shared/errors.ts';
import type { ClientScope } from '../contracts.ts';

export interface AgentRule {
  /** Trust AI or Full Autark is on in this company on this PC. */
  trusted(): boolean;
  /** The person at this PC is the CEO of this company; a member's PC says no. */
  ceo(): boolean;
  /** The agent's name; undefined: there is none of that id here. */
  name(agentId: string): string | undefined;
}

/** `agent`: its name, for the other devices. */
export interface Press { agent?: string }

export const inThisWindow = (scope: ClientScope): boolean =>
  scope.kind === 'owner' && scope.desktop === true && scope.person === true && scope.main !== true && scope.agentId === undefined && scope.guest === undefined;

/** Undefined: not from here. `agents` absent: this step is for the person alone. */
export function pressOf(scope: ClientScope, agents?: AgentRule): Press | undefined {
  if (inThisWindow(scope)) return {};
  if (scope.kind !== 'agent' || !agents || !agents.trusted() || !agents.ceo()) return undefined;
  const agent = agents.name(scope.agentId);
  return agent ? { agent } : undefined;
}

export function requireOwnScreen(scope: ClientScope, agents?: AgentRule): Press {
  const press = pressOf(scope, agents);
  if (!press) throw new WorkforceError('forbidden', 'Only you can do this, in Autark on this PC.');
  return press;
}

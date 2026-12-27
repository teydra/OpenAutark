// Who may do something in the person's name (My ID, 23.12.2026): let a device in, remove one, begin anew. What the person key
// signs reaches every company of that person, so the doors that are wide enough for one company are too wide here.
// - The person: a press in this very window. Its connection alone carries `desktop` together with `person`
//   (runtime/entry-electron.ts). The same person over the loopback address, the repair page, a paired phone or browser, a
//   linked PC or a row that came over from another device is not that: there somebody presses who may not sit here.
//   While another device works this PC's screen through Autark, or an agent puts input into this window (computer/outside.ts),
//   and for a moment after, a press here may be theirs, so it does not count either. An agent at work in another app locks
//   nobody out.
// - This device's agent: in Trust AI and Full Autark, on the PC of the person whose company it is. It says its name.
// Covers input that goes through Autark. A program that runs as this PC's own user acts as that user.
// Only this file makes a press, and the service takes no other (isPress): a way into one company that hands something on,
// such as linkPhone, linkPc or an invite, has none.
// Owns: that one check, for every step of My ID that signs. Never: anything a company decides (security/rpc-guard.ts).

import { WorkforceError } from '../../shared/errors.ts';
import { handsOnScreen, type Hands } from '../computer/outside.ts';
import type { ClientScope } from '../../shared/api/protocol.ts';

export interface AgentRule {
  /** Trust AI or Full Autark is on in this company on this PC. */
  trusted(): boolean;
  /** The person at this PC is the CEO of this company; a member's PC says no. */
  ceo(): boolean;
  /** The agent's name; undefined: there is none of that id here. */
  name(agentId: string): string | undefined;
}

/** `agent`: its name, for the other devices. */
export interface Press { readonly agent?: string }

const made = new WeakSet<Press>();
const press = (agent?: string): Press => { const one = Object.freeze(agent === undefined ? {} : { agent }); made.add(one); return one; };
export const isPress = (one: Press): boolean => made.has(one);
/** Nothing in service.ts is signed for a caller that did not come through here. */
export function onlyAPress(one: Press): void {
  if (!isPress(one)) throw new WorkforceError('forbidden', 'Only you can do this, in Autark on this PC.');
}

export const inThisWindow = (scope: ClientScope): boolean =>
  scope.kind === 'owner' && scope.desktop === true && scope.person === true && scope.main !== true && scope.agentId === undefined && scope.guest === undefined;

/** Undefined: not from here. `agents` absent: this step is for the person alone. */
export function pressOf(scope: ClientScope, agents?: AgentRule): Press | undefined {
  if (inThisWindow(scope)) return handsOnScreen() ? undefined : press();
  if (scope.kind !== 'agent' || !agents || !agents.trusted() || !agents.ceo()) return undefined;
  const agent = agents.name(scope.agentId);
  return agent ? press(agent) : undefined;
}

const BUSY: Record<Hands, string> = {
  device: 'Another device is working this PC\'s screen right now. Stop it, then press again.',
  agent: 'An agent is working in Autark\'s window right now, so nobody can tell whether this press is yours. Press again a few seconds after it has stopped. (An agent does this with its own tools, devices.add_mine and devices.remove_mine, not in this window.)',
};

export function requireOwnScreen(scope: ClientScope, agents?: AgentRule): Press {
  // Asked first: a note that ends between two looks still names its reason.
  const hands = inThisWindow(scope) ? handsOnScreen() : undefined;
  if (hands) throw new WorkforceError('forbidden', BUSY[hands]);
  const found = pressOf(scope, agents);
  if (found) return found;
  throw new WorkforceError('forbidden', 'Only you can do this, in Autark on this PC.');
}

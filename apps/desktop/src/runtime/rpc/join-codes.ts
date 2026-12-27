// Who may type a pairing code (2.1.82, review of PR 904). A device joins when the code it shows is typed on the device that
// lets it in (runtime/remote/requests.ts compares it and counts wrong ones), so no list, event or notice holds the code.
// remote.decide accepts for the person alone – the window, main's link, the person token and their paired phone
// (security/rpc-guard.ts isPersonScope). An agent's own `wf`, a runtime.json token and a guest only decline here: an agent
// accepts with devices.decide, where Trust AI mode is checked (devices/requests-tool.ts).
// The code of an older other device after typed digits (remote.checkCode) is the person's to type, too: it says that they
// see both screens. The runtime puts it into no state before it was typed (remote/join.ts).
// No scope is the runtime itself (an internal call).
// Owns: the refusals of remote.decide's accept and of remote.checkCode for anyone but the person. Never: decides a request
// or compares a code.

import type { ClientScope } from '../../shared/api/protocol.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { isPersonScope } from '../security/rpc-guard.ts';

const isPerson = (scope: ClientScope | undefined): boolean => scope === undefined || isPersonScope(scope);

/** remote.checkCode: the code on the other device's screen is typed by the person who sees it. */
export function refuseUnseenCode(scope: ClientScope | undefined): void {
  if (isPerson(scope)) return;
  throw new WorkforceError('forbidden', 'The code the other device shows is typed by the person who sees it, in this device\'s own window or on their paired phone. An agent joins with the link of the company\'s QR code or with a join code (devices.connect): neither asks for it.');
}

/** remote.decide: an accept from a caller that is not the person is refused (a decline is taken, as devices.decide's). */
export function refuseBlindAccept(scope: ClientScope | undefined, accept: boolean): void {
  if (!accept || isPerson(scope)) return;
  throw new WorkforceError('forbidden', 'remote.decide accepts a device only from the person\'s own screen: Settings › Devices in the window or on their paired phone. An agent of this company accepts with devices.decide and the code the joining device shows (devices.requests lists the requests). A decline works here too.');
}

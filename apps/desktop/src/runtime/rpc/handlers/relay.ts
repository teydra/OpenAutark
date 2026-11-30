// RPC handler: the meeting server – its state (off, connecting, connected, error; linked PCs
// online there and linked through a tunnel). The owner and – B-084 (D6) – the owner's phone on a secure
// transport ('settings' + secure, as remote.*); the address itself is settings.devices.relay (settings.update).
// Owns: the method registration and its device tier. Never: relay logic or anything secret (there is nothing secret in the state).

import { WorkforceError } from '../../../shared/errors.ts';
import type { HandlerTable } from '../table.ts';


export function register(table: HandlerTable): void {
  table.add('remote.relay', { agent: 'setup', secure: true, params: { type: 'object', description: 'Owner: the meeting server\'s state (address in settings.devices.relay).', properties: {} } }, (_params, ctx) => {
    if (!ctx.extras.relay) throw new WorkforceError('unavailable', 'The meeting server is not available on this PC.');
    return ctx.extras.relay.state();
  });
}

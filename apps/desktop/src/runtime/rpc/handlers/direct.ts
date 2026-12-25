// RPC handler (24.12.2026): direct.open – a phone app that reaches this runtime only through the meeting server asks for a way of
// its own, and this runtime, itself on a phone, opens a port for it for some seconds (http/door.ts).
// The phone and its way are read from the channel the call came in on (`ctx.via`, phones/link.ts): nothing in the call names a
// key. Every refusal is an empty list, so whoever asks learns nothing from it and stays on the tunnel; only networks that
// cannot be read are a bad_request.
// Owns: who may ask and whether the networks can be read. Never: opens the port or decides for how long.

import '../../../shared/api/methods-phone.ts';
import { addressOf } from '../../devices/phone-nets.ts';
import { removedHere } from '../../devices/removed-here.ts';
import { bad } from '../params.ts';
import type { HandlerTable } from '../table.ts';

/** A phone is in a handful of networks. */
const MOST_NETS = 16;

export function register(table: HandlerTable): void {
  table.add('direct.open', { agent: 'phone', secure: true, person: 'member', personSecure: true, params: {
    type: 'object',
    description: 'A phone app on a tunnel of the meeting server: open a port for it on the networks it shares with this phone, for some seconds.',
    properties: { nets: { type: 'array', items: { type: 'string', maxLength: 64 }, maxItems: MOST_NETS, description: 'Its own IPv4 networks, e.g. "192.168.1.0/24".' } },
    required: ['nets'],
    additionalProperties: false,
  } }, async ({ nets }, ctx) => {
    if (!nets.every((net) => addressOf(net))) bad('nets', 'networks like "192.168.1.0/24"');
    const { via } = ctx;
    if (via?.way !== 'relay' || removedHere(ctx.services.db)) return { addresses: [] };
    return await ctx.extras.door.open(via.key, nets);
  });
}

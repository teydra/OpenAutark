// Calls rebuilt (workspace DESIGN.md 07.12.2026 §6, package P2): the RPC method of a call's live state, calls.state (a
// stop is said by voice); shapes in shared/model/call-live.ts. Registered from handlers/index.ts. It reads the call's chat
// as its caller may (rpc/actor.ts): a person who is in it, an agent of it, the owner.
// Owns: that method's params and scope. Never: the hub's logic (runtime/calls/live/).

import { WorkforceError } from '../../../shared/errors.ts';
import type { CallLiveState } from '../../../shared/model/call-live.ts';
import { liveOf } from '../../calls/live/live-wiring.ts';
import { id, input } from '../params.ts';
import type { HandlerContext, HandlerTable } from '../table.ts';
import { actorOf } from '../actor.ts';

const CALL = { type: 'object', properties: { callId: { type: ['string', 'null'], maxLength: 128 } } } as const;

/** The live call by id, readable by the caller. */
function liveCall(ctx: HandlerContext, callId: string): CallLiveState {
  const entry = liveOf(ctx.services)?.hub.entry(callId);
  if (!entry) throw new WorkforceError('not_found', `No live call ${callId} on this PC.`);
  actorOf(ctx).reads(entry.state.conversationId);
  return entry.state;
}

export function register(table: HandlerTable): void {
  table.add('calls.state', { agent: 'open', person: 'member', params: CALL }, (params, ctx) => liveCall(ctx, id(input(params), 'callId')));
}

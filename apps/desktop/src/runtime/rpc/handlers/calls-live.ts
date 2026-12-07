// Calls rebuilt (workspace DESIGN.md 07.12.2026 §6, package P2): the RPC methods of a call's live state – calls.state, the
// Stop button (calls.stop) and Continue (calls.resume); shapes in shared/model/call-live.ts. Registered from handlers/index.ts.
// Each reads the call's chat as its caller may (rpc/actor.ts): a person who is in it, an agent of it, the owner.
// Owns: those methods' params and scope. Never: the hub's logic (runtime/calls/live/).

import { WorkforceError } from '../../../shared/errors.ts';
import { liveOf } from '../../calls/live/live-wiring.ts';
import type { LiveEntry } from '../../calls/live/hub.ts';
import { id, input, optText } from '../params.ts';
import type { HandlerContext, HandlerTable } from '../table.ts';
import { actorOf } from '../actor.ts';
import type { Stopper } from '../../calls/live/stop.ts';

const CALL = { type: 'object', properties: { callId: { type: ['string', 'null'], maxLength: 128 } } } as const;
const NOTE_MAX = 2_000;

/** The live call by id, readable by the caller. */
function liveCall(ctx: HandlerContext, callId: string): { entry: LiveEntry; live: NonNullable<ReturnType<typeof liveOf>> } {
  const live = liveOf(ctx.services);
  const entry = live?.hub.entry(callId);
  if (!live || !entry) throw new WorkforceError('not_found', `No live call ${callId} on this PC.`);
  actorOf(ctx).reads(entry.state.conversationId);
  return { entry, live };
}

/** Whose Stop it is and how far it reaches: the owner stops everything of the call, anyone else only runs in chats they read. */
function stopper(ctx: HandlerContext): Stopper {
  const agentId = ctx.scope?.kind === 'agent' ? ctx.scope.agentId : undefined;
  if (agentId) return { id: agentId, may: (conversationId) => ctx.services.chats.members(conversationId).some((m) => m.memberId === agentId && m.leftAt === undefined) };
  const who = actorOf(ctx);
  return who.kind === 'owner' ? { id: who.id } : { id: who.id, may: (conversationId) => who.access(conversationId) !== undefined };
}

export function register(table: HandlerTable): void {
  table.add('calls.state', { agent: 'open', person: 'member', params: CALL }, (params, ctx) => {
    return liveCall(ctx, id(input(params), 'callId')).entry.state;
  });
  table.add('calls.stop', { agent: 'open', person: 'member', params: CALL }, async (params, ctx) => {
    const { entry, live } = liveCall(ctx, id(input(params), 'callId'));
    return { stopped: await live.stops.stop(entry, 'button', stopper(ctx)) };
  });
  table.add('calls.resume', {
    agent: 'open', person: 'member',
    params: { type: 'object', properties: { callId: { type: ['string', 'null'], maxLength: 128 }, note: { type: ['string', 'null'], maxLength: NOTE_MAX } } },
  }, (params, ctx) => {
    const o = input(params);
    const { entry, live } = liveCall(ctx, id(o, 'callId'));
    const note = optText(o, 'note', { max: NOTE_MAX, allowEmpty: true, multiline: true })?.trim();
    return { resumed: live.stops.resume(entry, note ? 'typed' : 'button', note || undefined) };
  });
}

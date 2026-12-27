// The page sees its own offers and choices only. Never take a name, agent or
// person number from the client. A synced row is a route to the holder, not authority.
// Owns: RPC scope and routing. Never: interaction with a microphone.

import { WorkforceError } from '../../../shared/errors.ts';
import { isMeeting } from '../../../shared/model/meeting.ts';
import type { RoomReply, RoomTopic } from '../../../shared/model/room-topics.ts';
import { callRecordOf, ownerPersonId, thisPc } from '../../calls/call-row.ts';
import { peerReply, peerTopic } from '../../calls/topics/peer.ts';
import { replyFor, topicFor } from '../../calls/topics/room.ts';
import { ringsOf } from '../../calls/wiring.ts';
import { isPersonClick } from '../../security/rpc-guard.ts';
import { id, input, oneOf, optText } from '../params.ts';
import type { HandlerContext, HandlerTable } from '../table.ts';

function viewer({ scope, services, signal }: HandlerContext) {
  if (signal.aborted || !isPersonClick(scope) || (scope.kind === 'owner' && (scope.guest || scope.page))) {
    throw new WorkforceError('forbidden', 'Only on your own meeting screen.');
  }
  return ownerPersonId(services);
}

export function registerRoomTopics(table: HandlerTable): void {
  table.add('calls.roomTopics', { agent: 'person', secure: true,
    params: { type: 'object', additionalProperties: false, properties: {} },
  }, async (_, ctx) => {
    const person = viewer(ctx), s = ctx.services, here = thisPc(s);
    const calls = ringsOf(s)?.running() ?? [];
    const views = await Promise.all(calls.map(async ({ conversationId: chat, callId: call }) => {
      const room = s.chats.get(chat);
      if (!room || room.archivedAt !== undefined || !isMeeting(room.settings)) return;
      const pc = callRecordOf(s, chat, call)?.pc;
      if (pc && pc !== here) return peerTopic(s, chat, call).catch(() => undefined);
      return topicFor(s, chat, call, person);
    }));
    if (viewer(ctx) !== person) return [];
    return views.filter((view): view is RoomTopic => !!view);
  });
  const actions = ['decline', 'request', 'allow', 'deny', 'answer', 'busy'] as const;
  table.add('calls.roomReply', { agent: 'person', secure: true, params: {
    type: 'object', additionalProperties: false, required: ['conversationId', 'callId', 'action'],
    properties: {
      conversationId: { type: 'string', maxLength: 128 }, callId: { type: 'string', maxLength: 64 },
      action: { type: 'string', enum: [...actions] }, requestId: { type: 'string', maxLength: 128 },
      text: { type: 'string', maxLength: 2000 },
    },
  } }, async (params, ctx) => {
    const person = viewer(ctx), s = ctx.services, o = input(params);
    const chat = id(o, 'conversationId'), call = id(o, 'callId'), action = oneOf(o, 'action', actions);
    const reply: RoomReply = { action };
    if (action !== 'request' && action !== 'decline') reply.requestId = id(o, 'requestId');
    if (action === 'answer') reply.text = optText(o, 'text', { max: 2000 }) ?? '';
    const pc = callRecordOf(s, chat, call)?.pc;
    const state = pc && pc !== thisPc(s) ? await peerReply(s, chat, call, reply) : replyFor(s, chat, call, person, reply);
    return { state };
  });
}

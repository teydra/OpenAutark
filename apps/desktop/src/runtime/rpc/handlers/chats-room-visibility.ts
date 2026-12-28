// The meeting creator reviews a wider audience, then confirms that particular review.
// Owns: RPC input and the person and call checks. Never: changes visibility through ordinary chat settings.

import { WorkforceError } from '../../../shared/errors.ts';
import { roomVisibility } from '../../chat/room-visibility.ts';
import { callLogOf, ringsOf } from '../../calls/wiring.ts';
import { asideScope } from '../../security/person-click.ts';
import { isPersonScope } from '../../security/rpc-guard.ts';
import { actorOf } from '../actor.ts';
import { checkChatTarget } from '../chat-target.ts';
import { id, input } from '../params.ts';
import type { HandlerTable } from '../table.ts';

export function registerRoomVisibility(table: HandlerTable): void {
  table.add('chats.roomVisibility', {
    agent: 'person', person: 'member', secure: true, personSecure: true,
    params: {
      type: 'object', additionalProperties: false, required: ['id', 'chatRef', 'action'],
      properties: {
        id: { type: 'string', maxLength: 128 }, chatRef: { type: 'string', maxLength: 128 },
        action: { enum: ['review', 'company'] }, revision: { type: 'string', maxLength: 64 },
      },
    },
  }, (params, ctx) => {
    const { services: s, scope } = ctx;
    if (asideScope(scope) || (scope.kind !== 'person' && !isPersonScope(scope)) || (scope.kind === 'owner' && scope.guest)) {
      throw new WorkforceError('forbidden', 'Only a person can change who sees a meeting.');
    }
    const conversationId = id(input(params));
    return s.db.tx(() => {
      const who = actorOf(ctx);
      const { chat } = who.reads(conversationId);
      checkChatTarget(s, conversationId, params.chatRef);
      if (who.person && !who.person.scopes.startChats) throw new WorkforceError('forbidden', 'You cannot start a company meeting.');
      if (ringsOf(s)?.current(conversationId) || callLogOf(s)?.running().some(call => call.conversationId === conversationId)) {
        throw new WorkforceError('conflict', 'This meeting is in use. Its audience cannot change.');
      }
      return roomVisibility(s, chat, who.id, params);
    });
  });
}

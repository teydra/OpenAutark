// The host's own click, never an agent, its second display or an identity in the request.
// Owns: the connection and parameter checks. Never: decides who hosts a meeting.

import { WorkforceError } from '../../../shared/errors.ts';
import { answerRoomEnd } from '../../calls/topics/end-room.ts';
import { isPersonClick } from '../../security/rpc-guard.ts';
import { id, input, oneOf } from '../params.ts';
import type { HandlerTable } from '../table.ts';

export function registerRoomEnd(table: HandlerTable): void {
  table.add('calls.roomEnd', { agent: 'person', secure: true, params: {
    type: 'object', additionalProperties: false, required: ['conversationId', 'callId', 'action'],
    properties: {
      conversationId: { type: 'string', maxLength: 128 },
      callId: { type: 'string', maxLength: 64 },
      action: { type: 'string', enum: ['read', 'keep', 'end'] },
      requestId: { type: 'string', maxLength: 64 },
    },
  } }, (params, { services, scope, signal }) => {
    if (signal.aborted || !isPersonClick(scope) || (scope.kind === 'owner' && (scope.guest || scope.page))) {
      throw new WorkforceError('forbidden', 'Only the host can answer on their own screen.');
    }
    const o = input(params), action = oneOf(o, 'action', ['read', 'keep', 'end'] as const);
    const key = scope.kind === 'device' ? scope.deviceId : 'pc';
    return answerRoomEnd(services, id(o, 'conversationId'), id(o, 'callId'), key,
      action === 'read' ? { action } : { action, requestId: id(o, 'requestId') });
  });
}

// Owns: the selected agent's private choice on a topic offer. Never: granting access
// or joining a call. Even after approval the agent must separately choose call.ring.

import { replyRoomAgent, waitForRoom } from '../../calls/topics/room.ts';
import { failure, json, localAgentId, type ToolDef } from '../types.ts';
import { defineTool, internal } from './util.ts';

interface Reply { conversationId: string; callId: string; action: 'request' | 'decline' }

const roomReply = defineTool<Reply>({
  name: 'call.room_reply',
  description: 'Declines my private meeting suggestion or asks to enter that call. I use the two ids from the suggestion. A request waits for the room’s decision. Even when approved I have not joined: I can use call.ring with room and the same callId.',
  inputSchema: {
    type: 'object',
    properties: {
      conversationId: { type: 'string', minLength: 1, maxLength: 128 },
      callId: { type: 'string', minLength: 1, maxLength: 128 },
      action: { type: 'string', enum: ['decline', 'request'] },
    },
    required: ['conversationId', 'callId', 'action'], additionalProperties: false,
  },
  category: 'think',
  needs: {},
  localAgentOnly: true,
  hideResult: true,
  hideArgs: ['*'],
  describe: ({ action }) => internal(action === 'decline' ? 'Decline a meeting suggestion' : 'Ask to enter a meeting'),
  async run({ conversationId, callId, action }, ctx) {
    const agentId = localAgentId(ctx);
    if (!agentId || ctx.fromCompany !== undefined || ctx.signal.aborted) return failure('Only my active local turn can answer a meeting suggestion.');
    if (action !== 'request' && action !== 'decline') return failure('Choose request or decline.');
    let state = replyRoomAgent(ctx.services, conversationId, callId, agentId, action);
    if (action === 'request' && state === 'pending') {
      state = await waitForRoom(ctx.services, conversationId, callId, agentId, ctx.signal);
    }
    if (ctx.signal.aborted) return failure('Stopped without joining the call.');
    if (action === 'request' && state === 'approved') {
      return json({ state, note: 'Not joined. To join this call, use call.ring with these arguments.', args: { room: conversationId, callId } });
    }
    return json({ state });
  },
});

export const callRoomReplyTools: ToolDef[] = [roomReply];

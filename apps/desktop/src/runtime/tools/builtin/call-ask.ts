// call.ask: one private question in the exact running meeting chosen with call.presence.
// Owns: the tool boundary. Never: rings, starts a call, subscribes to audio or repeats a knock.

import { agentBody } from '../../chat/publish-message.ts';
import { confirmedPresence, roomPresence } from '../../calls/topics/presence.ts';
import { askQuestion, type Question } from '../../calls/topics/question.ts';
import { requestRoom, roomApproved, waitForRoom } from '../../calls/topics/room.ts';
import { failure, json, localAgentId, type ToolDef } from '../types.ts';
import { defineTool, internal } from './util.ts';

const ask = defineTool<Question>({
  name: 'call.ask',
  description: 'Ask one person from call.presence a private question in the running meeting on this PC. I ask for entry if needed, visit only for the question, and leave automatically. Waits up to 90 seconds for their written reply. No ringing or listening. Once per person per call; never nudge or retry.',
  inputSchema: {
    type: 'object',
    properties: {
      room: { type: 'string', minLength: 1, description: 'The conversationId from call.presence.' },
      callId: { type: 'string', minLength: 1, description: 'The callId in that same room.' },
      personId: { type: 'string', minLength: 1, description: 'Their id in people (kind: person), not a name.' },
      question: { type: 'string', minLength: 1, maxLength: 600, description: 'One short question for them.' },
    },
    required: ['room', 'callId', 'personId', 'question'],
    additionalProperties: false,
  },
  category: 'think',
  needs: {},
  localAgentOnly: true,
  hideArgs: ['*'],
  hideResult: true,
  describe: () => internal('Ask one person in their meeting'),
  async run({ room, callId, personId, question }, ctx) {
    const agentId = localAgentId(ctx);
    if (!agentId || ctx.fromCompany !== undefined) return failure('Only an agent of this company can ask in a room.');
    if (![room, callId, personId].every((id) => typeof id === 'string' && id.trim())) return failure('Choose one person and meeting from call.presence.');
    if (typeof question !== 'string' || !question.trim() || question.length > 600) return failure('Ask one question (1–600 characters).');
    const text = agentBody(ctx.services.secrets.redact(question.trim()));
    const guest = { room, callId, personId, question: text, agentId, runId: ctx.runId };
    return json(await askQuestion(ctx.services, guest, ctx.signal, { confirmedPresence, roomPresence, requestRoom, roomApproved, waitForRoom }));
  },
});

export const callAskTools: ToolDef[] = [ask];

// Who is in a visible meeting right now. Never a recording, invitation or join.
// Owns: the verified turn and the read-only agent tool. Never: replays an answer.

import { confirmedPresence } from '../../calls/topics/presence.ts';
import { MAX_TEXT_CHARS } from '../outputs.ts';
import { failure, json, localAgentId, type ToolDef } from '../types.ts';
import { defineTool, internal } from './util.ts';

export const callPresenceTools: ToolDef[] = [defineTool({
  name: 'call.presence',
  description: 'Which people and agents are in meetings I can see now. One entry per person, even across devices. A missing person may be unreachable. Does not join or listen. Use the exact room, call and person ids for call.ask.',
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  category: 'read',
  needs: {},
  localAgentOnly: true,
  hideArgs: ['*'],
  hideResult: true,
  describe: () => internal('See who is in a meeting'),
  async run(_args, ctx) {
    const agent = localAgentId(ctx);
    if (!agent || ctx.fromCompany !== undefined) return failure('Meeting presence requires a local agent.');
    const rooms = await confirmedPresence(ctx.services, agent, ctx.signal);
    const result = { rooms: localAgentId(ctx) === agent ? rooms : [] };
    if (JSON.stringify(result).length > MAX_TEXT_CHARS) return failure('Too many meeting participants to show at once.');
    return json(result);
  },
})];

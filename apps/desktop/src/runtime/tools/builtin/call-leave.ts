// call.leave (Calls rebuilt, DESIGN 07.12.2026 §3.2, §5.6.5; owner 07.12.2026: "every AI listens … if it is not needed,
// it hangs up or stays in the background. Each agent decides that itself."): I am in a call and step back – to the
// background ('listening': no turns from the call, no cost, I read it at my next turn and the switchboard may bring me
// back) or out of it ('out'). The voice may say my note in one sentence. The lead may leave too; the voice then speaks for
// whoever is still in.
// Registered in tools/builtin/index.ts; found through tools.find.
// Owns: the arguments. Never: the roles' state (the hub).

import type { CallLeaveResult } from '../../../shared/model/call-live.ts';
import { mayJoin } from '../../calls/live/calls-chat.ts';
import { callHub } from '../../calls/live/hub-of.ts';
import type { ToolDef } from '../types.ts';
import { failure, json } from '../types.ts';
import { defineTool, internal } from './util.ts';
import { myCall } from './call-invite.ts';

const NOTE_MAX = 200;

const leave = defineTool<{ callId?: string; to: 'listening' | 'out'; note?: string }>({
  name: 'call.leave',
  description: 'I step back from the call I am in: to the background (listening – no cost, I read the call at my next turn and can be brought back) or out of it.',
  inputSchema: {
    type: 'object',
    properties: {
      callId: { type: 'string', maxLength: 64, description: 'Default: the call in this chat, else the call I am part of.' },
      to: { type: 'string', enum: ['listening', 'out'], description: 'listening: stay in the background; out: leave the call.' },
      note: { type: 'string', maxLength: NOTE_MAX, description: 'One sentence my voice may say ("I am off to fix the build").' },
    },
    required: ['to'], additionalProperties: false,
  },
  category: 'think',
  needs: {},
  describe: (args) => internal(args.to === 'out' ? 'Leave the call' : 'Step back to the background of the call', args.callId),
  async run(args, ctx) {
    const hub = callHub(ctx.services);
    if (!hub) return failure('Live calls are not available in this runtime.');
    const call = myCall(hub, ctx, args.callId);
    if (!call) return failure(args.callId ? `No running call ${args.callId}.` : 'No call runs that I am part of.');
    const role = call.agents.find((agent) => agent.agentId === ctx.agent.id)?.role;
    if (!role || role === 'out') return failure('I am not in this call.');
    const to = args.to === 'out' ? 'out' : 'listening';
    const note = args.note?.replace(/\s+/g, ' ').trim().slice(0, NOTE_MAX);
    // a knock is not a way in: from there to the background (where I would read the call) only if I may join it
    if (role === 'knocking' && to === 'listening' && mayJoin(ctx.services, call, ctx.agent.id, `agent:${ctx.agent.id}`, 'listening')) {
      return failure('I only knock at this call and am not in its chat: I can leave it (to: out).');
    }
    const state = hub.setRole(call.callId, ctx.agent.id, to, `agent:${ctx.agent.id}`, note || undefined);
    const result: CallLeaveResult = { role: state.agents.find((agent) => agent.agentId === ctx.agent.id)?.role ?? to };
    return json({ ok: true, ...result });
  },
});

export const callLeaveTools: ToolDef[] = [leave];

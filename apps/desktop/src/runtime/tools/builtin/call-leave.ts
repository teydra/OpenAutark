// call.leave: step back, leave my own seat, or ask the host to end a meeting for all.
// Registered in tools/builtin/index.ts; found through tools.find.
// Owns: arguments, finding this call and reporting the result. Never: granting a seat or ending a meeting.

import { LEAVE_ACTIONS, leaveAway, leaveHere, NOTE_MAX, type LeaveAction } from '../../calls/live/agent-leave.ts';
import { isMeetingChat } from '../../calls/live/calls-chat.ts';
import { callHub } from '../../calls/live/hub-of.ts';
import { ringsOf } from '../../calls/wiring.ts';
import type { ToolContext, ToolDef } from '../types.ts';
import { failure, json, localAgentId } from '../types.ts';
import { defineTool, internal } from './util.ts';

/** Use the live list for linked calls, not just this PC's hub. Never substitute another
 * call for a named one, a meeting's own session or a request to end for everyone. */
function target(ctx: ToolContext, named: string | undefined, to: LeaveAction) {
  const { services: s, conversationId } = ctx;
  const hub = callHub(s), rings = ringsOf(s);
  const chat = named === undefined ? conversationId : rings?.chatOf(named) ?? named;
  const local = (named && hub?.state(named)) || (chat && hub?.byChat(chat));
  if (local) return !named || named === local.conversationId || named === local.callId ? local : undefined;
  if (chat) {
    const current = rings?.current(chat);
    if (current) return current.state === 'running' && (!named || named === chat || named === current.callId)
      ? { conversationId: chat, callId: current.callId } : undefined;
  }
  if (named !== undefined || to === 'request-end-for-everyone' || (chat && isMeetingChat(s, chat))) return;
  // A turn in a different chat may still have one call. Do not guess among several.
  const calls = rings?.live().filter((call) => call.state === 'running' && call.members?.some((m) => m.kind === 'agent' && m.id === ctx.agent.id)) ?? [];
  const person = hub?.personCall();
  if (person?.agents.some((a) => a.agentId === ctx.agent.id && a.role !== 'out')) {
    return calls.every((c) => c.callId === person.callId) ? person : undefined;
  }
  return calls.length === 1 ? calls[0] : undefined;
}

const leave = defineTool<{ call?: string; to: LeaveAction; note?: string }>({
  name: 'call.leave',
  oldFields: { callId: 'call' },
  localAgentOnly: true,
  description: 'Leaves only my seat, steps back or asks the host to end the meeting for everyone. For hang up or leave, use out: everyone else stays in a meeting; a call with just one person and me ends. Listening keeps me in the background. Only on a clear request for everyone, use request-end-for-everyone: the host must confirm. A question about what I can do is not a request.',
  inputSchema: {
    type: 'object',
    properties: {
      call: { type: 'string', minLength: 1, maxLength: 64, description: 'Call or chat id. Default this chat; for my own seat also the sole call I am in.' },
      to: { type: 'string', enum: LEAVE_ACTIONS },
      note: { type: 'string', maxLength: NOTE_MAX, description: 'One sentence my voice may say as I go ("I am off to fix the build").' },
    },
    required: ['to'], additionalProperties: false,
  },
  category: 'think',
  needs: {},
  describe: (args) => internal(args.to === 'out' ? 'Leave only my own seat' : args.to === 'listening' ? 'Step back to the background of the call' : 'Ask the host to end the meeting for everyone', args.call),
  async run(args, ctx) {
    const { services: s, signal } = ctx;
    if (!LEAVE_ACTIONS.includes(args.to) || signal.aborted || ctx.fromPc !== undefined || ctx.fromCompany !== undefined) return failure('I cannot change this call.');
    const call = target(ctx, args.call, args.to);
    if (!call) return failure('I could not identify one running call. No action taken. Name its call or chat id.');
    const { conversationId, callId } = call;
    const agentId = ctx.agent.id, verified = () => localAgentId(ctx) === agentId;
    if (args.to === 'request-end-for-everyone' && !verified()) return failure('A verified agent in the meeting must request host confirmation.');
    const note = args.to === 'request-end-for-everyone' ? undefined : args.note?.replace(/\s+/g, ' ').trim().slice(0, NOTE_MAX) || undefined;
    const ask = { conversationId, callId, agentId, to: args.to, note };
    const result = callHub(s)?.state(callId) ? leaveHere(s, ask) : await leaveAway(s, ask, verified, signal);
    switch (result) {
      case 'absent': return failure('I am not in this call or this session is no longer running.');
      case 'knocking': return failure('I only knock at this call. I can withdraw (to: out), not listen.');
      case 'denied': return failure('The call host could not verify my seat or permit this action. Nothing changed.');
      case 'declined': return failure('I could not ask the host to end this meeting for everyone. I did not end it.');
      case 'unknown': return failure('The hosting PC did not confirm the result. Do not assume I left or that the meeting ended.');
      case 'requested': return json({ ok: true, requested: 'end-for-everyone', ended: false, note: 'The host must confirm. I have not left or ended the meeting.' });
      default: {
        const response = json({ ok: true, role: result });
        if (result === 'out' && isMeetingChat(s, conversationId)) {
          response.content.push({ type: 'text', text: 'I left only my seat. I did not end the meeting for everyone.' });
        }
        return response;
      }
    }
  },
});

export const callLeaveTools: ToolDef[] = [leave];

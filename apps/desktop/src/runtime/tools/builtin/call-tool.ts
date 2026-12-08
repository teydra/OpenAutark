// chat.call rings a person in a 1:1, or joins an occupied group or standalone room without ringing.
// Empty rooms return a note; an agent does not start a room alone.
// Owns: chat selection and call tool arguments; not call transport.

import { isDirect } from '../../chat/direct.ts';
import { namedOne } from './chat-joins.ts';
import { mayJoin } from '../../calls/live/calls-chat.ts';
import { callHub } from '../../calls/live/hub-of.ts';
import { isPersonId } from '../../../shared/model/people.ts';
import { HUMAN_ID } from '../../../shared/ids.ts';
import { RING_MS } from '../../../shared/model/call.ts';
import type { ChatCallResult, RingDevice } from '../../../shared/model/call-live.ts';
import { ringPerson } from '../../calls/live/ring-person.ts';
import { findOrCreateDirect } from '../../chat/direct.ts';
import { ringsOf } from '../../calls/wiring.ts';
import type { ToolContext, ToolDef } from '../types.ts';
import { failure, json } from '../types.ts';
import { chatIfAny, clip, defineTool, internal, iso } from './util.ts';

const WHY_MAX = 200;
const SAY_MAX = 600;
const WITH_MAX = 5;

/** My note in the result: what happens now (an option, in my words). */
export const CALL_NOTE = `It rings for ${RING_MS / 1000} s on the devices in ringing. When they pick up, my live voice opens with my first sentence (say, else why) and carries the talk; their words reach me as their lines in this chat. A decline or no answer comes back to me as a turn.`;
/** Calls rebuilt: the ringing note names the devices and how loud ("Pixel (sound), Office PC (display only)"). */
export const ringingNote = (devices: readonly RingDevice[]) => `${CALL_NOTE} Ringing: ${devices.map((one) => `${one.name} (${one.alert === 'sound' ? 'sound' : 'display only'})`).join(', ')}.`;
export const RINGING_NOTE = 'My call already rings in this chat; when they pick up, my live voice opens with my first sentence. What I write there in a <chat> block now they read in the chat.';
/** Added when the call rings in my 1:1 although another chat was meant: the person is not a member there. */
export const MOVED_NOTE = 'It rings in my 1:1 with them, as they are not in that chat.';
export const ALREADY_NOTE = 'A call already runs in this chat: what I write there in a <chat> block is read aloud to them.';

/** The chat the call rings in: the run's chat (or chatId) when the person is in it, else my default 1:1 with them. */
function callChat(ctx: ToolContext, chatId: string | undefined): { id: string; moved: boolean } {
  const s = ctx.services;
  const chat = chatIfAny(ctx, chatId);
  const withPerson = chat && s.chats.members(chat).some((member) => member.memberId === HUMAN_ID && member.leftAt === undefined);
  if (withPerson) return { id: chat, moved: false };
  const id = findOrCreateDirect(s, ctx.agent.id, HUMAN_ID, { createdBy: ctx.agent.id });
  return { id, moved: Boolean(chat) && chat !== id };
}

/** The agents named in `with` (ids or names), each an active agent of the chat other than me; an error text otherwise. */
function brought(ctx: ToolContext, conversationId: string, names: readonly string[]): string[] | string {
  const s = ctx.services;
  const agents = s.chats.members(conversationId).filter((member) => member.kind === 'agent' && member.leftAt === undefined && member.memberId !== ctx.agent.id)
    .map((member) => s.org.get(member.memberId)).filter((agent) => agent && agent.archivedAt === undefined).map((agent) => agent!);
  const out: string[] = [];
  for (const name of names) {
    const wanted = name.trim().toLowerCase();
    const agent = agents.find((one) => one.id.toLowerCase() === wanted || one.name.toLowerCase() === wanted);
    if (!agent) return `${name} is no agent of this chat besides me. with takes agents of the chat the call rings in.`;
    if (!out.includes(agent.id)) out.push(agent.id);
  }
  return out;
}

const callPerson = defineTool<{ why?: string; say?: string; with?: string[]; chatId?: string; to?: string; room?: string; devices?: 'auto' | string[]; alert?: 'sound' | 'display'; urgent?: boolean }>({
  name: 'chat.call',
  description: 'Call the person in our 1:1 with to (rings their chosen devices), or join an occupied group or room without ringing. An empty room returns Nobody is in the room now; an agent does not start it alone. Direct calls to colleagues are not available; use call.invite for agents in a running call.',
  inputSchema: {
    type: 'object',
    properties: {
      to: { type: 'string', minLength: 1, description: 'Person to ring in our 1:1.' },
      room: { type: 'string', minLength: 1, description: 'Conversation room to join without ringing; when empty, returns Nobody is in the room now.' },
      why: { type: 'string', minLength: 1, maxLength: WHY_MAX, description: 'Shows while it rings.' },
      say: { type: 'string', maxLength: SAY_MAX, description: 'My first sentence; default why.' },
      with: { type: 'array', items: { type: 'string' }, maxItems: WITH_MAX, description: 'Agents of the chat in the call from the start.' },
      chatId: { type: 'string', description: 'Default this chat when the person is in it, else my 1:1 with them.' },
      devices: { anyOf: [{ type: 'string', enum: ['auto'] }, { type: 'array', items: { type: 'string', maxLength: 120 }, minItems: 1, maxItems: 8 }], description: "'auto' (default): their phones and a PC they use now. Or device ids, names or numbers from devices.list – e.g. only the phone at night." },
      alert: { type: 'string', enum: ['sound', 'display'], description: "sound (default) rings; display shows the call without any sound or vibration. At night every ring is display only unless they allowed urgent phone rings." },
      urgent: { type: 'boolean', description: 'It cannot wait: passes the one-ring-per-30-min limit; at night a phone may sound if they allowed it.' },
    },
    additionalProperties: false,
  },
  category: 'think',
  needs: {},
  describe: (args, ctx) => internal(`Call the person: ${clip(String(args.why ?? ''), 80)}`, args.chatId ?? ctx.conversationId),
  async run(args, ctx) {
    if (args.to && args.room) return failure('Choose either to or room.');
    const target = args.room ?? (!args.to ? (args.chatId ?? ctx.conversationId) : undefined);
    if (target) {
      const chat = ctx.services.chats.get(target);
      if (!chat) return failure('Room not found.');
      if (args.room || !isDirect(chat)) {
        if (!chat.settings.room && !ctx.services.chats.members(target).some((m) => m.memberId === ctx.agent.id && m.leftAt === undefined)) return failure('I am not a member of this room.');
        const hub = callHub(ctx.services);
        const call = hub?.byChat(target);
        if (!call) return json({ ok: false, chatId: target, note: `Nobody is in ${chat.title || 'this room'} now.` });
        const refused = mayJoin(ctx.services, call, ctx.agent.id, `agent:${ctx.agent.id}`);
        if (refused) return failure(refused);
        hub!.setRole(call.callId, ctx.agent.id, 'in', `agent:${ctx.agent.id}`, args.why ?? 'Joining the room');
        return json({ ok: true, chatId: target, callId: call.callId, state: 'joined' });
      }
    }
    let direct: string | undefined;
    if (args.to) {
      const who = namedOne(ctx, args.to);
      if (typeof who !== 'string') return failure(who.refused);
      if (who !== HUMAN_ID && !isPersonId(who)) return failure('Call agents into a running call with call.invite.');
      if (who !== HUMAN_ID) return failure('Calling a colleague directly is not available yet.');
      direct = findOrCreateDirect(ctx.services, ctx.agent.id, who, { createdBy: ctx.agent.id });
    }
    const why = String(args.why ?? (args.to ? 'Call' : '')).replace(/\s+/g, ' ').trim();
    if (!why) return failure('why says what the call is about (1-200 characters).');
    const rings = ringsOf(ctx.services);
    if (!rings) return failure('Calls are not available in this runtime.');
    let conversationId: string;
    let moved = false;
    try { if (direct) conversationId = direct; else ({ id: conversationId, moved } = callChat(ctx, args.chatId)); } catch (error) { return failure((error as Error).message); }
    const agents = brought(ctx, conversationId, (args.with ?? []).slice(0, WITH_MAX));
    if (typeof agents === 'string') return failure(agents);
    const running = rings.current(conversationId);
    if (running) {
      const already: ChatCallResult = { callId: running.callId, state: 'already', ringing: [], skipped: [], note: running.state === 'ringing' ? RINGING_NOTE : ALREADY_NOTE };
      return json({ ok: true, ...already, chatId: conversationId });
    }
    const say = args.say?.replace(/\s+/g, ' ').trim();
    const devices = Array.isArray(args.devices) ? args.devices.map(String).filter((one) => one.trim()) : 'auto';
    const result = await ringPerson(ctx.services, rings, {
      conversationId, agentId: ctx.agent.id, why: why.slice(0, WHY_MAX), ...(say ? { say: say.slice(0, SAY_MAX) } : {}), agents,
      devices: Array.isArray(devices) && devices.length === 0 ? 'auto' : devices, alert: args.alert === 'display' ? 'display' : 'sound', urgent: args.urgent === true,
    });
    if (result.state === 'refused') return json({ ok: false, ...result, chatId: conversationId });
    const note = result.state === 'ringing' ? ringingNote(result.ringing) : result.note;
    return json({ ok: true, ...result, chatId: conversationId, ...(result.until ? { untilIso: iso(result.until) } : {}), note: moved ? `${note} ${MOVED_NOTE}` : note });
  },
});

export const callTools: ToolDef[] = [callPerson];

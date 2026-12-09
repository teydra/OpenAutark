// chat.call (B-081; calls v3, 08.12.2026 – every conversation has one voice room): `to` rings the person in my 1:1 with
// them on the devices RingPolicy picks (calls/live/ring-person.ts); `room` (or chatId / the run's chat when it is a group
// or a room) joins the call running there without ringing – one more leg, nobody leaves; nobody in it: a note, an agent
// does not start a room alone. A 1:1 chatId (or the run's 1:1) rings there like `to`.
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

type RingFeel = { volume?: number; vibrate?: boolean };

/** My note in the result: what happens now (an option, in my words). */
export const CALL_NOTE = `It rings for ${RING_MS / 1000} s on the devices in ringing. When they pick up, my live voice opens with my first sentence (say, else why) and carries the talk; their words reach me as their lines in this chat. If nobody picks up, it stops by itself. A decline ("Declined") or no answer ("Not answered") comes back to me as a turn, and when they are in a call my result says "Busy" – then I write in the chat or call again later.`;
/** Calls rebuilt: the ringing note names the devices and how loud ("Pixel (sound), Office PC (display only)"). */
export const ringingNote = (devices: readonly RingDevice[], feel: RingFeel = {}) => {
  const how = (one: RingDevice) => one.alert === 'sound' ? ['sound', ...(feel.volume !== undefined ? [`volume ${feel.volume}`] : []), ...(feel.vibrate === false ? ['no vibration'] : [])].join(', ') : 'display only';
  return `${CALL_NOTE} Ringing: ${devices.map((one) => `${one.name} (${how(one)})`).join(', ')}.`;
};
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

/** The agent's volume (rounded, kept in 0–100) and vibrate choice; what it left out stays out, so an older phone and a default ring behave as before. */
function ringFeel(args: { volume?: unknown; vibrate?: unknown }): RingFeel {
  const volume = typeof args.volume === 'number' && Number.isFinite(args.volume) ? Math.min(100, Math.max(0, Math.round(args.volume))) : undefined;
  return { ...(volume !== undefined ? { volume } : {}), ...(typeof args.vibrate === 'boolean' ? { vibrate: args.vibrate } : {}) };
}

const callPerson = defineTool<{ why?: string; say?: string; with?: string[]; chatId?: string; to?: string; room?: string; devices?: 'auto' | string[]; alert?: 'sound' | 'display'; volume?: number; vibrate?: boolean; urgent?: boolean }>({
  name: 'chat.call',
  description: 'Ring the person, or join a room\'s call. to: "human" (or their name) rings them in my 1:1 with them, on their devices for 45 s; my live voice opens with say, else why. room: a room\'s or group chat\'s id – I join the call running there without ringing anyone; when nobody is in it I get "Nobody is in … now" and no call starts. chatId names the chat the same way: a group or room joins, a 1:1 rings there. With none of them: this chat – a 1:1 rings, a group or room joins. to goes alone, without room or chatId. Agents I bring into a running call with call.invite; colleagues cannot be rung directly yet.',
  inputSchema: {
    type: 'object',
    properties: {
      to: { type: 'string', minLength: 1, description: '"human" or the person\'s name: ring them in my 1:1 with them.' },
      room: { type: 'string', minLength: 1, description: 'A room or group chat id: join its running call without ringing.' },
      why: { type: 'string', minLength: 1, maxLength: WHY_MAX, description: 'Shows while it rings (needed to ring, except with to).' },
      say: { type: 'string', maxLength: SAY_MAX, description: 'My first sentence; default why.' },
      with: { type: 'array', items: { type: 'string' }, maxItems: WITH_MAX, description: 'Agents of the chat in the call from the start.' },
      chatId: { type: 'string', description: 'A chat instead of this one: a group or room joins, a 1:1 rings there (my 1:1 with them when they are not in it).' },
      devices: { anyOf: [{ type: 'string', enum: ['auto'] }, { type: 'array', items: { type: 'string', maxLength: 120 }, minItems: 1, maxItems: 8 }], description: "'auto' (default): their phones and a PC they use now. Or device ids, names or numbers from devices.list – e.g. only the phone at night." },
      alert: { type: 'string', enum: ['sound', 'display'], description: "My choice for this call: sound rings (default); display only shows the call, with no sound and no vibration. The person's own 'Display only' setting for a device and the night quiet hours win over a sound ring (unless urgent and they allowed urgent phone rings)." },
      volume: { type: 'integer', minimum: 0, maximum: 100, description: "How loud a sound ring is, 0–100 of the phone's own ring volume (default 100; the phone's volume setting and silent mode still apply, and its system volume stays as it was). Gentle for a friendly call, high for something that matters." },
      vibrate: { type: 'boolean', description: "Whether a sound ring also vibrates the phone (default true). false: sound only." },
      urgent: { type: 'boolean', description: 'It cannot wait: at night a phone may sound if they allowed it.' },
    },
    additionalProperties: false,
  },
  category: 'think',
  needs: {},
  describe: (args, ctx) => internal(`Call the person: ${clip(String(args.why ?? ''), 80)}`, args.chatId ?? ctx.conversationId),
  async run(args, ctx) {
    if (args.to && (args.room || args.chatId)) return failure('to goes alone: ring with to, or join with room (or chatId).');
    if (args.room && args.chatId && args.room !== args.chatId) return failure('Name the room once: room or chatId.');
    // the place: a named room or chat, else the run's chat (a task's thread or none: my 1:1 with the person rings)
    const named = args.room ?? args.chatId;
    const target = args.to ? undefined : named ?? chatIfAny(ctx, undefined);
    const chat = target ? ctx.services.chats.get(target) : undefined;
    if (named && !chat) return failure('Room not found.');
    if (chat && target && (args.room || !isDirect(chat))) {
      // a group is its members' (a room adds me when I join – mayJoin); an outsider learns nothing of its call
      if (!chat.settings.room && !ctx.services.chats.members(target).some((m) => m.memberId === ctx.agent.id && m.leftAt === undefined)) return failure('I am not a member of this room.');
      const rings = ringsOf(ctx.services);
      const hub = callHub(ctx.services);
      const call = hub?.byChat(target);
      if (!call) {
        if (rings?.current(target)?.state === 'running') return failure('The call in this room runs on another PC; I can join it from there.');
        return json({ ok: false, chatId: target, note: `Nobody is in ${chat.title || 'this room'} now.` });
      }
      const refused = mayJoin(ctx.services, call, ctx.agent.id, `agent:${ctx.agent.id}`); // members only; a room adds me
      if (refused) return failure(refused);
      hub!.setRole(call.callId, ctx.agent.id, 'in', `agent:${ctx.agent.id}`, args.why ?? 'Joining the room');
      return json({ ok: true, chatId: target, callId: call.callId, state: 'joined' });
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
    const feel = ringFeel(args);
    const result = await ringPerson(ctx.services, rings, {
      conversationId, agentId: ctx.agent.id, why: why.slice(0, WHY_MAX), ...(say ? { say: say.slice(0, SAY_MAX) } : {}), agents,
      devices: Array.isArray(devices) && devices.length === 0 ? 'auto' : devices, alert: args.alert === 'display' ? 'display' : 'sound', ...feel, urgent: args.urgent === true,
    });
    if (result.state === 'refused') return json({ ok: false, ...result, chatId: conversationId });
    const note = result.state === 'ringing' ? ringingNote(result.ringing, feel) : result.note;
    return json({ ok: true, ...result, chatId: conversationId, ...(result.until ? { untilIso: iso(result.until) } : {}), note: moved ? `${note} ${MOVED_NOTE}` : note });
  },
});

export const callTools: ToolDef[] = [callPerson];

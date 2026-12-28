// Owns: call.ring (until 19.12.2026 chat.call), its private chat and explicit room join. Never: the media leg.
// One person, one direct chat, only their chosen devices. A room is an explicit, silent join.
import { namedOne, scopeRefusal } from './chat-joins.ts';
import { ceoMeant } from './chat-rooms.ts';
import { ownChats } from '../../chat/own-pair.ts';
import { mayJoin } from '../../calls/live/calls-chat.ts';
import { callHub } from '../../calls/live/hub-of.ts';
import { isPersonId } from '../../../shared/model/people.ts';
import { HUMAN_ID } from '../../../shared/ids.ts';
import { RING_MS } from '../../../shared/model/call.ts';
import type { ChatCallResult, RingDevice } from '../../../shared/model/call-live.ts';
import { ringPerson } from '../../calls/live/ring-person.ts';
import { findDirect, findOrCreateDirect } from '../../chat/direct.ts';
import { ringsOf } from '../../calls/wiring.ts';
import type { ToolDef } from '../types.ts';
import { failure, json } from '../types.ts';
import { clip, defineTool, internal, iso } from './util.ts';
import { isPrivatePhoneCall } from '../../../shared/text/chat-names.ts';

const WHY_MAX = 200;
const SAY_MAX = 600;

type RingFeel = { volume?: number; vibrate?: boolean };

/** My note in the result: what happens now (an option, in my words). */
export const CALL_NOTE = `It rings for ${RING_MS / 1000} s on the devices in ringing. When they pick up, my live voice opens with my first sentence (say, else why) and carries the talk; their words reach me as their lines in this chat. If nobody picks up, it stops by itself. A decline ("Declined") or no answer ("Not answered") starts a new turn for me. I can write instead.`;
/** Calls rebuilt: the ringing note names the devices and how loud ("Pixel (sound), Office PC (display only)"). */
export const ringingNote = (devices: readonly RingDevice[], feel: RingFeel = {}) => {
  const how = (one: RingDevice) => one.alert === 'sound' ? ['sound', ...(feel.volume !== undefined ? [`volume ${feel.volume}`] : []), ...(feel.vibrate === false ? ['no vibration'] : [])].join(', ') : 'display only';
  return `${CALL_NOTE} Ringing: ${devices.map((one) => `${one.name} (${how(one)})`).join(', ')}.`;
};
export const RINGING_NOTE = 'My call already rings in this chat; when they pick up, my live voice opens with my first sentence. What I send there now they read in the chat.';
export const ALREADY_NOTE = 'A call already runs in this chat: what I send there is read aloud to them.';

/** The agent's volume (rounded, kept in 0–100) and vibrate choice; what it left out stays out, so an older phone and a default ring behave as before. */
function ringFeel(args: { volume?: unknown; vibrate?: unknown }): RingFeel {
  const volume = typeof args.volume === 'number' && Number.isFinite(args.volume) ? Math.min(100, Math.max(0, Math.round(args.volume))) : undefined;
  return { ...(volume !== undefined ? { volume } : {}), ...(typeof args.vibrate === 'boolean' ? { vibrate: args.vibrate } : {}) };
}

const callPerson = defineTool<{ why?: string; say?: string; to?: string | number; room?: string; callId?: string; devices?: 'all' | (string | number)[]; alert?: 'sound' | 'display'; volume?: number; vibrate?: boolean }>({
  name: 'call.ring',
  replaces: { 'chat.call': true },
  description: 'Rings a person and talks with them in our 1:1, which it opens if needed. It respects when and where they asked not to be called. With room alone I join a call that is already running, without ringing anyone.',
  inputSchema: {
    type: 'object',
    properties: {
      to: { type: ['string', 'integer'], minLength: 1, description: 'A person by name, id or user number; "human" is the owner.' },
      room: { type: 'string', minLength: 1, description: "A running call's chat id, to join it instead of ringing." },
      callId: { type: 'string', minLength: 1, maxLength: 128, description: 'With room: join only this running call, not another call in the same room.' },
      why: { type: 'string', minLength: 1, maxLength: WHY_MAX, description: 'Shown on their incoming-call screen.' },
      say: { type: 'string', maxLength: SAY_MAX, description: 'My first sentence; default why.' },
      devices: { anyOf: [{ type: 'string', enum: ['all'] }, { type: 'array', items: { type: ['string', 'integer'] }, minItems: 1 }], description: '"all" (default), or their devices by number, name or id (devices.list).' },
      alert: { type: 'string', enum: ['sound', 'display'], description: 'Ring (default) or only show.' },
      volume: { type: 'integer', minimum: 0, maximum: 100, description: "How loud it rings, in percent of the phone's own ring volume (default 100): gentle for a friendly call, high for what matters. Silent mode still applies, and the phone's volume stays as it was." },
      vibrate: { type: 'boolean', description: 'false: sound only.' },
    },
    additionalProperties: false,
  },
  category: 'think',
  needs: {},
  describe: (args, ctx) => internal(`Call the person: ${clip(String(args.why ?? ''), 80)}`, args.room ?? ctx.conversationId),
  async run(args, ctx) {
    if (args.callId !== undefined && !args.room) return failure('Use callId only with room.');
    if (args.room) {
      if (args.to || args.devices) return failure('Use room to join, or to and devices to ring.');
      const target = args.room;
      const chat = ctx.services.chats.get(target);
      if (!chat) return failure('Room not found.');
      if (isPrivatePhoneCall(chat.settings)) return failure("This is a private phone call's meeting: no call is opened or joined in it.");
      // a group is its members' (a room adds me when I join – mayJoin); an outsider learns nothing of its call
      if (!chat.settings.room && !ctx.services.chats.members(target).some((m) => m.memberId === ctx.agent.id && m.leftAt === undefined)) return failure('I am not a member of this room.');
      const rings = ringsOf(ctx.services);
      const hub = callHub(ctx.services);
      const call = hub?.byChat(target);
      if (args.callId !== undefined && (!call || call.callId !== args.callId || call.state !== 'running')) return failure('That call is not running here.');
      if (!call) {
        if (rings?.current(target)?.state === 'running') return failure('The call in this room runs on another PC; I can join it from there.');
        return json({ ok: false, chatId: target, note: `Nobody is in ${chat.title || 'this room'} now.` });
      }
      const refused = mayJoin(ctx.services, call, ctx.agent.id, `agent:${ctx.agent.id}`); // members only; a room adds me
      if (refused) return failure(refused);
      hub!.setRole(call.callId, ctx.agent.id, 'in', `agent:${ctx.agent.id}`, args.why ?? 'Joining the room');
      return json({ ok: true, chatId: target, callId: call.callId, state: 'joined' });
    }
    const raw = String(args.to ?? '').trim();
    if (!raw) return failure('Name one user with to, or join a running call with room.');
    const user = /^\d+$/.test(raw) ? ctx.services.numbers?.user(Number(raw)) : undefined;
    if (user && (user.kind !== 'human' || user.status !== 'active')) return failure('Choose an active person.');
    const local = ctx.services.numbers?.self?.()?.user;
    const own = ownChats(ctx.services);
    const numbered = user && own?.several && own.isCeo(user.ref) ? user : undefined; // with several CEOs a number says which one
    if (!numbered && user?.ref === HUMAN_ID && local && user.n !== local) return failure('Call the company owner from a company PC.');
    const who = user && user.n === local ? HUMAN_ID : user?.ref ?? namedOne(ctx, raw);
    if (typeof who !== 'string') return failure(who.refused);
    if (who !== HUMAN_ID && !isPersonId(who)) return failure('Call agents into a running call with call.invite.');
    const why = String(args.why ?? '').replace(/\s+/g, ' ').trim();
    if (!why) return failure('why says what the call is about (1-200 characters).');
    const rings = ringsOf(ctx.services);
    if (!rings) return failure('Calls are not available in this runtime.');
    const devices = args.devices ?? 'all';
    if (devices !== 'all' && (!Array.isArray(devices) || !devices.length)) return failure('Choose all or one or more devices.');
    // The ring stands in that CEO's own 1:1 (both CEOs' rows say `human`), else in one that names them by their record, from before.
    const ceo = numbered?.ref ?? ceoMeant(ctx, who, user ? HUMAN_ID : raw);
    const person = ceo === undefined ? who : HUMAN_ID;
    const away = ceo === undefined || ceo === own?.me ? undefined : ctx.services.numbers?.userOf(ceo)?.n;
    let conversationId = findDirect(ctx.services, ctx.agent.id, person, true, ceo)
      ?? (ceo !== undefined && isPersonId(ceo) ? findDirect(ctx.services, ctx.agent.id, ceo, true) : undefined);
    if (!conversationId) {
      const refused = scopeRefusal(ctx, [], [ctx.agent.id, who]);
      if (refused) return failure(refused);
      try { conversationId = findOrCreateDirect(ctx.services, ctx.agent.id, person, { createdBy: ctx.agent.id, pairOnly: true, whose: ceo }); }
      catch (error) { return failure((error as Error).message); }
    }
    const running = rings.current(conversationId);
    if (running) {
      const already: ChatCallResult = { callId: running.callId, state: 'already', ringing: [], skipped: [], note: running.state === 'ringing' ? RINGING_NOTE : ALREADY_NOTE };
      return json({ ok: true, ...already, chatId: conversationId });
    }
    const say = args.say?.replace(/\s+/g, ' ').trim();
    const feel = ringFeel(args);
    const result = await ringPerson(ctx.services, rings, {
      conversationId, agentId: ctx.agent.id, why: why.slice(0, WHY_MAX), ...(say ? { say: say.slice(0, SAY_MAX) } : {}), person, ...(away !== undefined ? { ceo: away } : {}),
      devices: devices === 'all' ? 'all' : devices.map(String), alert: args.alert === 'display' ? 'display' : 'sound', ...feel,
    });
    if (result.state === 'refused') return json({ ok: false, ...result, chatId: conversationId });
    const note = result.state === 'ringing' ? ringingNote(result.ringing, feel) : result.note;
    return json({ ok: true, ...result, chatId: conversationId, ...(result.until ? { untilIso: iso(result.until) } : {}), note });
  },
});

export const callTools: ToolDef[] = [callPerson];

// call.invite (Calls rebuilt, DESIGN 07.12.2026 §2.6, §3.2; owner 07.12.2026: "While a call runs it can ring others,
// write directly, and pull other AIs into the call with the user"): I am in a call and bring another agent in – it is
// `in` from now on (the call's one voice speaks for it too and says who brought it and why) – or ring a person into it.
// An agent that is not in the call and calls this on itself knocks: a chip in the call, the voice asks the person, and
// "ja" lets it in. People are rung like call.ring rings the person (RingPolicy); colleagues of the call's chat get a push
// to their devices and see Join (Team-Call). Who may come in is one rule (calls-chat.ts mayJoin): a call is as private
// as its chat. A person is named by id or name the way chat.open names them (chat-joins.ts namedOne): two of one name
// are refused with who matched, never picked.
// Registered in tools/builtin/index.ts; found through tools.find.
// Owns: the arguments and whom they name. Never: the roles' state (the hub) or how a ring is delivered.

import { HUMAN_ID } from '../../../shared/ids.ts';
import { inMeeting, isRestricted } from '../../../shared/model/meeting.ts';
import { isHumanActor, isPersonId } from '../../../shared/model/people.ts';
import type { CallInviteResult, CallLiveHub, CallLiveState } from '../../../shared/model/call-live.ts';
import { activeAgents, mayJoin } from '../../calls/live/calls-chat.ts';
import { firstCeoSeated, ownChats, type OwnChats } from '../../chat/own-pair.ts';
import { otherIn } from '../../calls/live/call-people.ts';
import { callHub } from '../../calls/live/hub-of.ts';
import { ringColleague, ringPerson } from '../../calls/live/ring-person.ts';
import { ringsOf } from '../../calls/wiring.ts';
import type { ToolContext, ToolDef } from '../types.ts';
import { ceoAlias, namedOne } from './chat-joins.ts';
import { ceoMeant } from './chat-rooms.ts';
import { failure, json } from '../types.ts';
import { clip, defineTool, internal } from './util.ts';

const WHY_MAX = 200;
const AGENTS_MAX = 5;

/** The call I mean: the one named, else the call in this run's chat, else the person's call I am part of. */
export function myCall(hub: CallLiveHub, ctx: Pick<ToolContext, 'conversationId' | 'agent'>, named: string | undefined): CallLiveState | undefined {
  if (named) return hub.state(named) ?? hub.byChat(named); // a call by its own id or its chat's
  const here = ctx.conversationId ? hub.byChat(ctx.conversationId) : undefined;
  if (here) return here;
  const person = hub.personCall();
  return person && person.agents.some((agent) => agent.agentId === ctx.agent.id && agent.role !== 'out') ? person : undefined;
}

/** Why a CEO is not rung into the chat the call runs in. */
const NO_SEAT = {
  restricted: 'not invited to this meeting – invite them to the meeting first',
  none: "not a person in this call's chat – add them to the chat first",
  others: "this call runs in someone else's own chat, which stays between those two – for a call together, start one in a group they are in",
  shared: 'this chat has one seat for every CEO and does not say that they are in it – add the other CEO by name first, or from a 1:1 start a call in a group with them',
} as const;

/** Whether the CEO `ref` has a seat in the call's chat: their own chat, a seat by their record, or for this PC's CEO the shared `human` one. */
function ceoSeat(ctx: ToolContext, chatId: string, own: OwnChats | undefined, ref: string | undefined): 'here' | keyof typeof NO_SEAT | undefined {
  const chat = ctx.services.chats.get(chatId);
  // In a restricted meeting own.inChat names the human seat, not the only CEO allowed in.
  // Even an unnamed local person needs an invitation here.
  if (chat && isRestricted(chat.settings)) {
    return inMeeting(ref ?? own?.me ?? HUMAN_ID, chat.settings, ctx.services.chats.members(chatId)) ? 'here' : 'restricted';
  }
  if (!own || ref === undefined) return undefined;
  const whose = own.inChat(chatId);
  if (whose !== undefined) return whose === ref ? 'here' : 'others';
  if (!chat || !own.isCeo(ref)) return 'none';
  const members = ctx.services.chats.members(chatId).filter((member) => member.leftAt === undefined && member.kind !== 'external');
  const present = (id: string) => members.some((member) => member.kind === 'human' && member.memberId === id);
  // A 1:1 of two agents is nobody's own, and nobody can be added to it: this PC's CEO comes in as with "human".
  if (ref === own.me && chat.settings.direct && !members.some((member) => member.kind === 'human')) return 'here';
  if (ref !== HUMAN_ID && present(ref)) return 'here';
  if (!present(HUMAN_ID)) return 'none';
  // A pair nobody is known to own is every CEO's; a topic that grew into a group may still mark its seat for another CEO.
  if (ref === own.me) return members.length <= 2 || !chat.settings.ownOf || chat.settings.ownOf === ref ? 'here' : 'none';
  if (ref !== HUMAN_ID) return 'none';
  return firstCeoSeated(own, chat, members) ? 'here' : 'shared';
}

const invite = defineTool<{ call?: string; agents?: string[]; people?: string[]; why: string; devices?: 'auto' | string[]; alert?: 'sound' | 'display' }>({
  name: 'call.invite',
  oldFields: { callId: 'call' },
  description: 'Brings agents or people into the call I am in. My voice says who comes and why. When I am not in the call myself and name nobody, I knock, and the person lets me in or not.',
  inputSchema: {
    type: 'object',
    properties: {
      call: { type: 'string', maxLength: 64, description: 'Default the call in this chat, else the one I am part of.' },
      agents: { type: 'array', items: { type: 'string', maxLength: 120 }, maxItems: AGENTS_MAX, description: 'Agents to bring in, by id or name.' },
      people: { type: 'array', items: { type: 'string', maxLength: 120 }, maxItems: 5, description: 'People to ring into the call: "human" or a colleague of the call\'s chat, by id or name.' },
      why: { type: 'string', minLength: 1, maxLength: WHY_MAX, description: 'Said in the call and shown beside the new face.' },
      devices: { anyOf: [{ type: 'string', enum: ['auto'] }, { type: 'array', items: { type: 'string', maxLength: 120 }, maxItems: 8 }], description: 'For people: "auto", or devices by number, name or id.' },
      alert: { type: 'string', enum: ['sound', 'display'], description: 'For people: ring (default) or only show.' },
    },
    required: ['why'], additionalProperties: false,
  },
  category: 'think',
  needs: {},
  describe: (args) => internal(`Bring into the call: ${clip([...(args.agents ?? []), ...(args.people ?? [])].join(', ') || 'me', 80)}`, args.call),
  async run(args, ctx) {
    const why = String(args.why ?? '').replace(/\s+/g, ' ').trim().slice(0, WHY_MAX);
    if (!why) return failure('why says why they should join (1-200 characters).');
    const hub = callHub(ctx.services);
    if (!hub) return failure('Live calls are not available in this runtime.');
    const call = myCall(hub, ctx, args.call);
    if (!call) return failure(args.call ? `No running call ${args.call}.` : 'No call runs that I am part of. To ring the person: call.ring.');
    const me = ctx.agent.id;
    const result: CallInviteResult = { added: [], knocked: [], ringing: [], refused: [] };
    const mine = call.agents.find((agent) => agent.agentId === me);
    if (mine?.role !== 'in') {
      // not in the call: I knock (whatever I named – only an agent in the call brings others)
      const closed = mayJoin(ctx.services, call, me, `agent:${me}`, 'knocking');
      if (closed) return failure(`I cannot come into this call: ${closed}. I write in the chat instead.`);
      hub.setRole(call.callId, me, 'knocking', `agent:${me}`, why);
      result.knocked.push(ctx.agent.name);
      return json({ ok: true, ...result, note: 'I knock: the person sees my name and why, and my voice asks them. When they let me in, the call reaches me as my live call section.' });
    }
    const agents = activeAgents(ctx.services);
    for (const wanted of (args.agents ?? []).slice(0, AGENTS_MAX)) {
      const key = wanted.trim().toLowerCase();
      const agent = agents.find((one) => one.id.toLowerCase() === key || one.name.toLowerCase() === key);
      if (!agent) { result.refused.push({ name: wanted, why: 'no active agent by this id or name' }); continue; }
      if (agent.id === me) continue;
      const role = call.agents.find((one) => one.agentId === agent.id)?.role;
      if (role === 'in') { result.refused.push({ name: agent.name, why: 'already in the call' }); continue; }
      const closed = mayJoin(ctx.services, call, agent.id, `agent:${me}`);
      if (closed) { result.refused.push({ name: agent.name, why: closed }); continue; }
      hub.setRole(call.callId, agent.id, 'in', `agent:${me}`, why);
      result.added.push(agent.name);
    }
    const rings = ringsOf(ctx.services), own = ownChats(ctx.services);
    for (const wanted of (args.people ?? []).slice(0, 5)) {
      // a person by id or by name, as chat.open names them (chat-joins.ts namedOne): an agent knows the name, not the per_… id
      const key = wanted.trim().toLowerCase();
      const said = key === 'the person' || key === 'person' ? HUMAN_ID : wanted;
      const id = namedOne(ctx, said);
      if (typeof id !== 'string') { result.refused.push({ name: wanted, why: id.refused }); continue; }
      if (!isHumanActor(id)) { result.refused.push({ name: wanted, why: 'an agent, not a person – name it under agents' }); continue; }
      // With several CEOs `human` is the one whose own chat I am in, else the one whose own chat the call runs in, else this PC's.
      const ceo = ceoMeant(ctx, id, said) ?? (id === HUMAN_ID ? own?.inChat(call.conversationId) : undefined);
      const away = ceo !== undefined && ceo !== own?.me ? ceo : undefined;
      const seat = ceo !== undefined || id === HUMAN_ID ? ceoSeat(ctx, call.conversationId, own, ceo) : undefined;
      // Outside restricted meetings and private pairs, "human" for this PC's CEO still rings them without a seat.
      if (seat === 'restricted' || seat === 'others' || seat === 'shared' || (seat === 'none' && away === undefined && !ceoAlias(said))) {
        result.refused.push({ name: wanted, why: NO_SEAT[seat] });
        continue;
      }
      if (away === undefined ? ceo !== undefined || !isPersonId(id) : seat === 'here') {
        const other = away === undefined ? undefined : ctx.services.numbers?.userOf(away);
        if (away !== undefined && !other) { result.refused.push({ name: wanted, why: 'no user number for this CEO' }); continue; }
        // In the call's people `human` is this PC's CEO; the other one is known by their user number (call-people.ts).
        if (other ? otherIn(call.people, other) : call.people.some((person) => person.state === 'in' && person.id === HUMAN_ID)) { result.refused.push({ name: wanted, why: 'already in the call' }); continue; }
        if (!rings) { result.refused.push({ name: wanted, why: 'calls are not available in this runtime' }); continue; }
        const user = other?.n;
        const rung = await ringPerson(ctx.services, rings, {
          ...(user !== undefined ? { person: HUMAN_ID, ceo: user } : {}),
          conversationId: call.conversationId, agentId: me, why, devices: Array.isArray(args.devices) && args.devices.length ? args.devices : 'auto', alert: args.alert === 'display' ? 'display' : 'sound',
        });
        if (rung.state === 'refused') result.refused.push({ name: wanted, why: rung.note });
        else result.ringing.push({ person: away ?? HUMAN_ID, devices: rung.ringing.map((one) => one.name) });
        continue;
      }
      const rang = await ringColleague(ctx.services, hub.state(call.callId) ?? call, me, away ?? id, why, { alert: args.alert === 'display' ? 'display' : 'sound' });
      if ('why' in rang) result.refused.push({ name: wanted, why: rang.why });
      else result.ringing.push({ person: rang.person, devices: rang.devices });
    }
    return json({ ok: true, ...result });
  },
});

export const callInviteTools: ToolDef[] = [invite];

// call.invite (Calls rebuilt, DESIGN 07.12.2026 §2.6, §3.2; owner 07.12.2026: "While a call runs it can ring others,
// write directly, and pull other AIs into the call with the user"): I am in a call and bring another agent in – it is
// `in` from now on (the call's one voice speaks for it too and says who brought it and why) – or ring a person into it.
// An agent that is not in the call and calls this on itself knocks: a chip in the call, the voice asks the person, and
// "ja" lets it in. People are rung like chat.call rings the person (RingPolicy); colleagues of the call's chat get a push
// to their devices and see Join (Team-Call). Who may come in is one rule (calls-chat.ts mayJoin): a call is as private
// as its chat. A person is named by id or name the way chat.direct names them (chat-joins.ts namedOne): two of one name
// are refused with who matched, never picked.
// Registered in tools/builtin/index.ts; found through tools.find.
// Owns: the arguments and whom they name. Never: the roles' state (the hub) or how a ring is delivered.

import { HUMAN_ID } from '../../../shared/ids.ts';
import { isHumanActor, isPersonId } from '../../../shared/model/people.ts';
import type { CallInviteResult, CallLiveHub, CallLiveState } from '../../../shared/model/call-live.ts';
import { activeAgents, mayJoin } from '../../calls/live/calls-chat.ts';
import { callHub } from '../../calls/live/hub-of.ts';
import { ringColleague, ringPerson } from '../../calls/live/ring-person.ts';
import { ringsOf } from '../../calls/wiring.ts';
import type { ToolContext, ToolDef } from '../types.ts';
import { namedOne } from './chat-joins.ts';
import { failure, json } from '../types.ts';
import { clip, defineTool, internal } from './util.ts';

const WHY_MAX = 200;
const AGENTS_MAX = 5;

/** The call I mean: the one named, else the call in this run's chat, else the person's call I am part of. */
export function myCall(hub: CallLiveHub, ctx: Pick<ToolContext, 'conversationId' | 'agent'>, callId: string | undefined): CallLiveState | undefined {
  if (callId) return hub.state(callId);
  const here = ctx.conversationId ? hub.byChat(ctx.conversationId) : undefined;
  if (here) return here;
  const person = hub.personCall();
  return person && person.agents.some((agent) => agent.agentId === ctx.agent.id && agent.role !== 'out') ? person : undefined;
}

const invite = defineTool<{ callId?: string; agents?: string[]; people?: string[]; why: string; devices?: 'auto' | string[]; alert?: 'sound' | 'display' }>({
  name: 'call.invite',
  description: 'Brings agents into the call I am in (my voice says who and why), or rings a person into it. Not in the call myself: I knock, and the person lets me in or not.',
  inputSchema: {
    type: 'object',
    properties: {
      callId: { type: 'string', maxLength: 64, description: 'Default: the call in this chat, else the call I am part of.' },
      agents: { type: 'array', items: { type: 'string', maxLength: 120 }, maxItems: AGENTS_MAX, description: 'Agents to bring in, by id or name. Leave out to knock myself.' },
      people: { type: 'array', items: { type: 'string', maxLength: 120 }, maxItems: 5, description: "People to ring into the call: 'human' (the person) or a colleague of the call's chat, by id or name." },
      why: { type: 'string', minLength: 1, maxLength: WHY_MAX, description: 'Said in the call and shown beside the new face.' },
      devices: { anyOf: [{ type: 'string', enum: ['auto'] }, { type: 'array', items: { type: 'string', maxLength: 120 }, maxItems: 8 }], description: "For the person: 'auto' or device ids, names or numbers (devices.list)." },
      alert: { type: 'string', enum: ['sound', 'display'], description: 'For people: sound (default) or display only. At night it is display only.' },
    },
    required: ['why'], additionalProperties: false,
  },
  category: 'think',
  needs: {},
  describe: (args) => internal(`Bring into the call: ${clip([...(args.agents ?? []), ...(args.people ?? [])].join(', ') || 'me', 80)}`, args.callId),
  async run(args, ctx) {
    const why = String(args.why ?? '').replace(/\s+/g, ' ').trim().slice(0, WHY_MAX);
    if (!why) return failure('why says why they should join (1-200 characters).');
    const hub = callHub(ctx.services);
    if (!hub) return failure('Live calls are not available in this runtime.');
    const call = myCall(hub, ctx, args.callId);
    if (!call) return failure(args.callId ? `No running call ${args.callId}.` : 'No call runs that I am part of. To ring the person: chat.call.');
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
    const rings = ringsOf(ctx.services);
    for (const wanted of (args.people ?? []).slice(0, 5)) {
      // a person by id or by name, as chat.direct names them (chat-joins.ts namedOne): an agent knows the name, not the per_… id
      const key = wanted.trim().toLowerCase();
      const id = key === 'the person' || key === 'person' ? HUMAN_ID : namedOne(ctx, wanted);
      if (typeof id !== 'string') { result.refused.push({ name: wanted, why: id.refused }); continue; }
      if (!isHumanActor(id)) { result.refused.push({ name: wanted, why: 'an agent, not a person – name it under agents' }); continue; }
      if (!isPersonId(id)) {
        if (call.people.some((person) => person.id === HUMAN_ID && person.state === 'in')) { result.refused.push({ name: wanted, why: 'already in the call' }); continue; }
        if (!rings) { result.refused.push({ name: wanted, why: 'calls are not available in this runtime' }); continue; }
        const rung = await ringPerson(ctx.services, rings, {
          conversationId: call.conversationId, agentId: me, why, devices: Array.isArray(args.devices) && args.devices.length ? args.devices : 'auto', alert: args.alert === 'display' ? 'display' : 'sound', urgent: false,
        });
        if (rung.state === 'refused') result.refused.push({ name: wanted, why: rung.note });
        else result.ringing.push({ person: HUMAN_ID, devices: rung.ringing.map((one) => one.name) });
        continue;
      }
      const rang = await ringColleague(ctx.services, hub.state(call.callId) ?? call, me, id, why, { alert: args.alert === 'display' ? 'display' : 'sound' });
      if ('why' in rang) result.refused.push({ name: wanted, why: rang.why });
      else result.ringing.push({ person: rang.person, devices: rang.devices });
    }
    return json({ ok: true, ...result });
  },
});

export const callInviteTools: ToolDef[] = [invite];

// Calls rebuilt (workspace DESIGN.md 07.12.2026 §2.4, §2.6, §2.2, §6, package P3): the RPC methods of who is in a call and
// who rings – shapes in shared/model/call-live.ts. Registered from handlers/index.ts.
//   calls.role – the person's tap on a face: bring a listening agent in, send one to the background, remove it, let a
//     knocking agent in ('in') or not ('out'); by 'person'.
//   calls.floorTap – the person's "Let speak" (grant) or "Not now" (dismiss) on an agent in the call floor's queue
//     (calls/floor, Meetings with AIs F2); only while the call has a floor. Let speak asks mayJoin as a tap to bring in;
//     Not now on the agent the floor already brought in (next) also sends it back to the background.
//   calls.invite – the person's "+ Add": agents in (by 'person'), colleagues of the call's chat rung into it.
//     Both ways in ask calls-chat.ts mayJoin: the person's tap adds a group's missing member first; a 1:1 stays two.
//   calls.recent – the Calls page: the newest call rows of every chat but another CEO's own, with who was in and the end verdict; since 3.1.91
//     also each call's item (its row id), its ring and the devices in it – fields added in place, the name kept, so a phone
//     that talks to an older PC still gets its list (a renamed method would answer 'Unknown method' there).
//   calls.clear – the person takes one chat's calls, or all, out of that list (calls/cleared.ts, 1.1.33): theirs alone, on all
//     their devices; a running or ringing call stays, and the calls, the chats and what was said are untouched.
// The person's own devices only (this PC's window and their paired devices – callDevice), as every calls.* method.
// Owns: those methods' params and scope. Never: the Gate's or the ring policy's logic (runtime/calls/live).

import { WorkforceError } from '../../../shared/errors.ts';
import { callDeviceNames, callRecord, callState } from '../../../shared/model/call.ts';
import type { CallInviteResult, RecentCall } from '../../../shared/model/call-live.ts';
import { thisPc } from '../../calls/call-row.ts';
import { clearCalls, listedCallIds } from '../../calls/cleared.ts';
import { activeAgents, mayJoin } from '../../calls/live/calls-chat.ts';
import { callAgents } from '../../calls/live/agent-call.ts';
import { callHub } from '../../calls/live/hub-of.ts';
import { floorOf } from '../../calls/live/live-wiring.ts';
import { ringColleague } from '../../calls/live/ring-person.ts';
import { callLogOf } from '../../calls/wiring.ts';
import { links } from '../../devices/sync/home.ts';
import { actorOf } from '../actor.ts';
import { mayCall } from '../ring-device.ts';
import { bad, input, oneOf, optNum, optStrings, optText, text } from '../params.ts';
import type { HandlerContext, HandlerTable } from '../table.ts';
import { callDevice } from './calls.ts';

const RECENT_MAX = 100;

const quiet = <T>(read: () => T, fallback: T): T => { try { return read(); } catch { return fallback; } };

function hubOf(ctx: Pick<HandlerContext, 'services'>) {
  const hub = callHub(ctx.services);
  if (!hub) throw new WorkforceError('unavailable', 'Live calls are not available in this runtime.');
  return hub;
}

/** The running call `callId`. One in another CEO's own chat is refused here as everywhere, before its state or its PC is named (rpc/ring-device.ts). */
function running(ctx: HandlerContext, callId: string) {
  const state = hubOf(ctx).state(callId);
  const chat = state?.conversationId ?? callLogOf(ctx.services)?.chatOf?.(callId);
  if (chat !== undefined) mayCall(ctx, chat);
  if (state) return state;
  const pc = holderPc(ctx.services, callId);
  if (pc) throw new WorkforceError('conflict', `This call runs on ${pc}. Only a device connected to ${pc} can change this.`, { details: { callId } });
  throw new WorkforceError('not_found', 'This call is not running.', { details: { callId } });
}

/** 2.1.217: the name of the other PC that holds this running call: its live state (roles, floor) is only there. A phone's page can be on this one by then. */
export function holderPc(s: HandlerContext['services'], callId: string): string | undefined {
  const log = callLogOf(s), chat = log?.chatOf?.(callId), record = log && chat !== undefined ? log.record(chat, callId) : undefined;
  if (!record?.pc || record.pc === thisPc(s) || callState(record, s.clock.now()) !== 'running') return undefined;
  return quiet(() => links(s.db).find((one) => one.record.id === record.pc)?.record.name.trim().slice(0, 40), undefined) || 'another PC';
}

/** The newest call rows (any chat but those `without`), newest first – what the Calls page lists, without what the person took out. */
export function recentCalls(services: HandlerContext['services'], limit: number, without?: readonly string[]): RecentCall[] {
  const now = services.clock.now();
  const out: RecentCall[] = [];
  for (const id of quiet(() => listedCallIds(services, limit, without), [])) {
    const message = quiet(() => services.chats.message(id), undefined);
    const record = message ? callRecord(message) : undefined;
    if (!message || !record) continue;
    const names = (record.agents ?? []).map((agentId) => quiet(() => services.org.get(agentId)?.name, undefined) ?? agentId);
    const verdicts = record.summary?.verdicts;
    const outcome = verdicts ? Object.entries(verdicts).map(([name, verdict]) => `${name}: ${verdict}`).join(' · ').slice(0, 200) : undefined;
    const state = callState(record, now);
    const ring = record.ring;
    out.push({
      callId: record.id, conversationId: message.conversationId, title: quiet(() => services.chats.get(message.conversationId)?.title, undefined) ?? '',
      startedAt: record.startedAt, ...(record.endedAt !== undefined ? { endedAt: record.endedAt } : {}), ...(record.lost ? { lost: record.lost } : {}), state,
      agents: record.summary?.in.length ? record.summary.in : names, ...(outcome ? { outcome } : {}),
      // 3.1.91: the Calls page – the call's item to open, how it rang, who is in it now (older clients read none of these)
      itemId: message.id,
      ...(ring ? { ring: { until: ring.until, ...(ring.answeredAt !== undefined ? { answeredAt: ring.answeredAt } : {}), ...(ring.declined ? { declined: ring.declined } : {}) } } : {}),
      ...(state === 'running' ? { devices: callDeviceNames(record) } : {}),
    });
  }
  return out;
}

export function register(table: HandlerTable): void {
  table.add('calls.role', { agent: 'open', params: {
    type: 'object',
    description: 'The person\'s tap on an agent in a call: in (bring in, let a knocking agent in), listening (to the background) or out (remove, or not let in).',
    properties: { callId: { type: ['string', 'null'], maxLength: 64 }, agentId: { type: ['string', 'null'], maxLength: 128 }, role: { type: 'string', enum: ['in', 'listening', 'out', null] } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    callDevice(ctx);
    const callId = text(o, 'callId', { max: 64 });
    const agentId = text(o, 'agentId', { max: 128 });
    const role = oneOf(o, 'role', ['in', 'listening', 'out'] as const);
    const state = running(ctx, callId);
    const known = state.agents.some((agent) => agent.agentId === agentId) || activeAgents(ctx.services).some((agent) => agent.id === agentId);
    if (!known) throw new WorkforceError('not_found', 'No such agent.', { details: { agentId } });
    const closed = role === 'out' ? undefined : mayJoin(ctx.services, state, agentId, 'person', role);
    if (closed) throw new WorkforceError('conflict', `This agent cannot come in: ${closed}.`, { details: { agentId } });
    const before = state.agents.find((agent) => agent.agentId === agentId)?.role;
    const now = hubOf(ctx).setRole(callId, agentId, role, 'person');
    if (role === 'in' && before !== 'in' && before !== 'knocking') callAgents(ctx.services, callId, [agentId]); // one that knocked asked itself
    return now;
  });
  table.add('calls.floorTap', { agent: 'open', params: {
    type: 'object',
    description: 'The person\'s tap on an agent waiting to speak in a call: grant ("Let speak") brings it in next, dismiss ("Not now") drops its wish.',
    properties: { callId: { type: ['string', 'null'], maxLength: 64 }, op: { type: 'string', enum: ['grant', 'dismiss', null] }, agentId: { type: ['string', 'null'], maxLength: 128 } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    callDevice(ctx);
    const callId = text(o, 'callId', { max: 64 });
    const agentId = text(o, 'agentId', { max: 128 });
    const op = oneOf(o, 'op', ['grant', 'dismiss'] as const);
    const state = running(ctx, callId);
    const floor = floorOf(ctx.services);
    if (!state.floor || !floor) throw new WorkforceError('conflict', 'This call has no turn-taking (call floor) now.', { details: { callId } });
    if (!state.agents.some((agent) => agent.agentId === agentId)) throw new WorkforceError('not_found', 'No such agent in this call.', { details: { agentId } });
    const closed = op === 'grant' ? mayJoin(ctx.services, state, agentId, 'person', 'in') : undefined;
    if (closed) throw new WorkforceError('conflict', `This agent cannot come in: ${closed}.`, { details: { agentId } });
    // "Not now" on the agent the floor already brought in (next, role in by the gate): back to the background, so its post is not spoken
    const back = op === 'dismiss' && state.floor.next?.agentId === agentId && state.agents.some((agent) => agent.agentId === agentId && agent.role === 'in' && agent.by === 'gate');
    floor.tap(callId, op, agentId);
    return back ? hubOf(ctx).setRole(callId, agentId, 'listening', 'person', 'not now') : running(ctx, callId);
  });
  table.add('calls.invite', { agent: 'open', params: {
    type: 'object',
    description: 'The person\'s "+ Add" in a call: agents come in, colleagues of the call\'s chat are rung into it.',
    properties: {
      callId: { type: ['string', 'null'], maxLength: 64 },
      agents: { type: ['array', 'null'], items: { type: 'string', maxLength: 128 }, maxItems: 20 },
      people: { type: ['array', 'null'], items: { type: 'string', maxLength: 128 }, maxItems: 10 },
      devices: {},
      alert: { type: 'string', enum: ['sound', 'display', null] },
    },
    additionalProperties: false,
  } }, async (params, ctx) => {
    const o = input(params);
    callDevice(ctx);
    const callId = text(o, 'callId', { max: 64 });
    const state = running(ctx, callId);
    const hub = hubOf(ctx);
    const result: CallInviteResult = { added: [], knocked: [], ringing: [], refused: [] };
    const agents = activeAgents(ctx.services);
    for (const agentId of optStrings(o, 'agents', { maxItems: 20, max: 128 }) ?? []) {
      const agent = agents.find((one) => one.id === agentId);
      if (!agent) { result.refused.push({ name: quiet(() => ctx.services.org.get(agentId)?.name, undefined) ?? agentId, why: 'no active agent' }); continue; }
      const before = state.agents.find((one) => one.agentId === agentId)?.role;
      if (before === 'in') { result.refused.push({ name: agent.name, why: 'already in the call' }); continue; }
      const closed = mayJoin(ctx.services, state, agentId, 'person');
      if (closed) { result.refused.push({ name: agent.name, why: closed }); continue; }
      hub.setRole(callId, agentId, 'in', 'person');
      if (before !== 'knocking') callAgents(ctx.services, callId, [agentId]);
      result.added.push(agent.name);
    }
    for (const person of optStrings(o, 'people', { maxItems: 10, max: 128 }) ?? []) {
      const alert = o.alert === 'display' ? 'display' as const : 'sound' as const;
      const rang = await ringColleague(ctx.services, hub.state(callId) ?? state, state.lead, person, 'The person adds you to the call', { alert, byPerson: true });
      // the person reads this: whom it names by their name (an id nobody here knows stays as it is)
      if ('why' in rang) result.refused.push({ name: quiet(() => ctx.services.people?.nameOf(person), undefined) ?? person, why: rang.why });
      else result.ringing.push({ person: rang.person, devices: rang.devices });
    }
    return result;
  });
  table.add('calls.recent', { agent: 'open', params: {
    type: 'object',
    description: 'The Calls page: the newest calls of every chat, newest first, with who was in and the end verdict.',
    properties: { limit: { type: ['integer', 'null'], minimum: 1, maximum: RECENT_MAX } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    callDevice(ctx);
    return { calls: recentCalls(ctx.services, optNum(o, 'limit', { min: 1, max: RECENT_MAX }) ?? 30, actorOf(ctx).theirs()) };
  });
  table.add('calls.clear', { agent: 'open', params: {
    type: 'object',
    description: 'The person takes the calls of one chat (conversationId) or of every chat (all) out of their list of calls; the calls and chats themselves stay.',
    properties: { conversationId: { type: ['string', 'null'], maxLength: 128 }, all: { type: ['boolean', 'null'] } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    callDevice(ctx);
    const conversationId = optText(o, 'conversationId', { max: 128 });
    if ((conversationId !== undefined) === (o.all === true)) bad('conversationId', 'one chat, or all: true'); // a missing chat never clears the whole list
    clearCalls(ctx.services, conversationId);
    return { ok: true };
  });
}

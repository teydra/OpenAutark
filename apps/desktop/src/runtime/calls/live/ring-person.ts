// Owns: ring delivery and invitations. Never: saving user rules.
// Deliver a direct ring to a user's devices, or invite people into an existing call.
import { quiet } from '../call-row.ts';
import { HUMAN_ID } from '../../../shared/ids.ts';
import { RING_MS, ringBody } from '../../../shared/model/call.ts';
import type { CallLiveState, CallPersonState, ChatCallResult, RingAlert } from '../../../shared/model/call-live.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { realTimers, type Timers } from '../../flow/timers.ts';
import { localSubs, ownKey, pushTo } from '../../pwa/held.ts';
import { pushTarget, type PushFetch } from '../../pwa/push.ts';
import '../../contracts/people.ts'; // services.people (module augmentation)
import { chatWakeKey } from '../../chat/delivery.ts';
import { NO_CALLS_HERE, whileHere } from '../../devices/removed-here.ts';
import { busyNote, type Rings } from '../ring.ts';
import { otherIn } from './call-people.ts';
import { mayJoin } from './calls-chat.ts';
import { callHub } from './hub-of.ts';
import { planRing, type RingWorld } from './ring-policy.ts';
import { ringTargets, type RingTarget } from './presence.ts';

export interface RingPersonRequest {
  conversationId: string;
  agentId: string;
  why: string;
  say?: string;
  person?: string;
  /** With `person` human: another CEO than this PC's, by user number. The ring goes to their devices. */
  ceo?: number;
  devices: 'all' | 'auto' | string[];
  alert: RingAlert;
  /** chat.call volume (0–100) and vibrate; not a decision of RingPolicy – passed on to the ring. */
  volume?: number;
  vibrate?: boolean;
}

/** The world as RingPolicy reads it (tests pass their own targets). */
export async function ringWorld(services: RuntimeServices, rings: Rings, targets?: RingTarget[]): Promise<RingWorld> {
  const hub = callHub(services);
  let personCall: { callId: string } | undefined;
  try { const call = hub?.personCall(); if (call) personCall = { callId: call.callId }; } catch { personCall = undefined; }
  const ringing = rings.ringing();
  return {
    targets: targets ?? await ringTargets(services),
    ...(personCall ? { personCall } : {}),
    ...(ringing ? { ringing: { callId: ringing.callId, agents: ringing.agents } } : {}),
  };
}

/**
 * Team-Call (21.11.2026) + Calls rebuilt §2.6: a colleague – a person who is a member of the call's chat – is rung into a
 * running call: a push to their devices (their own subscriptions on this PC) that opens the chat, where their PC window
 * shows Join; the call lists them as ringing for RING_MS, then as missed – they can still join. Someone outside the chat is refused (add them to the chat first).
 */
export async function ringColleague(services: RuntimeServices, call: Pick<CallLiveState, 'callId' | 'conversationId' | 'people'>, agentId: string, wanted: string, why: string, options: { alert?: RingAlert; byPerson?: boolean; /** Tests: the push service's fetch, and the timers. */ fetch?: PushFetch; timers?: Timers } = {}): Promise<{ person: string; devices: string[] } | { why: string }> {
  const key = wanted.trim().toLowerCase();
  const member = quiet(() => services.chats.members(call.conversationId), []).find((one) => one.kind === 'human' && one.memberId !== HUMAN_ID && one.leftAt === undefined && one.memberId.toLowerCase() === key);
  if (!member) return { why: "not a person in this call's chat – add them to the chat first" };
  const known = quiet(() => services.people?.nameOf(member.memberId), undefined);
  const user = quiet(() => services.numbers?.userOf(member.memberId)?.n, undefined);
  const isIn = (person: CallPersonState): boolean => (person.state === 'in' && person.id === member.memberId) || otherIn([person], { n: user, name: known });
  if (call.people.some(isIn)) return { why: 'already in the call' };
  const here = whileHere(services.db);
  const own = await ownKey(services).catch(() => undefined);
  const subs = own ? localSubs(services.db, own.pub, services.clock.now()).filter((sub) => sub.person === member.memberId) : [];
  const alert = options.alert ?? 'sound';
  const agent = quiet(() => services.org.get(agentId)?.name, undefined) ?? 'An agent';
  const { url } = pushTarget({ kind: 'important', conversationId: call.conversationId });
  if (subs.length) {
    const payload = { kind: 'important', title: `${agent} calls you into a call`, body: ringBody(why), url, tag: `call:${call.callId}:${member.memberId}`, id: call.callId, conversationId: call.conversationId, ring: true, alert, ...(alert === 'display' ? { silent: true } : {}) };
    await pushTo(services, subs, payload, { urgent: true, ttl: RING_MS / 1000, signal: here, ...(options.fetch ? { fetch: options.fetch } : {}) }).catch(() => 0);
  }
  if (here.aborted) return { why: NO_CALLS_HERE }; // the removal came in one of the waits
  const devices = subs.map((one) => one.deviceId ?? 'browser');
  const hub = callHub(services);
  const rung: CallPersonState = { id: member.memberId, name: known ?? 'A colleague', state: 'ringing', devices };
  const people = (hub?.state(call.callId) ?? call).people;
  if (hub && !people.some(isIn)) { // not one who came in while the push went out
    hub.setPeople(call.callId, [...people.filter((person) => person.id !== member.memberId), rung]);
    (options.timers ?? realTimers).set(() => {
      const now = quiet(() => hub.state(call.callId), undefined);
      if (!now?.people.includes(rung)) return; // they came, were rung again, or the call is over
      quiet(() => hub.setPeople(call.callId, now.people.map((person) => (person === rung ? { ...rung, state: 'missed' } : person))), undefined);
    }, RING_MS);
  }
  return { person: member.memberId, devices };
}

/** My ring waits for the one running now. When it is then refused, I hear it – my turn that asked is long over. */
function queueRing(services: RuntimeServices, rings: Rings, request: RingPersonRequest, callId: string, base: Pick<ChatCallResult, 'ringing' | 'skipped'>, note: string): ChatCallResult {
  rings.queue(async () => {
    const here = whileHere(services.db);
    const later = await ringPerson(services, rings, request);
    if (later.state !== 'refused' || here.aborted) return;
    const about = request.why.replace(/"/g, "'");
    services.wakes.wake({ agentId: request.agentId, reason: 'message', conversationId: request.conversationId, coalesceKey: chatWakeKey(request.conversationId), note: `My queued call about "${about}" did not ring: ${later.note}` });
  });
  return { callId, state: 'queued', ...base, note };
}

/** Rings the person as RingPolicy decides; the result says what happened. */
export async function ringPerson(services: RuntimeServices, rings: Rings, request: RingPersonRequest, targets?: RingTarget[]): Promise<ChatCallResult> {
  const here = whileHere(services.db);
  // A direct call never joins another chat's ring or knocks in a group (which would expose its reason).
  const world = request.person ? { targets: targets ?? await ringTargets(services, request.person, request.ceo) } : await ringWorld(services, rings, targets);
  if (here.aborted) return { callId: '', state: 'refused', ringing: [], skipped: [], note: NO_CALLS_HERE }; // the removal came in the wait
  const plan = planRing({ agentId: request.agentId, devices: request.devices, alert: request.alert }, world);
  const base = { ringing: plan.devices, skipped: plan.skipped };
  switch (plan.outcome) {
    case 'knock': {
      const hub = callHub(services);
      const call = hub?.state(plan.callId!);
      if (call?.agents.some((one) => one.agentId === request.agentId && one.role === 'in')) return { callId: '', state: 'refused', ...base, note: 'I am in their call already; I say it there.' };
      // a knock nobody can let in (a 1:1 stays two) would be a dead button: say so instead
      if (call && mayJoin(services, call, request.agentId, `agent:${request.agentId}`, 'knocking')) return { callId: '', state: 'refused', ...base, note: busyNote('private') };
      hub?.setRole(plan.callId!, request.agentId, 'knocking', `agent:${request.agentId}`, request.why);
      return { callId: plan.callId!, state: 'knocked', ...base, note: busyNote('knocked') };
    }
    case 'join-ring': {
      // joining a ring brings me into that call: only where I may come in, else my own ring follows that one
      const ringing = rings.ringing();
      if (ringing && mayJoin(services, ringing, request.agentId, `agent:${request.agentId}`)) {
        return queueRing(services, rings, request, ringing.callId, base, 'Another agent is ringing them for a chat I am not in; my own ring starts when that one ends.');
      }
      if (rings.joinRing(plan.callId!, request.agentId)) return { callId: plan.callId!, state: 'joined-ring', ...base, note: plan.why ?? '' };
      return ringPerson(services, rings, request, targets); // that ring just ended: decide again
    }
    case 'queued':
      return queueRing(services, rings, request, plan.callId!, base, plan.why ?? '');
    case 'refused':
      return { callId: '', state: 'refused', ...base, note: plan.why ?? '' };
    case 'ring': {
      const rung = await rings.ring({
        conversationId: request.conversationId, agentId: request.agentId, why: request.why, ...(request.say ? { say: request.say } : {}),
        devices: plan.devices, colleague: request.ceo !== undefined || Boolean(request.person && request.person !== HUMAN_ID), ...(request.ceo !== undefined ? { user: request.ceo } : {}), alert: request.alert, ...(request.volume !== undefined ? { volume: request.volume } : {}), ...(request.vibrate !== undefined ? { vibrate: request.vibrate } : {}), everyPhone: request.devices === 'auto' || (request.devices === 'all' && request.person === HUMAN_ID),
      });
      return { callId: rung.callId, state: 'ringing', ...base, until: rung.until, note: '' };
    }
  }
}

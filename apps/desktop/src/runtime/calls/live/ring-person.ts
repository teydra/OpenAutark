// Calls rebuilt (DESIGN 07.12.2026 §5.7, §3.2): an agent rings the person – chat.call, and call.invite / calls.invite of a
// person. It reads the world RingPolicy needs (the person's devices and presence, the settings, the night, the person's
// running call from the hub, the ring that runs now and the rings of the last hour), asks planRing, and acts on its
// answer: ring (ring.ts, on exactly the planned devices with their loudness), join the running ring, knock in the
// person's call (hub role 'knocking'), queue behind a ring of two agents, or refuse with the reason. The answer is the
// tool's result (ChatCallResult) – the agent reads what rang where, what did not and why.
// Owns: that sequence. Never: the decision itself (ring-policy.ts) or how a ring is delivered (ring.ts).

import { HUMAN_ID } from '../../../shared/ids.ts';
import { RING_MS, ringBody } from '../../../shared/model/call.ts';
import type { CallLiveState, ChatCallResult, RingAlert } from '../../../shared/model/call-live.ts';
import { CALL_SETTINGS_DEFAULT } from '../../../shared/model/call-live.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { localSubs, ownKey, pushTo } from '../../pwa/held.ts';
import { pushTarget } from '../../pwa/push.ts';
import type { Rings } from '../ring.ts';
import { callHub } from './hub-of.ts';
import { planRing, isNight, type RingWorld } from './ring-policy.ts';
import { ringTargets, type RingTarget } from './presence.ts';

export interface RingPersonRequest {
  conversationId: string;
  agentId: string;
  why: string;
  say?: string;
  /** Agents in the call from the start (chat.call `with`). */
  agents?: string[];
  devices: 'auto' | string[];
  alert: RingAlert;
  urgent: boolean;
}

const quiet = <T>(read: () => T, fallback: T): T => { try { return read(); } catch { return fallback; } };

/** The world as RingPolicy reads it (tests pass their own targets). */
export async function ringWorld(services: RuntimeServices, rings: Rings, targets?: RingTarget[]): Promise<RingWorld> {
  const now = services.clock.now();
  let settings: ReturnType<RuntimeServices['settings']['get']> | undefined;
  try { settings = services.settings.get(); } catch { settings = undefined; }
  const hub = callHub(services);
  let personCall: { callId: string } | undefined;
  try { const call = hub?.personCall(); if (call) personCall = { callId: call.callId }; } catch { personCall = undefined; }
  const ringing = rings.ringing();
  return {
    now,
    night: isNight(now, settings?.profile?.timezone, settings?.notifications?.quietHours),
    settings: { ...CALL_SETTINGS_DEFAULT, ...(settings?.calls ?? {}) },
    targets: targets ?? await ringTargets(services),
    ...(personCall ? { personCall } : {}),
    ...(ringing ? { ringing: { callId: ringing.callId, agents: ringing.agents } } : {}),
    recent: rings.recent(),
  };
}

/**
 * Team-Call (21.11.2026) + Calls rebuilt §2.6: a colleague – a person who is a member of the call's chat – is rung into a
 * running call: a push to their devices (their own subscriptions on this PC) that opens the chat, where their PC window
 * shows Join; the call lists them as ringing. Someone outside the chat is refused (add them to the chat first).
 */
export async function ringColleague(services: RuntimeServices, call: Pick<CallLiveState, 'callId' | 'conversationId' | 'people'>, agentId: string, wanted: string, why: string): Promise<{ person: string; devices: string[] } | { why: string }> {
  const key = wanted.trim().toLowerCase();
  const member = quiet(() => services.chats.members(call.conversationId), []).find((one) => one.kind === 'human' && one.memberId !== HUMAN_ID && one.leftAt === undefined && one.memberId.toLowerCase() === key);
  if (!member) return { why: "not a person in this call's chat (by id) – add them to the chat first" };
  if (call.people.some((person) => person.id === member.memberId && person.state === 'in')) return { why: 'already in the call' };
  const own = await ownKey(services).catch(() => undefined);
  const subs = own ? localSubs(services.db, own.pub, services.clock.now()).filter((sub) => sub.person === member.memberId) : [];
  const agent = quiet(() => services.org.get(agentId)?.name, undefined) ?? 'An agent';
  const { url } = pushTarget({ kind: 'important', conversationId: call.conversationId });
  await pushTo(services, subs, { kind: 'important', title: `${agent} calls you into a call`, body: ringBody(why), url, tag: `call:${call.callId}:${member.memberId}`, id: call.callId, conversationId: call.conversationId, ring: true, alert: 'sound' }, { urgent: true, ttl: RING_MS / 1000 }).catch(() => 0);
  const devices = subs.map((sub) => sub.deviceId ?? 'browser');
  const hub = callHub(services);
  if (hub) hub.setPeople(call.callId, [...call.people.filter((person) => person.id !== member.memberId), { id: member.memberId, name: member.memberId, state: 'ringing', devices }]);
  return { person: member.memberId, devices };
}

/** Rings the person as RingPolicy decides; the result says what happened. */
export async function ringPerson(services: RuntimeServices, rings: Rings, request: RingPersonRequest, targets?: RingTarget[]): Promise<ChatCallResult> {
  const world = await ringWorld(services, rings, targets);
  const plan = planRing({ agentId: request.agentId, devices: request.devices, alert: request.alert, urgent: request.urgent }, world);
  const base = { ringing: plan.devices, skipped: plan.skipped };
  switch (plan.outcome) {
    case 'knock': {
      const hub = callHub(services);
      hub?.setRole(plan.callId!, request.agentId, 'knocking', `agent:${request.agentId}`, request.why);
      return { callId: plan.callId!, state: 'knocked', ...base, note: plan.why ?? '' };
    }
    case 'join-ring': {
      if (rings.joinRing(plan.callId!, request.agentId)) return { callId: plan.callId!, state: 'joined-ring', ...base, note: plan.why ?? '' };
      return ringPerson(services, rings, request, targets); // that ring just ended: decide again
    }
    case 'queued': {
      rings.queue(async () => { await ringPerson(services, rings, request); });
      return { callId: plan.callId!, state: 'queued', ...base, note: plan.why ?? '' };
    }
    case 'refused':
      return { callId: '', state: 'refused', ...base, note: plan.why ?? '' };
    case 'ring': {
      const rung = await rings.ring({
        conversationId: request.conversationId, agentId: request.agentId, why: request.why, ...(request.say ? { say: request.say } : {}),
        ...(request.agents ? { agents: request.agents } : {}), devices: plan.devices, alert: request.alert, urgent: request.urgent, everyPhone: request.devices === 'auto',
      });
      return { callId: rung.callId, state: 'ringing', ...base, until: rung.until, note: '' };
    }
  }
}

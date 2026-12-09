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
import { pushTarget, type PushFetch } from '../../pwa/push.ts';
import { KvRepo } from '../../store/kv.ts';
import '../../contracts/people.ts'; // services.people (module augmentation)
import { chatWakeKey } from '../../chat/delivery.ts';
import type { Rings } from '../ring.ts';
import { mayJoin } from './calls-chat.ts';
import { callHub } from './hub-of.ts';
import { deviceAlert, planRing, isNight, ringLimit, type RingWorld } from './ring-policy.ts';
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
  /** chat.call volume (0–100) and vibrate; not a decision of RingPolicy – passed on to the ring. */
  volume?: number;
  vibrate?: boolean;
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

/** The rings of colleagues that agents asked for in the last hour (kv), for the limits. */
const RUNG = { ns: 'calls', key: 'colleague-rings' } as const;
interface ColleagueRing { by: string; person: string; at: number }

/**
 * Team-Call (21.11.2026) + Calls rebuilt §2.6: a colleague – a person who is a member of the call's chat – is rung into a
 * running call: a push to their devices (their own subscriptions on this PC) that opens the chat, where their PC window
 * shows Join; the call lists them as ringing. Someone outside the chat is refused (add them to the chat first).
 * Review 07.12.2026 (P3-1): RingPolicy holds for them too – each device as loud as its setting and the night allow
 * (never urgent, so a night ring is display only), and an agent's rings count in the limits per colleague. The person's
 * own tap (`byPerson`) is not limited. `wanted` is their id; call.invite turns a name into it first (chat-joins.ts namedOne).
 */
export async function ringColleague(services: RuntimeServices, call: Pick<CallLiveState, 'callId' | 'conversationId' | 'people'>, agentId: string, wanted: string, why: string, options: { alert?: RingAlert; byPerson?: boolean; /** Tests: the push service's fetch. */ fetch?: PushFetch } = {}): Promise<{ person: string; devices: string[] } | { why: string }> {
  const key = wanted.trim().toLowerCase();
  const member = quiet(() => services.chats.members(call.conversationId), []).find((one) => one.kind === 'human' && one.memberId !== HUMAN_ID && one.leftAt === undefined && one.memberId.toLowerCase() === key);
  if (!member) return { why: "not a person in this call's chat – add them to the chat first" };
  if (call.people.some((person) => person.id === member.memberId && person.state === 'in')) return { why: 'already in the call' };
  const own = await ownKey(services).catch(() => undefined);
  const subs = own ? localSubs(services.db, own.pub, services.clock.now()).filter((sub) => sub.person === member.memberId) : [];
  // read, check and write with no await in between: two invites at once count each other
  const now = services.clock.now();
  const kv = new KvRepo(services.db);
  const rung = (kv.get<ColleagueRing[]>(RUNG.ns, RUNG.key) ?? []).filter((ring) => ring.at > now - 60 * 60_000);
  if (!options.byPerson) {
    const limit = ringLimit(agentId, rung.filter((ring) => ring.person === member.memberId), now, false, false);
    if (limit) return { why: limit };
  }
  const settings = quiet(() => services.settings.get(), undefined);
  const calls = { ...CALL_SETTINGS_DEFAULT, ...(settings?.calls ?? {}) };
  const night = isNight(now, settings?.profile?.timezone, settings?.notifications?.quietHours);
  const loud = subs.flatMap((sub) => {
    const setting = sub.deviceId ? calls.devices?.[sub.deviceId] : undefined;
    const one = deviceAlert({ alert: options.alert ?? 'sound', kind: 'phone', ...(setting ? { setting } : {}), night, urgent: false, ringNight: calls.ringNight });
    return 'alert' in one ? [{ sub, alert: one.alert }] : [];
  });
  if (subs.length > 0 && loud.length === 0) return { why: 'their devices are set to never ring' };
  if (!options.byPerson) kv.set(RUNG.ns, RUNG.key, [...rung, { by: agentId, person: member.memberId, at: now }], now);
  const agent = quiet(() => services.org.get(agentId)?.name, undefined) ?? 'An agent';
  const { url } = pushTarget({ kind: 'important', conversationId: call.conversationId });
  for (const alert of ['sound', 'display'] as const) {
    const group = loud.filter((one) => one.alert === alert).map((one) => one.sub);
    if (group.length === 0) continue;
    const payload = { kind: 'important', title: `${agent} calls you into a call`, body: ringBody(why), url, tag: `call:${call.callId}:${member.memberId}`, id: call.callId, conversationId: call.conversationId, ring: true, alert, ...(alert === 'display' ? { silent: true } : {}) };
    await pushTo(services, group, payload, { urgent: true, ttl: RING_MS / 1000, ...(options.fetch ? { fetch: options.fetch } : {}) }).catch(() => 0);
  }
  const devices = loud.map((one) => one.sub.deviceId ?? 'browser');
  const name = quiet(() => services.people?.nameOf(member.memberId), undefined) ?? 'A colleague';
  const hub = callHub(services);
  if (hub) hub.setPeople(call.callId, [...call.people.filter((person) => person.id !== member.memberId), { id: member.memberId, name, state: 'ringing', devices }]);
  return { person: member.memberId, devices };
}

/** My ring waits for the one running now. When it is then refused, I hear it – my turn that asked is long over. */
function queueRing(services: RuntimeServices, rings: Rings, request: RingPersonRequest, callId: string, base: Pick<ChatCallResult, 'ringing' | 'skipped'>, note: string): ChatCallResult {
  rings.queue(async () => {
    const later = await ringPerson(services, rings, request);
    if (later.state !== 'refused') return;
    const about = request.why.replace(/"/g, "'");
    services.wakes.wake({ agentId: request.agentId, reason: 'message', conversationId: request.conversationId, coalesceKey: chatWakeKey(request.conversationId), note: `My queued call about "${about}" did not ring: ${later.note}` });
  });
  return { callId, state: 'queued', ...base, note };
}

/** Rings the person as RingPolicy decides; the result says what happened. */
export async function ringPerson(services: RuntimeServices, rings: Rings, request: RingPersonRequest, targets?: RingTarget[]): Promise<ChatCallResult> {
  const world = await ringWorld(services, rings, targets);
  const plan = planRing({ agentId: request.agentId, devices: request.devices, alert: request.alert, urgent: request.urgent }, world);
  const base = { ringing: plan.devices, skipped: plan.skipped };
  switch (plan.outcome) {
    case 'knock': {
      const hub = callHub(services);
      const call = hub?.state(plan.callId!);
      if (call?.agents.some((one) => one.agentId === request.agentId && one.role === 'in')) return { callId: '', state: 'refused', ...base, note: 'I am in their call already; I say it there.' };
      // a knock nobody can let in (a 1:1 stays two) would be a dead button: say so instead
      if (call && mayJoin(services, call, request.agentId, `agent:${request.agentId}`, 'knocking')) return { callId: '', state: 'refused', ...base, note: 'Busy: they are in a private call right now. I write in the chat instead, or call again later.' };
      hub?.setRole(plan.callId!, request.agentId, 'knocking', `agent:${request.agentId}`, request.why);
      return { callId: plan.callId!, state: 'knocked', ...base, note: 'Busy: they are in a call right now. I knocked there; they let me in or not, and I write in the chat meanwhile.' };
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
        ...(request.agents ? { agents: request.agents } : {}), devices: plan.devices, alert: request.alert, ...(request.volume !== undefined ? { volume: request.volume } : {}), ...(request.vibrate !== undefined ? { vibrate: request.vibrate } : {}), urgent: request.urgent, everyPhone: request.devices === 'auto',
      });
      return { callId: rung.callId, state: 'ringing', ...base, until: rung.until, note: '' };
    }
  }
}

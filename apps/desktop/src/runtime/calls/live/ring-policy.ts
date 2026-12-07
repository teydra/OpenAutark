// Calls rebuilt (DESIGN 07.12.2026 §5.7) – RingPolicy: when an agent calls the person (chat.call, call.invite of a person),
// which devices ring and how loud. The owner's words (07.12.2026): "The AI must be able to call the human: only on the
// display (PC or phone), or with sound. It chooses which device(s) ring – one, or several." In this order:
//   1. The person is in an Autark call now → the agent knocks in that call (a chip there, the voice asks) – no ring.
//   2. Another agent's ring for the person runs → this agent joins it ("Ava + Ben call"; two agents in one ring); a ring
//      that already carries two agents → this one is queued and rings when that ring ends.
//   3. Limits: one ring per agent per 30 min unless urgent; at most 3 rings per hour for the person, urgent or not.
//   4. Devices: the agent's list (ids, names or numbers from devices.list), else 'auto' = every phone + every PC the person
//      used in the last 5 minutes (presence.ts); nobody at a PC and no phone → every PC.
//   5. Loudness per device: the agent's alert, capped by the device's setting (Settings → Calls: sound / display / never),
//      then at night (notifications.quietHours, else 22:00–07:00 in the profile's zone) PCs display only, phones display
//      only unless the call is urgent and the person allowed "Phone may ring for urgent calls".
// The pinned house rule of a PC or phone that must never sound is its device setting 'display' – one place, no special case.
// Owns: the decision as a pure function (planRing) and the night/loudness rules every PC reads the same way. Never: rings,
// writes rows or reads settings itself (ring.ts and chat.call pass the world in).

import type { CallSettings, RingAlert, RingDevice, RingPlan } from '../../../shared/model/call-live.ts';
import { inQuietHours } from '../../notify/service.ts';
import type { RingTarget } from './presence.ts';

/** One ring per agent this often at most (unless urgent). */
export const RING_AGENT_GAP_MS = 30 * 60_000;
/** Rings per hour for the person at most. */
export const RINGS_PER_HOUR = 3;
/** Agents one ring carries at most; a further one is queued. */
export const RING_AGENTS = 2;
/** The night when the person set no quiet hours. */
export const DEFAULT_NIGHT = { from: '22:00', to: '07:00' } as const;

/** What the agent asked for. */
export interface RingAsk {
  agentId: string;
  /** 'auto' or the devices it named (id, name or number). */
  devices: 'auto' | readonly string[];
  alert: RingAlert;
  urgent: boolean;
}

/** What the policy sees of the world (passed in – the policy reads nothing itself). */
export interface RingWorld {
  now: number;
  /** It is night for the person (isNight). */
  night: boolean;
  settings: CallSettings;
  targets: readonly RingTarget[];
  /** The call the person is in now, if any. */
  personCall?: { callId: string };
  /** A ring for the person that runs now: its call, its agents (the caller first). */
  ringing?: { callId: string; agents: readonly string[] };
  /** Rings of the last hour: who rang when. */
  recent: ReadonlyArray<{ by: string; at: number }>;
}

/** Night for the person: their quiet hours, else 22:00–07:00, in their time zone. */
export function isNight(now: number, timeZone: string | undefined, quietHours?: { from: string; to: string }): boolean {
  try {
    return inQuietHours(now, timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone, quietHours ?? DEFAULT_NIGHT);
  } catch {
    return inQuietHours(now, 'UTC', quietHours ?? DEFAULT_NIGHT);
  }
}

/** How loud one device rings – or why it does not – for an alert, its setting, the night and urgency. */
export function deviceAlert(input: { alert: RingAlert; kind: RingTarget['kind']; setting?: 'sound' | 'display' | 'never'; night: boolean; urgent: boolean; ringNight: CallSettings['ringNight']; cellCall?: boolean }): { alert: RingAlert } | { why: string } {
  if (input.setting === 'never') return { why: 'set to never ring' };
  let alert: RingAlert = input.alert;
  if (input.setting === 'display' && alert === 'sound') alert = 'display';
  if (input.night && alert === 'sound') {
    const phoneMay = input.kind === 'phone' && input.urgent && input.ringNight === 'phone-sound';
    if (!phoneMay) alert = 'display';
  }
  if (input.cellCall && alert === 'sound') alert = 'display';
  return { alert };
}

/** The devices an agent named: by id, by number ("3", "device 3", "#3") or by name (case-insensitive). */
function named(wanted: readonly string[], targets: readonly RingTarget[]): { found: RingTarget[]; unknown: string[] } {
  const found: RingTarget[] = [];
  const unknown: string[] = [];
  for (const raw of wanted) {
    const value = raw.trim();
    const lower = value.toLowerCase();
    const number = /^(?:device\s*|#)?(\d+)$/i.exec(value)?.[1];
    const target = targets.find((one) => one.device === value)
      ?? (number !== undefined ? targets.find((one) => one.n === Number(number)) : undefined)
      ?? targets.find((one) => one.name.toLowerCase() === lower)
      ?? targets.find((one) => one.name.toLowerCase().includes(lower) && lower.length >= 3);
    if (!target) unknown.push(value);
    else if (!found.includes(target)) found.push(target);
  }
  return { found, unknown };
}

/**
 * The limits for one person's rings (step 3): why this agent may not ring them now, or undefined. `recent` holds that
 * person's rings; `urgentHelps` false where the caller has no `urgent` to offer (a colleague).
 */
export function ringLimit(agentId: string, recent: RingWorld['recent'], now: number, urgent: boolean, urgentHelps = true): string | undefined {
  const hour = recent.filter((ring) => ring.at > now - 60 * 60_000);
  if (hour.length >= RINGS_PER_HOUR) return `They were rung ${hour.length} times in the last hour (at most ${RINGS_PER_HOUR}). I write in the chat instead.`;
  const mine = hour.filter((ring) => ring.by === agentId && ring.at > now - RING_AGENT_GAP_MS).sort((a, b) => b.at - a.at)[0];
  if (!mine || urgent) return undefined;
  const minutes = Math.ceil((mine.at + RING_AGENT_GAP_MS - now) / 60_000);
  return `I rang them less than 30 minutes ago; I may ring again in ${minutes} min${urgentHelps ? ', or now with urgent: true when it cannot wait' : ''}.`;
}

/** The decision for one ring (DESIGN §5.7). */
export function planRing(ask: RingAsk, world: RingWorld): RingPlan {
  const none = { devices: [] as RingDevice[], skipped: [] as RingPlan['skipped'] };
  // 1. the person is in a call: knock there
  if (world.personCall) return { outcome: 'knock', ...none, callId: world.personCall.callId, why: 'They are in a call right now; I knock there and they let me in or not.' };
  // 2. another agent's ring runs: join it, or wait for it
  if (world.ringing && !world.ringing.agents.includes(ask.agentId)) {
    if (world.ringing.agents.length < RING_AGENTS) return { outcome: 'join-ring', ...none, callId: world.ringing.callId, why: 'Another agent is ringing them now; I ring with it, and when they pick up we are both in.' };
    return { outcome: 'queued', ...none, callId: world.ringing.callId, why: 'Two agents are ringing them now; my ring starts when that ring ends.' };
  }
  // 3. limits
  const limit = ringLimit(ask.agentId, world.recent, world.now, ask.urgent);
  if (limit) return { outcome: 'refused', ...none, why: limit };
  // 4. devices
  const skipped: RingPlan['skipped'] = [];
  let chosen: RingTarget[];
  if (ask.devices === 'auto') {
    const phones = world.targets.filter((target) => target.kind === 'phone');
    const usedPcs = world.targets.filter((target) => target.kind === 'pc' && target.inUse);
    chosen = [...usedPcs, ...phones];
    for (const target of world.targets) if (target.kind === 'pc' && !target.inUse) skipped.push({ device: target.device, name: target.name, why: 'not in use now' });
    if (chosen.length === 0) { chosen = world.targets.filter((target) => target.kind === 'pc'); skipped.length = 0; }
  } else {
    const { found, unknown } = named(ask.devices, world.targets);
    chosen = found;
    for (const value of unknown) skipped.push({ device: value, name: value, why: 'no device of theirs by this id, name or number (devices.list)' });
  }
  // 5. loudness
  const devices: RingDevice[] = [];
  for (const target of chosen) {
    const loud = deviceAlert({ alert: ask.alert, kind: target.kind, setting: world.settings.devices?.[target.device], night: world.night, urgent: ask.urgent, ringNight: world.settings.ringNight });
    if ('why' in loud) skipped.push({ device: target.device, name: target.name, why: loud.why });
    else {
      devices.push({ device: target.device, name: target.name, alert: loud.alert });
      if (loud.alert !== ask.alert) skipped.push({ device: target.device, name: target.name, why: world.night ? 'night: display only' : 'its setting: display only' });
    }
  }
  if (devices.length === 0) return { outcome: 'refused', devices, skipped, why: 'No device of theirs may ring for this call (see skipped). I write in the chat instead.' };
  return { outcome: 'ring', devices, skipped };
}

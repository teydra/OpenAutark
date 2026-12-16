// Owns: choosing from one person’s devices. Never: settings or delivery.
// Direct calls choose all or named devices. Only invitations use presence-based auto.
import type { RingAlert, RingDevice, RingPlan } from '../../../shared/model/call-live.ts';
import type { RingTarget } from './presence.ts';

/** Agents one ring carries at most; a further one is queued. */
export const RING_AGENTS = 2;
/** What the agent asked for. */
export interface RingAsk {
  agentId: string;
  /** 'auto' or the devices it named (id, name or number). */
  devices: 'all' | 'auto' | readonly string[];
  alert: RingAlert;
}

/** What the policy sees of the world (passed in – the policy reads nothing itself). */
export interface RingWorld {
  targets: readonly RingTarget[];
  /** The call the person is in now, if any. */
  personCall?: { callId: string };
  /** A ring for the person that runs now: its call, its agents (the caller first). */
  ringing?: { callId: string; agents: readonly string[] };
}

/** The devices an agent named: by id, by number ("3", "device 3", "#3") or by name (case-insensitive). */
function named(wanted: readonly string[], targets: readonly RingTarget[]): { found: RingTarget[]; unknown: string[] } {
  const found: RingTarget[] = [];
  const unknown: string[] = [];
  for (const raw of wanted) {
    const value = raw.trim();
    const lower = value.toLowerCase();
    const number = /^(?:device\s*|#)?(\d+)$/i.exec(value)?.[1];
    const matches = targets.filter((one) => one.name.toLowerCase() === lower);
    const target = targets.find((one) => one.device === value)
      ?? (number !== undefined ? targets.find((one) => one.n === Number(number)) : undefined)
      ?? (matches.length === 1 ? matches[0] : undefined);
    if (!target) unknown.push(value);
    else if (!found.includes(target)) found.push(target);
  }
  return { found, unknown };
}

/** The decision for one ring (DESIGN §5.7). */
export function planRing(ask: RingAsk, world: RingWorld): RingPlan {
  const none = { devices: [] as RingDevice[], skipped: [] as RingPlan['skipped'] };
  // 1. the person is in a call: knock there
  if (world.personCall) return { outcome: 'knock', ...none, callId: world.personCall.callId, why: 'They are in a call right now; I knock there and they let me in or not.' };
  // 2. another agent's ring runs: join it, or wait for it; 3. my own ring runs: its answer comes, not a second ring
  if (world.ringing?.agents.includes(ask.agentId)) return { outcome: 'refused', ...none, callId: world.ringing.callId, why: 'My ring for them is still running; its answer (picked up, declined or not answered) comes as my result.' };
  if (world.ringing) {
    if (world.ringing.agents.length < RING_AGENTS) return { outcome: 'join-ring', ...none, callId: world.ringing.callId, why: 'Another agent is ringing them now; I ring with it, and when they pick up we are both in.' };
    return { outcome: 'queued', ...none, callId: world.ringing.callId, why: 'Two agents are ringing them now; my ring starts when that ring ends.' };
  }
  // 4. devices
  const skipped: RingPlan['skipped'] = [];
  let chosen: RingTarget[];
  if (ask.devices === 'all') chosen = [...world.targets];
  else if (ask.devices === 'auto') {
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
  const devices = chosen.map(({ device, name }) => ({ device, name, alert: ask.alert }));
  if (devices.length === 0) return { outcome: 'refused', devices, skipped, why: 'No matching device for this person (see skipped). I write in the chat instead.' };
  return { outcome: 'ring', devices, skipped };
}

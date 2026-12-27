// Owns: linked devices of one person and activity for invitations. Never: user preferences.
// Only linked devices belonging to the selected user can be ring targets.
import { quiet } from '../call-row.ts';
import { HUMAN_ID } from '../../../shared/ids.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { wasInjected } from '../../computer/injected.ts';

/** A device the person may be rung on. */
export interface RingTarget {
  /** The device id (what the ring row and the push carry). */
  device: string;
  name: string;
  /** Its number in the devices list (tools say `device: 3`). */
  n?: number;
  /** 'phone' also for the phone's browser app (it is rung by push like a phone). */
  kind: 'pc' | 'phone';
  /** This PC. */
  self?: true;
  /** The person used it just now (PC: input ≤ 5 min; phone: a request ≤ 2 min). */
  inUse: boolean;
}

/** This PC's device id where it has no device record (ring rows name it so; ring.ts reads it as this PC). */
export const SELF_PC = 'pc';
/** Input on this PC this recently counts as "in use". */
export const PC_IN_USE_S = 5 * 60;
/** A phone's last request this recently counts as "in use". */
export const PHONE_IN_USE_MS = 2 * 60_000;

/** The person's devices now, this PC first. `ceo`: another CEO's user number instead – `human` is the CEO of this PC. */
export async function ringTargets(services: Pick<RuntimeServices, 'devices' | 'host' | 'clock' | 'numbers'>, person = HUMAN_ID, ceo?: number): Promise<RingTarget[]> {
  const now = services.clock.now();
  const all = quiet(() => services.devices.list(), []);
  const local = all.find((device) => device.self);
  const localUser = local?.user ?? services.numbers?.self?.()?.user ?? 1;
  const user = ceo ?? (person === HUMAN_ID ? localUser : services.numbers?.userOf(person)?.n);
  let idle = Number.POSITIVE_INFINITY;
  try { idle = await services.host.idleSeconds(); } catch { idle = Number.POSITIVE_INFINITY; }
  const here = idle < PC_IN_USE_S && !wasInjected(now - idle * 1000, now);
  const out: RingTarget[] = [];
  for (const device of all) {
    if (device.status === 'revoked' || device.revokedAt !== undefined) continue;
    if (ceo !== undefined ? device.user !== ceo : device.personId ? device.personId !== person : (device.user ?? localUser) !== user) continue;
    const kind: RingTarget['kind'] = device.kind === 'pc' ? 'pc' : 'phone';
    const inUse = device.self ? here : kind === 'phone' ? (device.lastSeenAt ?? 0) >= now - PHONE_IN_USE_MS : false;
    out.push({ device: device.id, name: device.name, ...(device.n !== undefined ? { n: device.n } : {}), kind, ...(device.self ? { self: true as const } : {}), inUse });
  }
  // this PC always rings for its person – also where it has no device record yet (a new install, a test): 'pc'
  if (person === HUMAN_ID && ceo === undefined && !local) out.push({ device: SELF_PC, name: 'This PC', kind: 'pc', self: true, inUse: here });
  return out.sort((a, b) => Number(Boolean(b.self)) - Number(Boolean(a.self)));
}

// Calls rebuilt (DESIGN 07.12.2026 §5.7.4): which of the person's devices an agent's ring may reach, and which of them the
// person is using now – what RingPolicy's 'auto' needs. The person's devices are this company's PCs and phones that are
// theirs (an employee's PC rings for its own person, never for the owner's agents; revoked devices never). "In use":
// this PC – input in the last 5 minutes (host.idleSeconds) that was not Autark's own (computer/injected.ts: when the last
// input falls on one of our steps it is unknown whether the person is there, and unknown counts as away); another PC – no idle time travels over the PCs' link yet, so
// it counts as away (named in the plan's skipped list); a phone or the phone's browser app – a request from it in the
// last 2 minutes (its device row's lastSeenAt). Phones ring in 'auto' whether in use or not; the flag only informs.
// Owns: the device list a ring plans with. Never: the decision (ring-policy.ts) or the delivery (ring.ts).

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

const quiet = <T>(read: () => T, fallback: T): T => { try { return read(); } catch { return fallback; } };

/** The person's devices now, this PC first. */
export async function ringTargets(services: Pick<RuntimeServices, 'devices' | 'host' | 'clock'>): Promise<RingTarget[]> {
  const now = services.clock.now();
  const all = quiet(() => services.devices.list(), []);
  let idle = Number.POSITIVE_INFINITY;
  try { idle = await services.host.idleSeconds(); } catch { idle = Number.POSITIVE_INFINITY; }
  const here = idle < PC_IN_USE_S && !wasInjected(now - idle * 1000, now);
  const out: RingTarget[] = [];
  for (const device of all) {
    if (device.status === 'revoked' || device.revokedAt !== undefined || device.personId) continue; // not the person's own
    const kind: RingTarget['kind'] = device.kind === 'pc' ? 'pc' : 'phone';
    const inUse = device.self ? here : kind === 'phone' ? (device.lastSeenAt ?? 0) >= now - PHONE_IN_USE_MS : false;
    out.push({ device: device.id, name: device.name, ...(device.n !== undefined ? { n: device.n } : {}), kind, ...(device.self ? { self: true as const } : {}), inUse });
  }
  // this PC always rings for its person – also where it has no device record yet (a new install, a test): 'pc'
  if (!out.some((target) => target.self)) out.push({ device: SELF_PC, name: 'This PC', kind: 'pc', self: true, inUse: here });
  return out.sort((a, b) => Number(Boolean(b.self)) - Number(Boolean(a.self)));
}

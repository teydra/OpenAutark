// Wires the agents' seats in outside meetings into the calls runtime (createCalls; stopCalls stops them).
// Owns: that wiring and the lookup the tool uses (outsideSeatsOf). Never: a seat's life (seats.ts).

import type { RuntimeServices } from '../../contracts.ts';
import type { CallParts } from '../wiring.ts';
import { voiceCallsOf } from '../voice/wiring.ts';
import { OutsideSeats } from './seats.ts';

const all = new WeakMap<object, OutsideSeats>();

export function wireOutside(services: RuntimeServices, { log }: CallParts): void {
  const meeting = services.host?.meeting?.bind(services.host);
  if (!meeting) return; // a headless host has no window to send
  all.set(services, new OutsideSeats({ log, meeting, voice: () => voiceCallsOf(services), warn: (text, details) => { try { services.log.warn(text, details); } catch { /* no log */ } } }));
}

/** The seats of this runtime; undefined: it has no windows. */
export const outsideSeatsOf = (services: object): OutsideSeats | undefined => all.get(services);

export function stopOutside(services: object): void {
  all.get(services)?.stop();
  all.delete(services);
}

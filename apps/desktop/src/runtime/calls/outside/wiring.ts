// Wires the seats in outside meetings – an agent's own and a whole call's – into the calls runtime (createCalls; stopCalls
// stops them).
// Owns: that wiring and the lookups the tool uses. Never: a seat's life (seats.ts, bridge.ts).

import type { RuntimeServices } from '../../contracts.ts';
import type { CallParts } from '../wiring.ts';
import { voiceCallsOf } from '../voice/wiring.ts';
import { startAutoJoin } from './auto-join.ts';
import { Bridges } from './bridge.ts';
import { OutsideSeats } from './seats.ts';

const all = new WeakMap<object, { seats: OutsideSeats; bridges: Bridges; clock: () => void }>();

export function wireOutside(services: RuntimeServices, { log }: CallParts): void {
  const meeting = services.host?.meeting?.bind(services.host);
  if (!meeting) return; // a headless host has no window to send
  const warn = (text: string, details: Record<string, unknown>) => { try { services.log.warn(text, details); } catch { /* no log */ } };
  const seats = new OutsideSeats({ log, meeting, voice: () => voiceCallsOf(services), warn });
  all.set(services, { seats, bridges: new Bridges(services, { log, meeting, warn, alone: (callId, url) => seats.giveWay(callId, url) }), clock: startAutoJoin(services.chats, warn, (id) => !!services.org.get(id)) }); // b2 G6: a meeting's set time
}

/** The agents' seats and the calls' bridges of this runtime; undefined: it has no windows. */
export const outsideSeatsOf = (services: object): OutsideSeats | undefined => all.get(services)?.seats;
export const bridgesOf = (services: object): Bridges | undefined => all.get(services)?.bridges;

export function stopOutside(services: object): void {
  all.get(services)?.bridges.stop();
  all.get(services)?.seats.stop();
  all.get(services)?.clock();
  all.delete(services);
}

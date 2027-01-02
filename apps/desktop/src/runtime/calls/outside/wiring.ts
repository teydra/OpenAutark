// Wires the seats in outside meetings – an agent's own and a whole call's – into the calls runtime (createCalls; stopCalls
// stops them).
// Owns: that wiring and the lookups the tool uses. Never: a seat's life (seats.ts, bridge.ts).

import type { RuntimeServices } from '../../contracts.ts';
import type { MeetingLink, SeatBrowserFiles } from '../../../shared/model/outside-meeting.ts';
import { channelCandidates, defaultChannelEnv, profileDir } from '../../browser/channel.ts';
import { whileHere } from '../../devices/removed-here.ts';
import type { CallParts } from '../wiring.ts';
import { voiceCallsOf } from '../voice/wiring.ts';
import { createEngineRunner } from '../../decision/engine-runner.ts';
import { assistWith, type Assist } from './assist.ts';
import { Bridges } from './bridge.ts';
import { OutsideSeats } from './seats.ts';

const all = new WeakMap<object, { seats: OutsideSeats; bridges: Bridges }>();

/** Google's sign-in and Teams' door for guests take only a real browser: this PC's Chrome, else Edge. One profile per service. */
function seatBrowser(data: string, { service }: MeetingLink): SeatBrowserFiles | undefined {
  if (service !== 'meet' && service !== 'teams') return undefined;
  if (process.env.WORKFORCE_TEST_DATA && process.env.WORKFORCE_TEST_NO_BROWSER) return undefined; // as on a PC without either
  const env = defaultChannelEnv();
  const file = (['chrome', 'msedge'] as const).flatMap((one) => channelCandidates(one, env)).find((one) => env.exists(one));
  return file ? { file, profile: profileDir(data, `outside-${service}`) } : undefined;
}

export function wireOutside(services: RuntimeServices, { log }: CallParts): void {
  const meeting = services.host?.meeting?.bind(services.host);
  if (!meeting) return; // a headless host has no window to send
  const warn = (text: string, details: Record<string, unknown>) => { try { services.log.warn(text, details); } catch { /* no log */ } };
  let helper: Assist | undefined; // made when a page first needs it
  const assist: Assist = (view) => (helper ??= assistWith(createEngineRunner(services), () => services.decisions.available()))(view);
  const browser = (link: MeetingLink) => seatBrowser(services.paths.data, link);
  const seats = new OutsideSeats({ log, meeting, browser, voice: () => voiceCallsOf(services), warn, assist, stay: () => whileHere(services.db) });
  all.set(services, { seats, bridges: new Bridges(services, { log, meeting, browser, warn, assist, alone: (callId, url) => seats.giveWay(callId, url) }) });
}

/** The agents' seats and the calls' bridges of this runtime; undefined: it has no windows. */
export const outsideSeatsOf = (services: object): OutsideSeats | undefined => all.get(services)?.seats;
export const bridgesOf = (services: object): Bridges | undefined => all.get(services)?.bridges;

export function stopOutside(services: object): void {
  all.get(services)?.bridges.stop();
  all.get(services)?.seats.stop();
  all.delete(services);
}

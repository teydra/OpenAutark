// An own PC whose company stood still and ended itself (shared/model/company-rest.ts) is started again when this PC has
// something for it: a due wake of an agent that runs there (sync/wakes.ts) or an agent's call that could not reach it
// (tools/call-ends.ts). Only the signed wake to its helper goes out (wake.ts startResting) – the same way as the Start
// button's, never a packet that turns a sleeping PC on. What waited goes there by itself once the link is back.
// Every own PC that is away is asked, also one whose goodbye never came here (this PC was off then): whether its company
// rests, its helper knows alone, and one a person closed stays closed ('left'). That ends the asking, silently, until
// something new for that PC comes up. Without an answer it may be off or asleep, and one that took the start may take its
// time: those are asked again after each of PAUSES until that PC is here. In memory: after a restart here the due wakes ask anew.
// Owns: when a PC that may rest is asked. Never: decides whether it starts or who needs it, or says so to anyone.

import type { RuntimeServices } from '../contracts.ts';
import type { Asked } from './wake.ts';

/** From one ask to the next; the last one repeats. The first leaves a started PC the time to connect. */
export const PAUSES: readonly number[] = [60_000, 2 * 60_000, 5 * 60_000, 15 * 60_000];

type RestServices = Pick<RuntimeServices, 'devices' | 'log'>;
export type Starter = { startResting?: (deviceId: string) => Promise<Asked>; restWakeReady?: () => boolean };
/** Per runtime (its services object): the PCs being asked, each with the timer of its next ask. */
const asked = new WeakMap<object, Map<string, ReturnType<typeof setTimeout>>>();

/** Is that PC away, and does it have a helper to ask? Its version says nothing: it may have changed since the last link, and an older helper takes no marked wake. */
export const mayRest = (s: Pick<RuntimeServices, 'devices'>, deviceId: string): boolean =>
  !s.devices.online(deviceId) && s.devices.list().some((device) => device.id === deviceId && Boolean(device.caps?.wakeKey));

/** This PC has something for `deviceId`: starts it if it rests. A PC being asked already is not asked faster. */
export function wakeResting(s: RestServices, deviceId: string): void {
  let running = asked.get(s);
  if (!running) asked.set(s, running = new Map());
  if (!running.has(deviceId)) ask(s, running, deviceId, 0);
}

function ask(s: RestServices, running: Map<string, ReturnType<typeof setTimeout>>, deviceId: string, turn: number): void {
  running.delete(deviceId);
  let answer: Promise<Asked>;
  try {
    const start = (s.devices as Starter).startResting;
    if (!start || !mayRest(s, deviceId)) return;
    answer = start.call(s.devices, deviceId);
  } catch { return; } // this company is closing
  const timer = setTimeout(() => ask(s, running, deviceId, turn + 1), PAUSES[Math.min(turn, PAUSES.length - 1)]);
  timer.unref?.();
  running.set(deviceId, timer);
  void answer.then((result) => {
    if (result !== 'unreached' || turn === 0) s.log.info('a PC that may rest was asked to start', { deviceId, result });
    if (result !== 'left') return;
    clearTimeout(timer);
    if (running.get(deviceId) === timer) running.delete(deviceId);
  }, () => undefined);
}

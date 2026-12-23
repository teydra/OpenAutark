// An own PC whose company stood still and ended itself (Device.away.rests, shared/model/company-rest.ts) is started again
// when this PC has something for it: a due wake of an agent that runs there (sync/wakes.ts) or an agent's call that could
// not reach it (tools/call-ends.ts). Only the signed wake to its helper goes out (wake.ts startResting) – the same start as
// the Start button, never a packet that turns a sleeping PC on. What waited goes there by itself once the link is back.
// The PC may be off or asleep meanwhile, so the start is asked again after each of PAUSES until that PC is here or its
// goodbye no longer says that it rests. In memory: after a restart here the due wakes ask anew.
// Owns: when a resting PC is asked again. Never: starts a PC a person closed, decides who needs it, or says so to anyone.

import type { RuntimeServices } from '../contracts.ts';

/** From one ask to the next; the last one repeats. The first leaves a started PC the time to connect. */
export const PAUSES: readonly number[] = [60_000, 2 * 60_000, 5 * 60_000, 15 * 60_000];

type RestServices = Pick<RuntimeServices, 'devices' | 'log'>;
type Starter = { startResting?: (deviceId: string) => Promise<boolean> };
/** Per runtime (its services object): the PCs being asked, each with the timer of its next ask. */
const asked = new WeakMap<object, Map<string, ReturnType<typeof setTimeout>>>();

/** Is that PC away because its company rests? */
export const rests = (s: Pick<RuntimeServices, 'devices'>, deviceId: string): boolean =>
  !s.devices.online(deviceId) && s.devices.list().some((device) => device.id === deviceId && device.away?.rests === true);

/** This PC has something for `deviceId`: starts it if it rests. A PC being asked already is not asked faster. */
export function wakeResting(s: RestServices, deviceId: string): void {
  let running = asked.get(s);
  if (!running) asked.set(s, running = new Map());
  if (!running.has(deviceId)) ask(s, running, deviceId, 0);
}

function ask(s: RestServices, running: Map<string, ReturnType<typeof setTimeout>>, deviceId: string, turn: number): void {
  running.delete(deviceId);
  try {
    const start = (s.devices as Starter).startResting;
    if (!start || !rests(s, deviceId)) return;
    void start.call(s.devices, deviceId).then((took) => { if (took || turn === 0) s.log.info('a resting PC was asked to start', { deviceId, took }); }, () => undefined);
  } catch { return; } // this company is closing
  const timer = setTimeout(() => ask(s, running, deviceId, turn + 1), PAUSES[Math.min(turn, PAUSES.length - 1)]);
  timer.unref?.();
  running.set(deviceId, timer);
}

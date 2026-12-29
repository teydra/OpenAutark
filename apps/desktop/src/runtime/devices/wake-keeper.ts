// 0.3.19 (23.11.2026, owner: Wake did nothing after Autark was ended in Task Manager): <data>/wake.json is kept current
// while the app runs – written at start and whenever my linked devices or the meeting server change – instead of only at
// the person's quit (devices.bye), so a helper the broker service starts after a hard end (Task Manager, a crash) still
// finds it. "Wake while closed" off (devices.wakeHelper false) removes the file: no helper then waits for anyone, and the helper does not start the app for work that
// is open or due. 12.1.21 (24.12.2026): a company without a linked device has the file too, so it starts by itself as well.
// Changes are bundled (one write 2 s after the first; device.upserted comes often) and only a changed content is written;
// one that could not be written is tried again: without the file no helper starts this company (12.1.21).
// Owns: when the file is written. Never: starts a helper (main and the broker do) or writes the key anywhere else.

import type { RuntimeServices } from '../contracts.ts';
import type { Settings } from '../../shared/model/system.ts';
import { relayAddress } from '../../shared/model/relay.ts';
import { meetingAddress } from './meeting-address.ts';
import { removedHere } from './removed-here.ts';
import { DevicesRepo } from './repo.ts';
import { ownRow } from './sync/home.ts';
import { applyWakeFile, wakeFileFor, wakeKey } from './wake.ts';
import type { WakeFile } from './wake-sign.ts';

export const WAKE_KEEP_DELAY_MS = 2_000;
/** After a write that failed (a full disk, a file held by another program). */
export const WAKE_KEEP_AGAIN_MS = 60_000;

/** "Wake while closed" (absent = on). */
export const wakeHelperOn = (settings: Pick<Settings, 'devices'>): boolean => settings.devices?.wakeHelper !== false;

/** The helper's file as it should be now: undefined when the waker is off or this PC was removed from the company. */
export function currentWakeFile(s: Pick<RuntimeServices, 'settings' | 'db' | 'clock'>): WakeFile | undefined {
  const settings = s.settings.get();
  if (!wakeHelperOn(settings) || removedHere(s.db)) return undefined;
  const relay = settings.devices.rtc === false ? undefined : relayAddress(meetingAddress(settings.devices.relay) ?? '');
  // The public relays go with the same setting; a test profile dials none.
  const testing = Boolean(process.env.WORKFORCE_TEST_DATA) || process.env.WORKFORCE_FAKE_ENGINE === '1';
  const find = relay !== undefined && !testing;
  const devices = new DevicesRepo(s.db).list({ kinds: ['pc', 'phone'] }).filter((record) => ownRow(s.db, record.id));
  return wakeFileFor({ relay, find, stun: settings.devices.stun, key: wakeKey(s.db, s.clock.now()), devices });
}

export interface WakeKeeperDeps {
  s: Pick<RuntimeServices, 'settings' | 'db' | 'clock' | 'bus' | 'paths' | 'log'>;
  write?: typeof applyWakeFile;
  timers?: { set(fn: () => void, ms: number): unknown; clear(handle: unknown): void };
}

/** Writes the file now and again after every change; returns its stop. Never throws. */
export function keepWakeFile(deps: WakeKeeperDeps): () => void {
  const { s } = deps;
  const write = deps.write ?? applyWakeFile;
  const timers = deps.timers ?? { set: (fn: () => void, ms: number) => setTimeout(fn, ms), clear: (handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>) };
  let last: string | undefined;
  let pending: { handle: unknown; retry: boolean } | undefined;
  const flush = () => {
    pending = undefined;
    try {
      const file = currentWakeFile(s);
      const text = file ? JSON.stringify(file) : '';
      if (text === last) return;
      if (!write(s.paths.data, file)) {
        s.log.warn('wake helper file not updated, tried again soon');
        pending = { handle: timers.set(flush, WAKE_KEEP_AGAIN_MS), retry: true };
        return;
      }
      last = text;
    } catch (error) {
      pending = { handle: timers.set(flush, WAKE_KEEP_AGAIN_MS), retry: true };
      s.log.warn('wake helper file not kept', { error: String(error) });
    }
  };
  const later = () => {
    if (pending && !pending.retry) return;
    // Switching off or unpairing must not wait behind a failed write.
    if (pending) timers.clear(pending.handle);
    pending = { handle: timers.set(flush, WAKE_KEEP_DELAY_MS), retry: false };
  };
  const offs = [s.bus.on('device.upserted', later), s.bus.on('settings.updated', later), s.bus.on('numbers.changed', later)];
  flush();
  return () => {
    for (const off of offs) off();
    if (pending) timers.clear(pending.handle);
    pending = undefined;
  };
}

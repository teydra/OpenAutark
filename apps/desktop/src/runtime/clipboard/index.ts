// Shared clipboard (30.12.2026): a text or picture copied on one of a person's devices can be pasted on their others that are
// connected right now. Over the My ID's own lines: no queue, no server of ours. It stands in every company and works only in the process that
// speaks for the My ID, which alone sees devices online; the watcher runs only while there is one. A copy a password program
// marked never gets this far (resources/clipboard/). Owns: what is sent, taken and kept. Never: a menu, a text in a log.

import { randomUUID } from 'node:crypto';
import { unwatchFile, watchFile } from 'node:fs';
import type { RuntimeServices } from '../contracts.ts';
import type { OwnDevices } from '../person/own-devices.ts';
import { sealOf, type Seal } from '../person/seal.ts';
import { loopbackOnly } from '../root/test-network.ts';
import { Kept } from './kept.ts';
import { systemClipboard, type ClipSystem, type Watch } from './system.ts';

declare module '../contracts.ts' {
  interface RuntimeServices {
    /** This PC's part of the shared clipboard; missing = no My ID here, or a system without one. */
    clipboard?: SharedClipboard;
  }
}

/** Longer texts stay where they are. */
const MOST = 64 * 1024;
/** A picture comes from the script made small enough for one line of My ID: 360 KiB, here as base64. */
const MOST_PICTURE = 480 * 1024;
/** A PNG or JPEG as base64, and nothing that could end the line to the script. */
const PICTURE = /^(iVBOR|\/9j\/)[A-Za-z0-9+/]*={0,2}$/;
/** A copy made here just now is not overwritten by one still on its way; a program that sets the same text twice sends once. */
const FRESH_MS = 1_000;
const RETRY_MS = 60_000;

export interface SharedClipboard { on(): boolean; turn(on: boolean): void; stop(): void; readonly kept: Kept }
export interface ClipboardDeps {
  own: Pick<OwnDevices, 'devices' | 'sure' | 'send' | 'on' | 'changed'>;
  file: string;
  seal: Pick<Seal, 'seal' | 'open'>;
  system: ClipSystem;
  now: () => number;
  lookMs?: number;
}

export function sharedClipboard({ own, file, seal, system, now, lookMs = 1_500 }: ClipboardDeps): SharedClipboard {
  const kept = new Kept(file, seal);
  let watch: Watch | undefined;
  let died = -Infinity;
  // Starts in a row that never got to look: where the system forbids the script (a locked-down company PC) we give up.
  let misses = 0;
  // What is on this PC's clipboard as far as we know, whether it came from elsewhere, and when it was copied here.
  let current: string | undefined;
  let arrived = false;
  let at = -Infinity;

  const others = () => own.devices().filter((device) => device.online && own.sure(device.key));
  const fits = (data: unknown, picture: boolean): data is string => typeof data === 'string' && !!data
    && (picture ? data.length <= MOST_PICTURE && PICTURE.test(data) : Buffer.byteLength(data) <= MOST);
  const keep = (id: string, text: string, mine: boolean, picture: boolean) => { void kept.add({ id, text, mine, at: now(), ...(picture ? { picture } : {}) }).catch(() => undefined); };

  const halt = () => { watch?.stop(); watch = undefined; current = undefined; };
  const check = () => {
    if (!kept.on()) misses = 0; // switching it off and on tries again
    if (!kept.on() || !others().length) return halt();
    if (watch || misses >= 3 || now() - died < RETRY_MS) return;
    const mine: Watch = system({
      copied: (data, picture) => { if (watch === mine) copied(data, picture); },
      refused: () => { kept.refused(); },
      gone: (listened) => { if (watch === mine) { watch = undefined; died = now(); misses = listened ? 0 : misses + 1; } },
    }, kept.deaf());
    watch = mine;
  };

  /** null: something else is on the clipboard now – files, a password. */
  const copied = (data: string | null, picture = false) => {
    if (!kept.on()) return check();
    if (data === current && data !== null && (arrived || now() - at < FRESH_MS)) return; // our own write coming back
    current = data ?? undefined;
    arrived = false;
    at = now();
    if (!fits(data, picture)) return;
    const id = randomUUID();
    keep(id, data, true, picture);
    for (const device of others()) void own.send(device.key, 'clip', { id, type: picture ? 'image' : 'text', data }).catch(() => undefined);
  };

  const off = own.on('clip', ({ from, body }) => {
    const { id, type, data } = (body ?? {}) as { id?: unknown; type?: unknown; data?: unknown };
    const picture = type === 'image';
    if (!kept.on() || !own.sure(from) || !(picture || type === 'text') || !fits(data, picture)) return;
    check();
    if (!watch || data === current || (!arrived && now() - at < FRESH_MS)) return;
    current = data;
    arrived = true;
    watch.write(data, picture);
    keep(String(id), data, false, picture);
  });
  const offChanged = own.changed(check);
  watchFile(file, { persistent: false, interval: lookMs }, check); // the switch, flipped in another company's process
  check();

  return {
    kept,
    on: () => kept.on(),
    turn: (on) => { kept.turn(on); check(); },
    stop: () => { off(); offChanged(); unwatchFile(file, check); halt(); },
  };
}

/** For a My ID that just began here (person/start.ts). Only the app itself gets at the PC's clipboard: no test, no test profile. */
export function startClipboard(s: RuntimeServices, own: OwnDevices, notes: string, lookMs: number): SharedClipboard | undefined {
  const app = process.versions.electron !== undefined && s.host.kind === 'electron' && !loopbackOnly();
  const system = app ? systemClipboard(process.platform, s.paths.resources) : undefined;
  if (!system) return undefined;
  return sharedClipboard({ own, file: notes.replace(/\.my-id\.notes$/, '.clipboard'), seal: sealOf(s.host), system, now: () => s.clock.now(), lookMs });
}

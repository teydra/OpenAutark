// The files that wait for their way (24.12.2026; owner: "only a few kilobytes a day should go over this server"). Between two
// devices that reach each other straight, a file comes as its kind asks for it (bring). Where only the meeting server's
// tunnel is left, a larger one – and every file of a home project, they come in numbers – would stand in front of each
// message on that link, sent again whole after every break. So there the kind's write ends with Waits, and the file is noted
// here:
// - One piece at a time, small enough that a message never waits long behind it. What has a straight way comes first; over
//   the tunnel only what the day's share allows (folders/allowance.ts, one count with the synced folders), the smallest and
//   newest first, every fourth piece for the one that waits longest. A large one waits a day for a straight way before it
//   takes part in that: only who never has one gets it over the tunnel. A browser's sign-ins go before every file and wait
//   no day, because an agent works with them; they count in the share, as they may change every few minutes.
// - What is here of a file stays, over a dropped link and a restart. A file that only grew sends its new end.
// - A newer version of the same thing takes the waiting one's place.
// - A file whose bytes are here goes through its kind's own write again (Kind.arrived, or its line applied once more), which
//   finds them here; so what wins and what is kept beside is decided when it is put in place, by the one rule there is.
// - Nothing of it counts as failed. What waits longer than a moment is told per device: how many and how much is left in
//   Settings (waitingOf), their names in STATUS.md (waitingFiles). One that something else than its way holds up (a full
//   disk) is tried again more and more seldom and told apart, in STATUS.md only.
// - A file is noted only where something looks after it: while the sync stops there is no lane, so its thing fails as any
//   other and is asked for again.
// The rule stands here, the waiting files and their pieces in lane-files.ts.
// Owns: which file waits and how a kind asks for one. Never: decides who may have a file or which version wins.

import { rm, stat } from 'node:fs/promises';
import type { RuntimeServices } from '../../contracts.ts';
import { NoWay } from '../../flow/ways.ts';
import { pull, pullBytes, type Holder } from '../files/index.ts';
import { allowanceOf } from '../folders/allowance.ts';
import type { Wire } from './kinds/kind.ts';
import { withFileTransfer } from './lane-activity.ts';
import { Lane, type WaitingFile, type Want } from './lane-files.ts';
import type { DeviceSync } from './pull.ts';

/** Up to this size a file comes with its line on any way, like a message (a home project's never does: thousands of them). */
const SMALL = 256 * 1024;

/** Thrown by bring: the file waits for its way. Whoever wrote the thing hands it to `waitsForWay`; it did not fail. */
export class Waits extends Error {
  readonly want: Want;
  constructor(want: Want) { super('it waits for its way'); this.want = want; }
}

const lanes = new WeakMap<object, Lane>();
const stoppedAt = new WeakMap<RuntimeServices, number>();

/** Reading or applying a piece, not waiting for a link or the next day's allowance. */
export const laneBusy = (s: RuntimeServices): boolean => lanes.get(s)?.transferring === true;

/** Only when stopping: a resting company can come back to try again. Never a task time or a reason to wake a PC. */
export function filesAt(s: RuntimeServices): number | undefined {
  const lane = lanes.get(s);
  if (!lane) return stoppedAt.get(s);
  try { return lane.filesAt(); }
  catch (error) {
    s.log.warn('could not read when to try waiting files again', { error: String(error) });
    return s.clock.now() + 24 * 60 * 60_000; // still write the work state, and try again tomorrow
  }
}

/** Starts what waits on this device (sync/service.ts); returns the off switch. Without a data folder every file comes at once. */
export function startLane(sync: DeviceSync): () => void {
  const { s } = sync;
  if (!s.paths) return () => {};
  const lane = new Lane(sync);
  lanes.set(s, lane).set(s.db, lane);
  stoppedAt.delete(s);
  return () => {
    if (lanes.get(s) !== lane) return lane.stop();
    // The last work state is written after the mesh has closed. Keep only the time, not the queue.
    const at = filesAt(s);
    if (at !== undefined) stoppedAt.set(s, at);
    lane.stop();
    lanes.delete(s);
    lanes.delete(s.db);
  };
}

/** How many files wait here for a straight way to `device`, and what is left of them (health.ts); undefined: none. */
export const waitingOf = (db: RuntimeServices['db'], device: string): { files: number; bytes: number } | undefined => lanes.get(db)?.waiting().get(device);

/** The files here that wait for `device`, by name (health.ts). */
export const waitingFiles = (db: RuntimeServices['db'], device: string): WaitingFile[] => lanes.get(db)?.files(device) ?? [];

/** Whether `error` says that a file waits, and it is noted here (`wire`: the line to apply again when it came, from `from`). Without a lane (the sync stops) nothing holds it: it failed. */
export function waitsForWay(s: RuntimeServices, error: unknown, wire?: Wire, from?: string): boolean {
  const lane = lanes.get(s);
  if (!lane || !(error instanceof Waits)) return false;
  lane.wait(error.want, wire, from);
  return true;
}

/** Pulls a file and lets `place` put it in place (files/engine.ts pull); throws Waits when it has to wait for its way. */
export async function bring(s: RuntimeServices, want: Want, job: { temp(): string; place(temp: string): Promise<boolean | void> | boolean | void }): Promise<boolean> {
  const here = await lanes.get(s)?.file(want, job.temp());
  if (!here) return onItsWay(s, want, (holders) => pull({ sha: want.sha, size: want.size, holders, ...job }));
  try { return (await job.place(here)) !== false; } finally { await rm(here, { force: true }).catch(() => undefined); }
}

/** The same into memory (files/engine.ts pullBytes). */
export async function bringBytes(s: RuntimeServices, want: Want, max: number): Promise<Buffer> {
  return lanes.get(s)?.bytes(want) ?? onItsWay(s, want, (holders) => pullBytes({ sha: want.sha, size: want.size, max, holders }));
}

async function onItsWay<T>(s: RuntimeServices, want: Want, run: (holders: Holder[]) => Promise<T>): Promise<T> {
  const lane = want.kind !== 'home' && want.size !== undefined && want.size <= SMALL ? undefined : lanes.get(s);
  const allowance = allowanceOf(s);
  const waits = async () => new Waits({ ...want, old: want.base ? (await stat(want.base).catch(() => undefined))?.size : undefined });
  if (lane?.has(want)) throw await waits(); // its bytes come there already
  try {
    return await withFileTransfer(s, () => run(want.peers.map((peer) => ({ name: peer, get: async (offset, ask) => {
      if (lane && allowance.far(peer)) throw new Error('only the tunnel is left'); // also when the link moved there meanwhile
      return s.devices.call(peer, 'sync.file', { ...want.ask, offset, ...ask });
    } }))));
  } catch (error) {
    if (lane && error instanceof NoWay && want.peers.some((peer) => allowance.far(peer))) throw await waits();
    throw error;
  }
}

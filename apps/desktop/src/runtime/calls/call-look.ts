// One look at what a device shows in a call (tool call.look): the PC emits calls.look naming the device, that device's
// page grabs the pictures and answers with calls.lookFrame, and only an answer from the named device counts. The waiting
// is the one request/answer block (shared/flow/pending.ts). The pictures are passed on and kept nowhere.
// Owns: the looks that wait, per runtime. Never: who may look (the tool), who shows what (call-members.ts) or a picture.

import { pendingCalls, type PendingCalls } from '../../shared/flow/pending.ts';
import type { CallShareKind, LookFrame, LookTile } from '../../shared/model/call-share.ts';
import type { RuntimeServices } from '../contracts.ts';

/** How long a device has to answer; a look over several seconds gets those on top. */
export const LOOK_WAIT_MS = 8_000;

const looks = new WeakMap<object, PendingCalls<{ device: string }>>();

function waiting(services: object): PendingCalls<{ device: string }> {
  let found = looks.get(services);
  if (!found) {
    found = pendingCalls({ timers: { set: (run, ms) => setTimeout(run, ms), clear: (timer) => clearTimeout(timer as NodeJS.Timeout) } });
    looks.set(services, found);
  }
  return found;
}

/** Asks the device for its pictures; rejects when none came in time or the caller stopped. */
export function askFrames(services: RuntimeServices, ask: { callId: string; device: string; seconds: number; by: string; kind?: CallShareKind; tiles?: LookTile[]; away?: true }, signal?: AbortSignal): Promise<LookFrame[]> {
  const { callId, device, seconds, by, kind, tiles, away } = ask;
  const frames = Math.max(1, seconds); // 0: one picture now; n: one a second
  return waiting(services).call<LookFrame[]>(
    (requestId) => services.bus.emit('calls.look', { callId, requestId: Number(requestId), device, frames, by, ...(kind ? { kind } : {}), ...(tiles ? { tiles } : {}), ...(away ? { away } : {}) }),
    { meta: { device }, deadline: (tiles?.[0]?.startPhone ? 30_000 : LOOK_WAIT_MS) + seconds * 1_000, ...(signal ? { signal } : {}) },
  ).then((received) => received.filter((frame) => !kind || frame.kind === kind || (!away && frame.kind === undefined))); // local single-share pages also answer without a kind
}

/** A device's pictures for a look; false (dropped) when no look waits for them from this device. */
export function answerFrames(services: object, requestId: number, device: string, frames: LookFrame[]): boolean {
  const look = waiting(services);
  return look.metaOf(requestId)?.device === device && look.answer(requestId, frames);
}

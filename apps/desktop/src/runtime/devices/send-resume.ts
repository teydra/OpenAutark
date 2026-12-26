// R46 (live 21.11.2026: devices.send_file of a 163 MB zip stopped after about 2 MiB on a dropped link, with the link's
// own error and nothing kept): how the sending side of a transfer gets past a dropped link. A call that failed because
// the link went (not reachable, dropped while it ran, no answer in time – never a refusal) waits until that PC is online
// again (device.upserted; at most RESUME_MS, below the receiver's IDLE_MS that would drop the transfer) and asks again –
// a piece asks the receiver how much of the file it holds (`resume`, receive-file.ts) and the transfer goes on from
// there. A link that stays away ends the transfer with how far it got.
// Owns: the wait for the link and the give-up text. Never: polls on a timer of its own beyond one short gap between two
// tries while that PC is shown online, or decides where a file lands.

import { WorkforceError } from '../../shared/errors.ts';
import type { ToolContext } from '../tools/types.ts';
import { sizeText } from '../files/room.ts';

/** How long one dropped link may stay away before the transfer gives up (the receiver drops an idle one after 5 min). */
export const RESUME_MS = 4 * 60_000;
/** Between two tries while that PC is shown online (its link up, the call still failing). */
export const RETRY_GAP_MS = 5_000;
/** At most this many drops in one transfer; a link that drops more is no link to send over. */
export const MAX_DROPS = 30;

/** The receiver's answer to a 'files.put' call. */
export type PutAnswer = { path?: string; landing?: string; note?: string; files?: number; have?: number };
export type Put = (params: Record<string, unknown>, timeoutMs?: number) => Promise<PutAnswer>;

/** How far a transfer got: bytes of finished files (`base`) and of the one on its way (`file`), files sent so far. */
export interface Progress {
  deviceId: string; target: string; name: string; total: number; base: number; file: number;
  files?: number; sent: number; resumed?: number;
}

/** A failure of the link a later try may get past – not a refusal, a stop or a wrong argument. */
export const linkLost = (error: unknown): boolean =>
  error instanceof WorkforceError && !error.details?.refused && (error.code === 'unavailable' || error.code === 'timeout');

/** The text and error when a transfer gives up after a drop: how far it got, and why it cannot go on. */
export function gaveUp(progress: Progress, why: string, lost: boolean): WorkforceError {
  const done = progress.base + progress.file;
  const files = progress.files === undefined ? '' : ` (${progress.sent} of ${progress.files} files)`;
  const text = `The link to ${progress.target} dropped after ${sizeText(done)} of ${sizeText(progress.total)} of ${progress.name}${files}, and ${why}; ${progress.target} keeps nothing of it – send it again.`;
  return new WorkforceError(lost ? 'unavailable' : 'conflict', text, lost ? { details: { deviceId: progress.deviceId, reachable: false } } : undefined);
}

/** Resolves when `deviceId` turns online, or after `ms`; rejects when the call is stopped. */
function linkBack(ctx: ToolContext, deviceId: string, ms: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const off: Array<() => void> = [];
    const end = (then: () => void) => { for (const stop of off) stop(); then(); };
    const timer = setTimeout(() => end(resolve), ms);
    off.push(() => clearTimeout(timer));
    off.push(ctx.services.bus.on('device.upserted', (device) => { if (device.id === deviceId && device.status === 'online') end(resolve); }));
    const stop = () => end(() => reject(ctx.signal.reason ?? new WorkforceError('cancelled', 'Cancelled.')));
    ctx.signal.addEventListener('abort', stop, { once: true });
    off.push(() => ctx.signal.removeEventListener('abort', stop));
  });
}

/**
 * After a call of the transfer that failed with `error`: unless the link went, `error` as it is. Else waits for the
 * link and sends `params` again until an answer comes – `use` turns it into the result – or the link stays away
 * RESUME_MS (or drops more than MAX_DROPS times): then the give-up with how far it got.
 */
export async function afterDrop<R>(ctx: ToolContext, put: Put, progress: Progress, error: unknown, params: Record<string, unknown>, use: (answer: PutAnswer) => R): Promise<R> {
  if (!linkLost(error)) throw error;
  progress.resumed = (progress.resumed ?? 0) + 1;
  if (progress.resumed > MAX_DROPS) throw gaveUp(progress, `it dropped ${MAX_DROPS} times`, true);
  const deadline = Date.now() + RESUME_MS;
  for (let tries = 0; ; tries++) {
    ctx.signal.throwIfAborted();
    const left = deadline - Date.now();
    if (left <= 0) throw gaveUp(progress, `did not come back within ${Math.round(RESUME_MS / 60_000)} minutes`, true);
    if (!ctx.services.devices.online(progress.deviceId)) await linkBack(ctx, progress.deviceId, left);
    else if (tries) await linkBack(ctx, progress.deviceId, Math.min(RETRY_GAP_MS, left));
    if (!ctx.services.devices.online(progress.deviceId) && deadline - Date.now() <= 0) continue; // timed out: the give-up above
    let answer: PutAnswer;
    try {
      answer = await put(params);
    } catch (again) {
      if (linkLost(again)) continue;
      ctx.signal.throwIfAborted();
      const why = again instanceof WorkforceError && again.code === 'bad_request'
        ? `${progress.target} runs an older Autark that cannot go on with a transfer`
        : `it could not go on there (${again instanceof Error ? again.message : String(again)})`;
      throw gaveUp(progress, why, false);
    }
    return use(answer);
  }
}

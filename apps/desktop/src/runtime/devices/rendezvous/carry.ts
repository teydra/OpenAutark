// A leave carried to a PC of its person on an authenticated direct channel (22.12.2026, 2.1.118): the frame a courier sends (courier.ts:
// {t:'left', left, rows, told} as the first and only message after the courier proves its device key) and
// this PC's answer {t:'leftHeard'}, sent once it keeps the leave. Who brings it does not count: the leave is signed by a
// device of its person and names the devices it means (runtime/company/leave.ts).
// 23.12.2026: the same frame brings the goodbye of a single device (runtime/company/gone.ts) in `left`; an older PC does not
// know it, takes nothing and gives no answer.
// Owns: this frame, its answer and hearing one. Never: decides whether a leave is trusted, or acts on it.

import type { SignedRow } from '../../../shared/company/index.ts';
import type { Parting } from '../../company/parcels.ts';
import type { SecureChannel, SocketLike } from '../channel.ts';

export const LEFT_HEARD = 'leftHeard';
/** A leave of 64 devices with its rows and who has it stays below this. */
const MAX_FRAME = 15 * 1024;
/** The courier closes the tunnel once it has the answer: then the leave is acted on here; with one that does not, after this long. */
const CLOSE_MS = 10_000;

export interface Carried { left: unknown; rows?: unknown; told?: unknown }

/** The frame that brings `leave`; `rows` are left out where they do not fit (they help only a PC that does not know the signer). */
export function carryFrame(leave: Parting, rows: readonly SignedRow[], told: readonly string[]): string {
  const frame = JSON.stringify({ t: 'left', left: leave, rows, told });
  return frame.length <= MAX_FRAME ? frame : JSON.stringify({ t: 'left', left: leave });
}

/** What a tunnel's first frame carries, when it is a leave. */
export function carriedIn(data: Uint8Array, isText: boolean): Carried | undefined {
  if (!isText || data.length > MAX_FRAME) return undefined;
  try {
    const frame = JSON.parse(Buffer.from(data).toString('utf8')) as { t?: unknown } & Carried;
    return frame?.t === 'left' && frame.left !== undefined ? { left: frame.left, rows: frame.rows, told: frame.told } : undefined;
  } catch { return undefined; }
}

/**
 * Hands a carried leave to `take` and answers when it is kept here; a leave that is not taken gets no answer. `answered`
 * ends when the courier hung up, so it has the answer: the leave is acted on after that, since the company that goes takes
 * its connection to the meeting server with it, and the courier would look for this PC for a year.
 */
export async function hearCarried(tunnel: SocketLike, carried: Carried, take: (carried: Carried, answered: Promise<void>) => Promise<boolean>): Promise<void> {
  const answered = new Promise<void>((resolve) => {
    tunnel.onClose(() => resolve());
    setTimeout(() => { tunnel.close(); resolve(); }, CLOSE_MS).unref?.();
  });
  if (!await take(carried, answered).catch(() => false)) { tunnel.close(); return; }
  tunnel.send(JSON.stringify({ t: LEFT_HEARD }));
}

/** Whether a tunnel's text frame is the answer. */
export function isHeard(data: Uint8Array, isText: boolean): boolean {
  if (!isText || data.length > 1024) return false;
  try { return (JSON.parse(Buffer.from(data).toString('utf8')) as { t?: unknown } | null)?.t === LEFT_HEARD; } catch { return false; }
}

/** Only the courier's direct secure channel serves this one message. */
export function receiveParcel(channel: SecureChannel, take: (carried: Carried, answered: Promise<void>) => Promise<boolean>): void {
  const timer = setTimeout(() => channel.close(), CLOSE_MS);
  timer.unref?.();
  const answered = new Promise<void>((resolve) => channel.onClose(() => { clearTimeout(timer); resolve(); }));
  let first = true;
  channel.onMessage((value, bytes) => {
    if (!first || bytes > MAX_FRAME + 1024) { channel.close(); return; }
    first = false;
    const carried = carriedIn(Buffer.from(JSON.stringify(value)), true);
    if (!carried) { channel.close(); return; }
    void take(carried, answered).then((kept) => {
      if (!kept) channel.close();
      else return channel.send({ t: LEFT_HEARD });
    }).catch(() => channel.close());
  });
}

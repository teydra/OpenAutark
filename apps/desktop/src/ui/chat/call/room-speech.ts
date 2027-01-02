// The page's currently opted-in microphone. The PC's permission is never kept: a new
// connection starts without one and asks again (meeting/room-listening.ts).
// Owns: tagging a take, and the word to the PC that this page still shares. Never: granting the room access.

import type { SpeechReply } from '../../../shared/model/room-speech.ts';
import { LOUD } from './mic-voice.ts';

/** Quiet for so long, a sentence begun before the tap is over. */
const QUIET_MS = 4_000;
/** Readings come every 50 ms (METER_MS); after a gap nobody knows what was said in it. */
const GAP_MS = 500;
/** Twice this, and twice the way to the PC and back, must fit into its LEASE (calls/topics/page-there.ts). */
const BEAT_MS = 1_000;

interface Target { conversationId: string; chatRef?: string }
interface Share extends Target { callId: string; ticket: string }
interface Word { mark?: number; stamp?: number; quiet?: true }
let active: Share | undefined;
let quietFrom: number | undefined;
let readAt = 0;
let wasQuiet = false;

export function shareHere(share: Share): () => void {
  active = share;
  quietFrom = undefined;
  wasQuiet = false;
  return () => { if (active === share) active = undefined; };
}

export function speechTicket(listening: () => Target | undefined): string | undefined {
  if (!active) return;
  const chat = listening();
  if (chat?.conversationId === active.conversationId && chat.chatRef === active.chatRef) return active.ticket;
}

/** Each reading of this call's microphone (media-leg.ts; none: muted). Any loud one counts, also a fan: somebody may speak under it. */
export function roomHears(callId: string, level: number | undefined, now: number): void {
  if (wasQuiet || active?.callId !== callId) return;
  if (level === undefined || level >= LOUD) quietFrom = undefined;
  else if (quietFrom === undefined || now - readAt > GAP_MS) quietFrom = now;
  else wasQuiet = now - quietFrom >= QUIET_MS;
  readAt = now;
}

/** While the person shares, the PC hears so about every second, and at once for each sentence it holds: without that word none
 * goes out. `stamp`: the newest reply read here, first the one that granted it; each word names it, so the PC can tell a late word.
 * `over`: the PC let go of the permission. Returns the way to end it here; from then on this page says nothing more. */
export function keepSharing(share: Share, stamp: number | undefined, tell: (now: Word) => Promise<SpeechReply>, over: () => void, every = BEAT_MS): () => void {
  const release = shareHere(share);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let ended = false;
  const end = () => { ended = true; clearTimeout(timer); release(); };
  const later = () => { timer = setTimeout(() => void beat(), every); };
  const beat = async (mark?: number): Promise<void> => {
    const reply = await tell({ ...(mark ? { mark } : {}), ...(stamp ? { stamp } : {}), ...(wasQuiet ? { quiet: true as const } : {}) }).catch(() => undefined);
    if (ended) return;
    if (reply?.active === false) { end(); over(); return; }
    stamp = reply?.stamp ?? stamp;
    if (reply?.mark && reply.mark !== mark) return beat(reply.mark);
    later();
  };
  later();
  return end;
}

/** A rejected, lost or unacknowledged stop must not leave the PC listening.
 * The caller captures the one link on which the permission was granted. */
export async function endSharing(stop: () => Promise<{ active: boolean }>, drop: () => void, ms = 2000): Promise<void> {
  let cancel: (() => void) | undefined;
  try {
    const timeout = new Promise<undefined>((resolve) => {
      const timer = setTimeout(resolve, ms);
      cancel = () => clearTimeout(timer);
    });
    const reply = await Promise.race([stop(), timeout]);
    if (reply?.active === false) return;
  } catch { /* even a busy server may have accepted the grant */ }
  finally { cancel?.(); }
  drop();
}

// A microphone's way onto a call's connection: another one is picked, opens, takes the line and is adopted – or it is closed
// again. A hang-up can fall into any moment of that, and on a connection that closes meanwhile the browser may never say how the
// swap ended, so each microphone on its way is known here until it is adopted, and a hang-up closes them all at once.
// Owns: the sender the microphone goes out on, the microphones on their way there, and the watch on the one in use. Never:
// that microphone itself, or which connection is the call's (media-leg.ts).

import { audioChoice, inputConstraints, rememberAudio } from './audio-devices.ts';
import { whenEnded } from './gone-devices.ts';
import type { LegPeer, LegSender } from './leg-peer.ts';
import { callMuted } from './mute.ts';

/** The sender of a connection's sound; undefined where there is none. */
export function audioSender(peer: LegPeer | null): LegSender | undefined {
  return peer?.getSenders?.().find((one) => one.track?.kind === 'audio');
}

/** An ended microphone's successor: the chosen one, the default when that one does not open. `take` puts it in use and says
 *  whether it did; the choice is forgotten only then. Neither opens: it rejects, and the choice stays. */
async function openAgain(open: Open, take: (next: MediaStream) => Promise<boolean>): Promise<void> {
  const input = audioChoice().input;
  let other = false;
  const next = await open(inputConstraints(input)).catch((error: unknown) => {
    if (!input) throw error;
    other = true;
    return open(inputConstraints(undefined));
  });
  if (await take(next) && other && audioChoice().input === input) rememberAudio({ input: undefined });
}

type Open = (constraints: MediaTrackConstraints) => Promise<MediaStream>;
type Take = (next: MediaStream, wanted: boolean) => Promise<boolean>;

export class MicLine {
  private readonly coming = new Set<MediaStreamTrack>();
  private unwatch?: () => void;
  private readonly open: Open;
  private readonly take: Take;
  private picks = 0;
  private picking = false;
  private retry = false;

  constructor(open: Open, take: Take) {
    this.open = open;
    this.take = take;
  }

  /** A slow explicit pick wins over the ended timer. If it fails, do not lose the deferred recovery. */
  async pick(input: string | undefined): Promise<void> {
    const pick = ++this.picks;
    this.picking = true;
    try {
      await this.take(await this.open(inputConstraints(input)), pick === this.picks);
    } finally {
      if (pick === this.picks) {
        this.picking = false;
        if (this.retry) this.again();
      }
    }
  }

  watch(stream: MediaStream): void {
    this.unwatch?.();
    this.retry = false;
    this.unwatch = whenEnded(stream, () => this.again());
  }

  private again(): void {
    if (this.picking) { this.retry = true; return; }
    this.retry = false;
    const pick = ++this.picks;
    void openAgain(this.open, (next) => this.take(next, pick === this.picks)).catch(() => undefined);
  }

  /**
   * Puts `next` on `peer`'s line and hands it to `use` in that same step, so no hang-up falls between the two and misses it.
   * False: not `wanted`, nowhere to go or no longer `open` (hung up), and it is closed.
   */
  async put(peer: LegPeer | null, next: MediaStream, wanted: boolean, open: () => boolean, use: () => void): Promise<boolean> {
    const tracks = next.getAudioTracks();
    const [track] = tracks;
    const sender = audioSender(peer);
    let used = false;
    for (const one of tracks) this.coming.add(one);
    try {
      if (!wanted || !open() || !track || !sender) return false;
      track.enabled = !callMuted.peek();
      await sender.replaceTrack(track);
      track.enabled = !callMuted.peek(); // Mute during the swap reached the old one alone
      used = open();
      if (used) use();
      return used;
    } finally {
      for (const one of tracks) { this.coming.delete(one); if (!used) one.stop(); } // else it stays open with nobody to close it
    }
  }

  /** The connection of now carries the microphone of now: a renewed connection and another microphone can cross. */
  carry(peer: LegPeer | null, stream: MediaStream | null): void {
    const track = stream?.getAudioTracks()[0];
    const sender = audioSender(peer);
    if (track && sender && sender.track !== track) void sender.replaceTrack(track).catch(() => undefined);
  }

  /** Hung up: no microphone on its way stays open, and the one in use is watched no longer. */
  close(): void {
    this.retry = false;
    this.picks++;
    this.unwatch?.();
    for (const track of this.coming) track.stop();
  }
}

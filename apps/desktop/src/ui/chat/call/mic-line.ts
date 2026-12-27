// A microphone's way onto a call's connection: another one is picked, opens, takes the line and is adopted – or it is closed
// again. A hang-up can fall into any moment of that, and on a connection that closes meanwhile the browser may never say how the
// swap ended, so each microphone on its way is known here until it is adopted, and a hang-up closes them all at once.
// Owns: the sender the microphone goes out on, and the microphones on their way there. Never: the microphone in use, or which
// connection is the call's (media-leg.ts).

import type { LegPeer, LegSender } from './leg-peer.ts';
import { callMuted } from './mute.ts';

/** The sender of a connection's sound; undefined where there is none. */
export function audioSender(peer: LegPeer | null): LegSender | undefined {
  return peer?.getSenders?.().find((one) => one.track?.kind === 'audio');
}

export class MicLine {
  private readonly coming = new Set<MediaStreamTrack>();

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

  /** Hung up: no microphone on its way stays open. */
  close(): void {
    for (const track of this.coming) track.stop();
  }
}

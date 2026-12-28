// A microphone's way onto a call's connection: another one is picked, opens, takes the line and is adopted – or it is closed
// again. A hang-up can fall into any moment of that, and on a connection that closes meanwhile the browser may never say how the
// swap ended, so each microphone on its way is known here until it is adopted, and a hang-up closes them all at once.
// The choice names the microphone in use: one picked while the first still opens takes over right after it, and one that does
// not open gives the choice back. In between (`settled`) nobody can say whose microphone is heard.
// Owns: the sender the microphone goes out on, the microphones on their way there, and the watch on the one in use. Never:
// that microphone itself, or which connection is the call's (media-leg.ts).

import { choiceNow, inputConstraints, rememberAudio } from './audio-devices.ts';
import { microphoneChanged } from './call-sound.ts';
import { whenEnded } from './gone-devices.ts';
import type { LegPeer, LegSender } from './leg-peer.ts';
import { callMuted } from './mute.ts';

/** The sender of a connection's sound; undefined where there is none. */
export function audioSender(peer: LegPeer | null): LegSender | undefined {
  return peer?.getSenders?.().find((one) => one.track?.kind === 'audio');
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
  /** The one in use ended, and none has taken over yet. */
  private retry = false;
  private over = false;
  /** What the microphone in use was opened with; undefined: the default. */
  private used: string | undefined;
  private carries = false;
  private begin!: (first: Promise<void>) => void;
  private readonly begun = new Promise<void>((done) => { this.begin = done; });

  constructor(open: Open, take: Take) {
    this.open = open;
    this.take = take;
    this.begun.catch(() => undefined); // perhaps nobody picked one so early
  }

  /** The call's first microphone; it goes on the line before `start`. */
  async first(): Promise<MediaStream> {
    const { next, input, forget } = await this.openChosen();
    this.used = input;
    forget();
    return next;
  }

  /** The first microphone is on the line. Another one picked meanwhile takes over from it now. */
  start(): void {
    this.carries = true;
    this.begin(this.settled() ? Promise.resolve() : this.pick(choiceNow().input));
    if (this.retry) this.again(); // it ended before it had a line
  }

  /** Looked at all the time: a microphone picked in another window takes over here too. */
  follow(): void {
    if (this.carries && !this.picking && !this.settled()) void this.pick(choiceNow().input).catch(() => undefined);
  }

  /** A slow explicit pick wins over the ended timer. If it fails, do not lose the deferred recovery. */
  async pick(input: string | undefined): Promise<void> {
    if (!this.carries) return this.begun; // `start` looks at the choice
    const pick = ++this.picks;
    this.picking = true;
    try {
      const next = await this.open(inputConstraints(input));
      await this.bring(next, input, pick === this.picks && this.chosen(input)); // else another one is picked already, perhaps in another window
    } finally {
      const last = pick === this.picks;
      if (last) this.picking = false;
      if (last && !this.settled() && this.chosen(input)) rememberAudio({ input: this.used }); // it did not open: the old one goes on (after a hang-up no pick is the last)
      if (last && this.retry) this.again();
    }
  }

  /** The choice names the microphone in use: neither a pick on its way nor a change made elsewhere. */
  settled(): boolean {
    return choiceNow().input === this.used;
  }

  private chosen(input: string | undefined): boolean { return choiceNow().input === (input || undefined); }

  private async bring(next: MediaStream, input: string | undefined, wanted: boolean): Promise<boolean> {
    const took = await this.take(next, wanted);
    if (took) this.used = input || undefined;
    return took;
  }

  watch(stream: MediaStream): void {
    this.unwatch?.();
    this.retry = false;
    this.unwatch = whenEnded(stream, () => this.again());
  }

  private again(): void {
    this.retry = true;
    if (this.carries && !this.picking) void this.reopen(++this.picks).catch(() => undefined);
  }

  /** An ended microphone's successor. */
  private async reopen(pick: number): Promise<void> {
    const { next, input, forget } = await this.openChosen();
    if (await this.bring(next, input, pick === this.picks)) forget();
  }

  /** The chosen microphone, the default when that one does not open. The choice is forgotten (`forget`) only once the default
   *  is in use, and never a newer one. Neither opens: it rejects, and the choice stays. */
  private async openChosen(): Promise<{ next: MediaStream; input?: string; forget(): void }> {
    const { input } = choiceNow();
    try {
      return { next: await this.open(inputConstraints(input)), input, forget: () => undefined };
    } catch (error) {
      if (!input || this.over) throw error;
      return { next: await this.open(inputConstraints(undefined)), forget: () => { if (choiceNow().input === input) rememberAudio({ input: undefined }); } };
    }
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
      microphoneChanged();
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
    this.over = true;
    this.retry = false;
    this.picks++;
    this.begin(Promise.resolve());
    this.unwatch?.();
    microphoneChanged();
    for (const track of this.coming) track.stop();
  }
}

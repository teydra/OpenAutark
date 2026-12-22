// What the person heard of a live voice's answers. The provider only knows what it said; the sound runs from it straight to
// the person's device, so the marks rest on what is known here: a cut (nothing plays after it) and the device's word that no
// sound comes out there (PLAYBACK). Words said into that silence are kept, so the voice can say them again.
// Owns: the marks of the running answer and the words lost. Never: the cut itself or the repair (the device's leg).

/** Of the words lost to silence, the newest this many characters are said again. */
const LOST_CHARS = 600;

export class HeardMark {
  private still = false;
  private cutAt: number | undefined;
  private lost = '';

  /** The running answer was cut after `chars` characters of it. */
  cut(chars: number): void { this.cutAt ??= chars; }

  /** An answer ended: `heardChars` if the person did not hear all of it, as far as anyone knows. */
  take(text: string): { heardChars?: number } {
    const heardChars = this.still ? 0 : this.cutAt;
    this.cutAt = undefined;
    if (this.still && text) this.lost = `${this.lost} ${text}`.trim().slice(-LOST_CHARS);
    return heardChars === undefined ? {} : { heardChars };
  }

  /** The device's sound stands still or plays again; back again it returns the words nobody heard. */
  playback(still: boolean): string {
    this.still = still;
    if (still) return '';
    const lost = this.lost;
    this.lost = '';
    return lost;
  }
}

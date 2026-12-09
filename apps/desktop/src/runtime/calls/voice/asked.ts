// Whether a Live voice's answer was asked for. Something asks for one: the greeting at the start, the person's words, a post it
// is told to pass on (tell). A status note (inform) asks for none – an answer that begins with nothing new asked is the voice
// speaking on its own ("one moment…"): heard, never kept as a line of the call or the chat (voice-events.ts).
// Owns: this one flag pair. Never: what happens to the answer.

export class Asked {
  private open = true; // the greeting
  private mine = true;

  /** The person speaks, or the voice is told something to say. */
  ask(): void { this.open = true; }

  /** An answer begins: it takes the ask. */
  begin(): void { this.mine = this.open; this.open = false; }

  /** The answer ends: `unasked: true` for one nobody asked for, else nothing to add. */
  mark(answered: boolean): { unasked?: true } { return answered && !this.mine ? { unasked: true } : {}; }
}

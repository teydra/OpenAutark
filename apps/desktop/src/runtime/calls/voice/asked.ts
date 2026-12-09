// Whether a Live voice's answer was asked for. Something asks for one: the greeting at the start, the person's words, a post it
// is told to pass on (tell). A status note (inform) asks for none – an answer that ends with nothing asked since the last
// answer is the voice speaking on its own ("one moment…"): heard, never kept as a line of the call or the chat (voice-events.ts).
// Decided when the answer ENDS: the person's transcript may arrive after the voice began, or only with their turn.done.
// Owns: this one flag. Never: what happens to the answer.

export class Asked {
  private asked = true; // the greeting

  /** The person speaks, or the voice is told something to say. */
  ask(): void { this.asked = true; }

  /** An answer ends: `unasked: true` if nothing asked since the last one ended, else nothing to add. */
  mark(): { unasked?: true } {
    const unasked = !this.asked;
    this.asked = false;
    return unasked ? { unasked: true } : {};
  }
}

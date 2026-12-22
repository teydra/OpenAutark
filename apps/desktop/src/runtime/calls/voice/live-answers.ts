// What an answer of a Live voice is worth (live-webrtc.ts). Asked: did anyone ask for it, or is it a filler? Hush: is it made
// up? A voice that handed a question about a video on sometimes starts to answer it before the agent has looked, whatever its
// instructions say: "Sure. Autark. … Correction: the code word is Pepper" (22.12.2026, real calls).
// Owns: these two judgements. Never: a socket, or the leg's sound.

/**
 * Whether a Live voice's answer was asked for (the greeting, the person's words, a post to pass on); a status note asks for
 * none. Decided when the answer ends: an unasked answer is a filler, heard but never kept (voice-events.ts).
 */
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

/** How long the agent's answer waits for the voice to end its own sentence; then the voice gets it all the same. */
export const HUSH_WAIT_MS = 3_000;

/** In the middle of a sentence that is more than "Sure." or "One moment, please.": the beginning of an answer. */
export function midAnswer(said: string): boolean {
  const last = said.trim().split(/(?<=[.!?…。])\s+/u);
  return !/[.!?…。]["”')]*$/u.test(said.trim()) && (last.length > 1 || said.trim().split(/\s+/).length > 4);
}

/**
 * From an agent's look at what the person asked about until its answer: nothing the voice says of its own is played or kept.
 * The answer waits until the voice has ended its sentence, and the sound comes back with the words after that. While the
 * voice passes an agent's answer on, a further look (a question with a pause in it: "Look at Mia and Kim. What do they say?")
 * silences nothing: those words are true (22.12.2026, real call: it was cut after "Mia's says Anchor two").
 */
export class Hush {
  on = false;
  private passed = false;
  private told = false;
  private readonly held: string[] = [];
  private at = -1; // from an agent's answer handed to the voice until it said it: how much it had said before

  /** The person's words went to the agent. */
  pass(): void { this.passed = true; }

  /** The agent looks; true: the voice is silent from now on. */
  begin(): boolean {
    if (!this.passed || this.on || this.at >= 0) return false;
    this.on = true;
    return true;
  }

  /** The agent's answer: what the voice gets now, after its words so far (`saying`). */
  answer(text: string, saying: string): string[] {
    this.passed = false;
    if (!this.on) return this.hand([text], saying);
    this.held.push(text);
    return this.due(saying);
  }

  /** What waited and the voice gets now. */
  due(saying: string): string[] {
    if (!this.held.length || midAnswer(saying)) return [];
    this.told = true;
    return this.hand(this.held.splice(0), saying);
  }

  private hand(answers: string[], saying: string): string[] {
    if (answers.length) this.at = saying.length;
    return answers;
  }

  /** The voice's own answer ended after `said`: with words after an agent's answer it has passed that on. */
  spoken(said: string): void { if (this.at >= 0) this.at = said.length > this.at ? -1 : 0; }

  /** The voice has the agent's answer: its next words are true. */
  get over(): boolean { return this.on && this.told; }

  /** It ends; what still waited. */
  end(saying: string): string[] {
    this.on = this.told = false;
    return this.hand(this.held.splice(0), saying);
  }

  /** A stop: an answer that waited, or is being passed on, is not wanted any more. */
  drop(): void { this.end(''); this.at = -1; }
}

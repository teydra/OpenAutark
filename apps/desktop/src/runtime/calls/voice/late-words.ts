// Whether words a Live sideband (live-webrtc.ts) reports now belong to an utterance the voice has already begun to answer:
// Live answers while the person still talks, and a transcript can come after the answer it caused. Two dialects, two signs –
//  - with turn events (codex): an answer that began before the person's turn was done leaves that turn open; what comes until
//    its turn.done is the rest of it. Once that turn is done, the next words are new, however soon they come.
//  - without (public): the fragments' start_ms on the session's timeline (GPT-Live reference: fragments of both sides can
//    interleave). Words said before an answer began are late for it; without start_ms nothing counts as late.
// In doubt words are new: a late line taken for new wakes a stopped agent once too often, a new one taken for late leaves it
// asleep.
// Owns: that judgement. Never: the words themselves, or what follows from it (live/voice-events.ts, live/bridge.ts).

const STARTS_KEPT = 8;
const WORDS = /[\p{L}\p{N}]/u;

const startOf = (event: Record<string, unknown>): number | undefined => (typeof event.start_ms === 'number' ? event.start_ms : undefined);

export class LateWords {
  /** The provider reports turns (codex): an answer ends with its turn.done, not when the person starts talking. */
  turns = false;
  /** The answers begun while the person's turn, the one they answer, was not done yet. */
  private open = 0;
  /** That turn was done, and no word of a next one has come: the next answer is to a whole turn. */
  private whole = false;
  /** Words came since the last answer began or the last turn was done. */
  private talked = false;
  /** The person's turn.created came, its turn.done not yet. */
  private running = false;
  /** This session reports the person's turn.created: an answer without one, and without words, is the voice's own. */
  private announced = false;
  /** start_ms of the newest words not reported yet; null: one of them came without. */
  private spokenAt: number | null | undefined;
  /** start_ms of the answers begun, newest last. */
  private readonly starts: Array<number | undefined> = [];

  /** A fragment of the person's words. */
  words(text: string, event: Record<string, unknown>): void {
    if (!WORDS.test(text)) return; // a lone "." is no new turn
    this.whole = false;
    this.talked = true;
    const at = startOf(event);
    this.spokenAt = at === undefined || this.spokenAt === null ? null : Math.max(this.spokenAt ?? at, at);
  }

  /** A turn.created: a second one of the person's before the first is done is another turn. */
  turnBegan(role: unknown): void {
    this.turns = true;
    if (role !== 'user') return;
    if (this.running) this.open = 0;
    this.running = true;
    this.announced = true;
  }

  /** The person's turn.done, after its words were reported. Live splits a turn: a lone "." ends none. */
  turnDone(transcript: string): void {
    this.running = false;
    if (transcript && !WORDS.test(transcript)) return;
    this.whole = !this.open; // an open one has its answer already
    this.open = 0;
    this.talked = false;
  }

  /** An answer begins, with the event that shows it. */
  answerBegan(event: Record<string, unknown>): void {
    const own = this.announced && !this.running && !this.talked && !this.open;
    this.open = this.whole || own ? 0 : this.open + 1;
    this.whole = false;
    this.talked = false;
    this.starts.push(startOf(event));
    if (this.starts.length > STARTS_KEPT) this.starts.shift();
  }

  /** The sideband was away: a turn.done may have been missed. */
  missed(): void {
    this.open = 0;
    this.running = false;
  }

  /**
   * The words so far are reported now: the n-th last begun answer had taken their utterance up already (1: the newest), or
   * undefined for new words. `starting`: a next answer begins with them.
   */
  answered(starting: boolean): number | undefined {
    const at = this.spokenAt;
    this.spokenAt = undefined;
    if (this.turns) return starting ? undefined : this.open || undefined;
    if (typeof at !== 'number') return undefined;
    let n = 0;
    for (const start of [...this.starts].reverse()) {
      if (start === undefined || at >= start) break;
      n++;
    }
    return n || undefined;
  }
}

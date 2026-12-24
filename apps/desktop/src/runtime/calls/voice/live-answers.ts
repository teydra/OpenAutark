// What an answer of a Live voice is worth (live-webrtc.ts). Asked: did anyone ask for it, or is it a filler? Hush: is it made
// up? A voice that handed a question about a video on sometimes starts to answer it before the agent has looked, whatever its
// instructions say: "Sure. Autark. … Correction: the code word is Pepper" (22.12.2026, real calls). SpokeOn: did the person
// speak on before they could hear it?
// Owns: these judgements. Never: a socket, or the leg's sound.

import type { Later } from './last-words.ts';

/**
 * Whether a Live voice's answer was asked for (the greeting, the person's words, a post to pass on); a status note asks for
 * none. Decided when the answer ends: an unasked answer is a filler: in the call's transcript, but no line for the agents (voice-events.ts).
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
/** How long the voice has to begin the answer it was given before it gets it once more; the slowest begin measured is 2.4 s. */
export const BEGIN_WAIT_MS = 5_000;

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
 * The voice does not know that it is silent: what it said there it takes for said. So it is told with the answer; else it says
 * "Correction: …", or nothing at all when it had said the same (23.12.2026, real call).
 */
export class Hush {
  on = false;
  private passed = false;
  private told = false;
  looked = false; // an agent looked, and its answer has not come yet
  private readonly held: string[] = [];
  private unheard = false; // the voice said something in the silence and takes it for heard
  private handed = ''; // the newest answer it got
  private at = -1; // from an agent's answer handed to the voice until it said it: how much it had said before

  /** The person's words went to the agent. */
  pass(): void { this.passed = true; }

  /** The agent looks; true: the voice is silent from now on. */
  begin(): boolean {
    if (this.passed) this.looked = true;
    if (!this.passed || this.on || this.at >= 0) return false;
    this.on = true;
    return true;
  }

  /** The agent's answer: what the voice gets now, after its words so far (`saying`). */
  answer(text: string, saying: string): string[] {
    this.passed = this.looked = false;
    if (!this.on) return this.hand([text], saying);
    this.held.push(text);
    return this.due(saying);
  }

  /** The voice says something. */
  says(text: string): void { if (this.on && !this.told && /[\p{L}\p{N}]/u.test(text)) this.unheard = true; }

  /** What waited and the voice gets now. */
  due(saying: string): string[] {
    if (!this.held.length || midAnswer(saying)) return [];
    this.told = true;
    return this.hand(this.held.splice(0), saying);
  }

  private hand(answers: string[], saying: string): string[] {
    if (!answers.length) return answers;
    this.at = saying.length;
    this.handed = answers.join('\n');
    if (!this.unheard) return answers;
    this.unheard = false;
    return [unheardNote(this.handed)];
  }

  /** The silence is over and the voice, which has the answer, said nothing: the answer once more. */
  unsaid(): string[] { return this.over ? [unsaidNote(this.handed)] : []; }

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
  drop(): void { this.end(''); this.at = -1; this.unheard = false; }
}

/** With an answer that follows words the voice said into the silence. */
export const unheardNote = (answer: string): string => `My sound was off while my full turn looked: nobody heard my last words. I say this answer now as the first they hear, even if I just said the same; it corrects nothing, and I do not mention my sound: ${answer}`;
/** … and once more when it said nothing after it. */
export const unsaidNote = (answer: string): string => `They still wait and have heard no answer. I say it now: ${answer}`;

/** How long after the person's last word an answer they spoke over still waits for those words to go to the agent (measured: 0.4 to 1.9 s). */
export const SPOKE_ON_MS = 2_500;
/** … and how long it then waits for the agent's next answer, before it is said alone. */
export const NEXT_ANSWER_MS = 15_000;

/**
 * An agent's answer to a look that comes while the person is still speaking: "Look at Sam's screen … what is the code word on
 * it?" Said at once, the voice read the first answer out for 8 s before it handed the rest of the question over, or took it for
 * all there is and never did (23.12.2026, real calls). So it waits. Their words go to the agent: the voice gets it with the next
 * answer, not before – a voice that knew it began to say it, and the agent's next look cut it off. They do not: it is said after all.
 */
export class SpokeOn {
  private readonly held: string[] = [];
  private timer: { stop(): void } | null = null;
  private ms = SPOKE_ON_MS;
  private readonly later: Later;
  private readonly say: (text: string) => void;

  constructor(wait: Later, say: (text: string) => void) { this.later = wait; this.say = say; }

  hold(text: string): void { this.held.push(text); this.ms = SPOKE_ON_MS; this.word(); }

  /** Another word of theirs: the wait starts again. */
  word(): void {
    if (!this.held.length) return;
    this.timer?.stop();
    this.timer = this.later(this.ms, () => { for (const text of this.take()) this.say(text); });
  }

  /** Their words went to the agent: it waits for the next answer, or until none came. */
  passed(): void { if (this.held.length) { this.ms = NEXT_ANSWER_MS; this.word(); } }

  /** The next answer, with what waited for it. */
  with(answer: string): string {
    const held = this.take();
    return held.length ? spokeOnNote(held.join('\n'), answer) : answer;
  }

  /** What waited, and nothing waits any more. */
  take(): string[] {
    this.timer?.stop();
    this.timer = null;
    this.ms = SPOKE_ON_MS;
    return this.held.splice(0);
  }
}

export const spokeOnNote = (first: string, next: string): string => `${next}\nThey spoke on before they could hear the answer before it, so they do not know it: ${first}\nI say what they asked for, each thing once.`;

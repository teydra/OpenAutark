// Which of a Codex turn's agent messages are its answer. Owns: the choice between completed, streamed and commentary text (turn.ts calls it once the turn ended).

/** The turn's agent messages by item id: all text seen, the text of those Codex completed, and which were commentary. */
export interface CodexMessages {
  texts: ReadonlyMap<string, string>;
  done: ReadonlyMap<string, string>;
  commentary: ReadonlySet<string>;
}

/**
 * B-080: the completed answers (as Codex keeps them in its thread); the streamed deltas only when none completed.
 * A helper turn has no tools, so a model that wrote its whole answer as a commentary message (18.11.2026, a call's voice:
 * the line went unanswered and nothing was passed on) answered with it.
 * `completedOnly` (EngineTurnInput.finalResultOnly): only the text of item/completed counts, for that commentary too, so a
 * provisional command of an abandoned attempt never outranks a completed answer; '' when nothing completed.
 */
export function codexAnswer({ texts, done, commentary }: CodexMessages, of: { helper: boolean; completedOnly: boolean }): string {
  const available = [...(of.completedOnly ? done : texts).entries()];
  const final = available.filter(([id]) => !commentary.has(id));
  const answers = of.helper && !final.some(([, part]) => part.trim()) ? available : final;
  const kept = answers.some(([id]) => done.has(id)) ? answers.filter(([id]) => done.has(id)) : answers;
  return kept.map(([, part]) => part).filter(Boolean).join('\n\n');
}

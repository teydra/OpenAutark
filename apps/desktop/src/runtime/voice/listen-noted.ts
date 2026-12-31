// One recording heard for its words and the notes on them (shared/voice/heard.ts). OpenAI's filter stops some of these
// answers, also on harmless recordings (AnswerBlocked). That ends the request: it goes to no other login and no other model.
// The words alone are asked for once instead, and the agent reads that the notes are missing. Stopped again, or not heard:
// nothing more is asked, and the plain service's words stay (BLOCKED).
// Owns: that order. Never: which model hears, what is asked (shared/voice/retake-prompt.ts), or a word of an answer that was stopped.

import { WorkforceError } from '../../shared/errors.ts';
import { readAnswer, readWords, withNote } from '../../shared/voice/heard.ts';
import type { MarkedText } from '../../shared/voice/marks.ts';
import { notesMissing } from '../../shared/voice/notes.ts';
import { doubtedWords } from '../../shared/voice/not-transcript.ts';
import { RETAKE_SYSTEM, WORDS_FORM, WORDS_SYSTEM } from '../../shared/voice/retake-prompt.ts';
import type { Listener, ListenInput } from '../decision/listener.ts';
import { AnswerBlocked } from '../engines/lean-codex.ts';
import { listenWords } from './listen-transcribe.ts';

/** The reason logged when a filter stopped the answer and the words alone did not come either. */
export const BLOCKED = 'a filter of the model\'s provider stopped the answer (the plain text stays)';

/** What is heard: `prompt` writes the ask in the form it is given, `fast` is the plain service's text, `part` the piece of a long recording. */
export interface NotedAsk { input: Omit<ListenInput, 'system' | 'prompt'>; prompt: (form?: string) => string; fast: string; part?: number }

/** The words with their notes; the words alone where a filter stopped that; else a throw (BLOCKED, or why it was not heard). */
export async function listenNoted(listen: Listener, { input, prompt, fast, part }: NotedAsk): Promise<MarkedText> {
  try {
    // 2.1.84: an answer about the recording is no text unless the fast one says the same – then the fast one stays
    return await listenWords(listen, { ...input, system: RETAKE_SYSTEM, prompt: prompt() }, (answer) => readAnswer(answer, fast));
  } catch (error) {
    if (!(error instanceof AnswerBlocked)) {
      const doubted = fast.trim() ? undefined : doubtedWords(error); // nothing heard before: words a person may have said stand
      if (doubted === undefined) throw error;
      return { text: doubted };
    }
  }
  try {
    const words = await listen({ ...input, system: WORDS_SYSTEM, prompt: prompt(WORDS_FORM) });
    return withNote(readWords(words.text, fast), notesMissing(part));
  } catch (error) {
    input.signal?.throwIfAborted();
    throw new WorkforceError('unavailable', BLOCKED, { cause: error });
  }
}

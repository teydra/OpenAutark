// What was heard of a take as marked text (dictation.ts): one answer of voice.transcribe with its unsure places and the
// stamps a hearing model set, and, once the whole take is heard, the stamps its samples say by themselves (C30).
// Owns: these two steps. Never: hears, measures (shared/voice/stamps.ts) or joins the pieces (take-pieces.ts).

import type { ResultOf } from '../../shared/api/methods.ts';
import { cleanMarks, type MarkedText } from '../../shared/voice/marks.ts';
import { measuredStamps, type SpokenPiece, type TakeSound } from '../../shared/voice/stamps.ts';

/** An answer of voice.transcribe as text with its marks; '' for none. */
export function markedOf(heard: ResultOf<'voice.transcribe'> | undefined): MarkedText {
  const text = typeof heard?.text === 'string' ? heard.text : '';
  const marks = cleanMarks(text, { uncertain: heard?.marks, stamps: heard?.stamps });
  return marks ? { text, marks } : { text };
}

/** The heard pieces with what their samples say as stamps beside the text – measured against the whole take, so only at its end. */
export function stamped(pieces: ReadonlyArray<{ heard?: MarkedText; sound?: TakeSound; words?: SpokenPiece['words'] }>): MarkedText[] {
  const heard = pieces.flatMap((piece) => (piece.heard ? [{ ...piece.heard, sound: piece.sound, words: piece.words }] : []));
  const measured = measuredStamps(heard);
  return heard.map(({ text, marks }, index) => ({ text, marks: cleanMarks(text, { ...marks, stamps: [...measured[index], ...(marks?.stamps ?? [])] }) }));
}

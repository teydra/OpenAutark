// A take that something else at this PC hears while it is recorded (dictation-take.ts LiveEar): it starts before the microphone opens, so that
// both hear the same words, and what it heard stands in for hearing the recorded pieces. Without words of it they are heard as ever.
// Owns: those two steps of a take. Never: who listens, the microphone, or what the person is told.

import { DictationCancelled, type Take } from './dictation-take.ts';

/** Lets the take's live ear begin; one that does not listen leaves the take to the usual way. */
export async function openLive(take: Take): Promise<void> {
  const { live } = take.options;
  if (!live) return;
  if (!await live.start()) delete take.options.live;
  if (take.abort.signal.aborted) throw new DictationCancelled();
}

/** Puts the live ear's words into the stopped take, as its first voiced piece: nothing is left to hear then. */
export async function heardLive(take: Take): Promise<void> {
  const { live } = take.options;
  if (!live) return;
  const text = (await live.stop().catch(() => '')).trim();
  if (!text || take.cancelled) return;
  const first = take.pieces.find((piece) => !piece.voiceless) ?? take.pieces[0];
  for (const piece of take.pieces) {
    piece.tried = true;
    piece.heard = { text: piece === first ? text : '' };
  }
}

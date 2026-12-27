// Where each chat's running take goes (D13), and the text field it goes into: the draft and the caret at the mic press, moved
// along every edit made meanwhile; and one swap of words inside the field that leaves the person's caret, selection and
// scroll where they were (2.1.114: a take's better words arrive seconds later, while they already type on).
// Owns: the targets by chat, the composer's field by chat, that swap. Never: the draft (draft.ts), its marks
// (draft-marks.ts), or which take is replaced (draft-takes.ts).

import { shiftTarget, type DictationTarget } from './dictation-insert.ts';

/** By chat (never one for all: a take started elsewhere while one is still transcribing must not take its place); no `at`: append. */
export const targets = new Map<string, { before: string; at: DictationTarget | null; chatRef?: string }>();

/** The take's place in the draft as it reads now; null: at its end. */
export function placeOf(key: string, text: string): DictationTarget | null {
  const taken = targets.get(key);
  return taken?.at ? shiftTarget(taken.before, text, taken.at) : null;
}

/** The composer's field by chat, while it is on screen. */
const fields = new Map<string, HTMLTextAreaElement>();
/** A field in the middle of a composed word (a phone's keyboard, an accent), with when that word last changed: changing the field's text now would break the word. */
const composing = new WeakMap<HTMLTextAreaElement, number>();
/** Android's keyboards keep the word at the caret open for as long as the caret stands there, typed or not: untouched for this long, it is done. */
const REST_MS = 1_500;
const wordStaysOpen = () => /android/i.test(navigator.userAgent);

export function holdField(key: string, area: HTMLTextAreaElement): () => void {
  const starts = () => { composing.set(area, 0); };
  const types = () => { if (composing.has(area)) composing.set(area, Date.now()); };
  const ends = () => { composing.delete(area); };
  area.addEventListener('compositionstart', starts);
  area.addEventListener('input', types);
  area.addEventListener('compositionend', ends);
  area.addEventListener('blur', ends);
  fields.set(key, area);
  return () => {
    area.removeEventListener('compositionstart', starts);
    area.removeEventListener('input', types);
    area.removeEventListener('compositionend', ends);
    area.removeEventListener('blur', ends);
    if (fields.get(key) === area) fields.delete(key);
  };
}

/** Runs `change` now, or once the word being composed in the chat's field is finished. */
export function whenComposed(key: string, change: () => void): void {
  const area = fields.get(key);
  const typed = area && composing.get(area);
  const rest = typed === undefined ? 0 : wordStaysOpen() ? typed + REST_MS - Date.now() : Infinity;
  if (!area || rest <= 0) { change(); return; }
  const later = () => {
    clearTimeout(timer);
    area.removeEventListener('compositionend', later);
    area.removeEventListener('blur', later);
    setTimeout(() => whenComposed(key, change), 0); // the field's own input event has reached the draft by then
  };
  const timer = rest === Infinity ? undefined : setTimeout(later, rest);
  area.addEventListener('compositionend', later);
  area.addEventListener('blur', later);
}

/**
 * `before` reads `after` from now on, a place in it moved by `move`: the running take's target, and the field on screen with
 * its caret, selection and scroll. The draft itself is the caller's.
 */
export function swapWords(key: string, before: string, after: string, move: (at: number) => number): void {
  const taken = targets.get(key);
  if (taken) {
    const at = placeOf(key, before);
    taken.before = after;
    taken.at = at && { ...at, start: move(at.start), end: move(at.end) };
  }
  const area = fields.get(key);
  if (!area || area.value !== before) return;
  const { selectionStart, selectionEnd, selectionDirection, scrollTop } = area;
  composing.delete(area); // a new text ends the open word where it stands
  area.value = after; // now, not with the next render: a render that sets it would put the caret at the end
  area.setSelectionRange(move(selectionStart), move(selectionEnd), selectionDirection ?? undefined);
  area.scrollTop = scrollTop;
}

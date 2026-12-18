// Small readings of a call's plain text: an agent's post as a voice can pass it on, a text as one short line, a text
// without any tag, and the form of silence – `<silent/>`, what a small model writes that must write something.
// Owns: these readings of one text. Never: speaks, stores or passes anything on, or reads the chat.

const TOLD_CHARS = 600;
/** The part of an agent post a voice can pass on, before either transport quotes it. */
export function spokenPost(body: string): string {
  return body.length > TOLD_CHARS ? `${body.slice(0, TOLD_CHARS)}… more in the chat` : body;
}

/** The form of silence, read tolerantly: `<silent/>`, `<silent>`, `</silent>`. */
const SILENT = /<\s*\/?\s*silent\b[^>]*>/i;

/** Whether a text holds the form of silence; words written beside it are silence too. */
export const isSilence = (text: string): boolean => SILENT.test(text);

/** A text as one short line: whitespace runs become one space, cut at `max`. */
export const flat = (text: string, max = Infinity) => text.replace(/\s+/g, ' ').trim().slice(0, max);
/** Any tag, also one of a call voice's own (silent, main, as) written loosely or never closed. */
const TAG = /<\s*\/?\s*(?:silent|main|as)\b[^<>]*>?|<\/?[a-z][^<>]*>/gi;

/** Words a person reads outside the voice's own row (the call card, a wake note): no tag in them, whatever was written. */
export const untagged = (text: string): string => flat(text.replace(TAG, ' '));

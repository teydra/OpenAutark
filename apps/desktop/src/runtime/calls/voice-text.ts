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

// 5A12 (company-6 1.1.2 #96/#146/#147, Dec 2026): an agent rang the person with a unit test's script as the call's reason
// ("Say exactly these three sentences, word for word, nothing else: I signed in to the workspace. …"); the ring row showed
// it, the voice opened with it and the transcript put the test sentences into the person's chat. A script for the voice
// or a test run is never a reason the person reads, and never what the voice opens with.
// A call the person asked for as a test ("test the lock-screen call") keeps its reason: only scripts and ignore-me lines count.
const SCRIPT = [
  /\b(?:say|repeat|read(?: out)?|speak)\s+(?:exactly|verbatim|word[- ]for[- ]word|after me)\b/i,
  /\bword[- ]for[- ]word\b|\bverbatim\b/i,
  /(?:^|\s)(?:sag|sprich|wiederhole|lies)\s+(?:genau|wörtlich|exakt|nach mir)(?=\s|[.,:!?]|$)/i,
  /(?:^|\s)(?:wort für wort|wortwörtlich)(?=\s|[.,:!?]|$)/i,
  /\bplease ignore\b|(?:^|\s)bitte ignorieren(?=\s|[.,:!?]|$)/i,
];

/** Whether a text reads as a script for the voice or a test run rather than words for the person. */
export const isVoiceScript = (text: string): boolean => SCRIPT.some((pattern) => pattern.test(text));

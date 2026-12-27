// Device names another machine chose (a PC's name in a Remote request, a browser's own guess
// "Android · Chrome" in an access request) as plain one-line text, before they reach host-written
// to-dos, notifications, pushes and Settings. Such a name comes from whoever sent the request, so
// it must not add lines, Markdown (links, images, emphasis), HTML or invisible characters (bidi
// overrides, zero-width) to what the person checks before accepting.
// A name shown while a code is typed must not look like one: four digits or more become dots (maskedDigits), for the
// screen and the tools only – what is stored stays as it was sent.
// Owns: these cleaning rules (runtime and UI share them). Never: decides whether a device is
// trusted (the key exchange does), or keeps the raw value anywhere.

/** Letters, marks, digits, spaces and a few separators remain; everything else is dropped. */
const DISALLOWED = /[^\p{L}\p{M}\p{N} ·.,'’()+-]/gu;
/** Controls, format characters (bidi, zero-width, tags) and line/paragraph separators. */
const INVISIBLE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;
/** Letters and marks that draw nothing (the Hangul fillers, variation selectors). */
const DRAWS_NOTHING = /\p{Default_Ignorable_Code_Point}/gu;

/** One line of plain text, at most `max` characters; '' when nothing readable is left. */
export function plainLabel(value: unknown, max = 60): string {
  if (typeof value !== 'string') return '';
  return value.normalize('NFC')
    .replace(INVISIBLE, ' ')
    .replace(DRAWS_NOTHING, '')
    .replace(/_/g, ' ')
    .replace(DISALLOWED, '')
    .normalize('NFC') // "e!" + an accent meet once the "!" is gone
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
    .trim();
}

/** Four digits or more with no letter between them, in any script: what a code looks like. */
const LIKE_A_CODE = /\p{N}(?:[^\p{L}\p{N}]*\p{N}){3,}/gu;

/** `text` with a dot for each digit of such a run: "4821 1234" reads "•••• ••••", "Galaxy S23" stays. */
export const maskedDigits = (text: string): string => text.replace(LIKE_A_CODE, (run) => run.replace(/\p{N}/gu, '•'));

/** A name another device sent, as it is shown before that device was accepted. */
export const shownLabel = (value: unknown, max = 60): string => maskedDigits(plainLabel(value, max));

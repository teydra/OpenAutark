// The words of a phone's or a program's screen, made safe to show, and which field is one that only the person fills.
// Owns: how words of a screen are cleaned for the model, and how a secret field is known by its label or its id.
// Never: the reading (moon-screen.ts), a touch (moon-run.ts), or what a press may do.

/** Characters nobody sees: they split a word and leave it whole for the eye. */
const HIDDEN = /[\p{Cf}\u034F\u115F\u1160\u3164\uFFA0\uFE00-\uFE0F\u{E0100}-\u{E01EF}]/gu;

/** The marks that end a name, a value or a token in the text a model reads. One character for one, so places in the text stay. */
const unmark = (text: string): string => text.replace(/\[/g, '(').replace(/\]/g, ')').replace(/"/g, '\'');

/** Words of an app as they are shown: one line, nothing invisible, and nothing in them reads as a thing, a heading or an end. */
export function said(text: string | undefined): string {
  if (!text) return '';
  return unmark(text.replace(/[\p{Cc}\u2800]/gu, ' ').replace(HIDDEN, '').normalize('NFC')).replace(/\s+/g, ' ').trim().replace(/^(?!#$)(?:#+(?: |$))+/, ''); // the # of a dial pad stays
}

/** What stands in a field, one character for one: `change` finds its words again in what the field really holds. */
export const held = (text: string): string => unmark(text).replace(/\n/g, '\u23CE').replace(/[\p{Cc}\u2028\u2029]/gu, ' ');

/** A character that starts a new line, also written out as a model may write it. */
export const BREAKS = /[\n\r\v\f\u0085\u2028\u2029]|\\n/;

/** The same words for the lists: full-width letters and loose accents are the plain ones. */
const plain = (text: string): string => text.normalize('NFKC').replace(/(\p{Script=Latin})\p{Mn}+/gu, '$1').replace(/\s+/g, ' ').trim();
const wordsIn = (text: string): number => text.split(' ').filter((part) => /\p{L}/u.test(part)).length;

const SECRET = new RegExp(`(?<![\\p{L}\\p{N}])(?:${[
  '(?:\\p{L}+-)?pin(?![- ](?:titel|title|name|beschreibung|description|board))|(?:sms|push|chip|photo|i|m)?-?tan|puk|cvv2?|cvc2?|csc|otp|(?:\\p{L}+-)?(?:passwor[td]|passw(?:o|ö)rter|pass ?(?:code|phrase)|kennwort)|geheimzahl|2fa(?:[- ]code)?',
  '(?:sms|bestätigungs|verifizierungs|sicherheits|einmal|freigabe|zugangs|wiederherstellungs|aktivierungs)-?code|prüfziffer|einmalpasswort',
  '(?:verification|security|confirmation|authentication|auth|login|access|recovery|backup|one[- ]time|sms) (?:code|password|pin)|(?:recovery|seed) phrase',
  '\\d+[- ](?:stellige[rnsm]?|digit)(?: \\p{L}+)? code|kreditkartennummer|kartennummer|card number',
].join('|')})(?![\\p{L}\\p{N}])`, 'iu');
const BARE_CODE = /^(?:(?:den |the |your )?code(?: eingeben)?|enter (?:the |your )?code|gib den code ein)[:*]?$/iu;
const SECRET_ID = /(?<!\p{L})(?:pin|tan|puk|otp|cvv|cvc)(?!\p{L})|passw|passcode|pin(?:code|entry|input|view)|(?:cvv|cvc|otp)(?:code|input|field)?$/iu;

/** Do these words name something only the person may type or read: a PIN, a code, a password? */
export const isSecret = (label: string): boolean => { const text = plain(label); return wordsIn(text) <= 10 && (SECRET.test(text) || BARE_CODE.test(text)); };
export const isSecretId = (id: string): boolean => SECRET_ID.test(id);

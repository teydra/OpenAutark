// Owns: which links phone.open takes and the form they go to the phone in: an http(s) URL, or tel: with a number or code
// that the dialer only fills in (Call is a tap of its own). Never: dialling, or any other scheme (intent:, file: …).
// Both drivers (adb.ts, app-driver.ts) take a link through here; the Android app repeats no character check.
import { WorkforceError } from '../../shared/errors.ts';

const refuse = (message: string) => new WorkforceError('bad_request', message);

export function phoneLink(value: string): string {
  if (/^tel:/i.test(value)) return dialLink(value.slice(4));
  let url: URL;
  try { url = new URL(value); } catch { throw refuse('Give a valid URL.'); }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw refuse('Only http, https and tel links can be opened on the phone.');
  return url.href;
}

/** `#` may come raw or as %23 and leaves as %23 – in a URL a raw # would cut the code off. A + only leads: the dialer
 *  drops one inside a code without a word (S9, 10.12.2026: *31#+43… filled as *31#43…), which would be a wrong number. */
function dialLink(rest: string): string {
  let number = '';
  try {
    const given = decodeURIComponent(rest);
    // +43 (0) 664 … is the common way to write it, but the (0) is not dialled after the country code: +43664 …
    number = (/^\s*\+/.test(given) ? given.replace(/\(\s*0\s*\)/g, '') : given).replace(/[\s().-]/g, '');
  } catch { /* a broken % escape: refused below */ }
  // The refusal does not repeat the value: it may come from a stored secret.
  if (!/^[0-9+*#,;]+$/.test(number) || !/[0-9]/.test(number)) throw refuse('A tel: link holds a phone number or code: digits, + * # , ; and nothing else.');
  if (number.includes('+', 1)) throw refuse('A + works only at the start of a tel: link; the dialer drops it inside a code. Write the prefix as 00 there, like tel:**61*00431234567#.');
  return `tel:${encodeURIComponent(number).replace(/%2B/g, '+')}`;
}

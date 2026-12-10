// Owns: which links phone.open takes and the form they go to the phone in: an http(s) URL, or tel: with a number or code
// that the dialer only fills in (the person taps Call). Never: dialling, or any other scheme (intent:, file: …).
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

/** `#` may come raw or as %23 and leaves as %23 – in a URL a raw # would cut the code off. */
function dialLink(rest: string): string {
  let number = '';
  try { number = decodeURIComponent(rest).replace(/[\s().-]/g, ''); } catch { /* a broken % escape: refused below */ }
  // The refusal does not repeat the value: it may come from a stored secret.
  if (!/^[0-9+*#,;]+$/.test(number) || !/[0-9]/.test(number)) throw refuse('A tel: link holds a phone number or code: digits, + * # , ; and nothing else.');
  return `tel:${encodeURIComponent(number).replace(/%2B/g, '+')}`;
}

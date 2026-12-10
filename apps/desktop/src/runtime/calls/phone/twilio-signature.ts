// 3.1.161 (PHONE-ANSWER-DESIGN.md "Ingress"): Twilio's request signature, checked on the answering PC with the Auth Token
// the PC resolves itself – the edge in front never holds it. The algorithm of twilio-node's validateRequest (no SDK
// dependency for one HMAC; held against its own test vector in test/unit/calls/phone-twilio.test.ts): HMAC-SHA1 over the
// exact URL Twilio called plus every POST field sorted by name (name + value, repeated names each value sorted), base64;
// the URL is tried as configured, without its port and with its default port, as the SDK does. The URL comes from this
// PC's settings (publicUrl + path + query as received) – never from a Host or X-Forwarded header.
// Owns: that check. Never: reads the token (it is handed in), logs a signature, parameter or token.

import { createHmac, timingSafeEqual } from 'node:crypto';

/** The POST fields as received, in order; a name may repeat. */
export type SignedParams = ReadonlyArray<readonly [string, string]>;

/** The signed string: URL, then each field name and value, sorted by name (values of one name sorted too). */
export function signedData(url: string, params: SignedParams): string {
  const byName = new Map<string, string[]>();
  for (const [name, value] of params) byName.set(name, [...(byName.get(name) ?? []), value]);
  let data = url;
  for (const name of [...byName.keys()].sort()) for (const value of byName.get(name)!.sort()) data += name + value;
  return data;
}

export function expectedSignature(authToken: string, url: string, params: SignedParams): string {
  return createHmac('sha1', authToken).update(Buffer.from(signedData(url, params), 'utf8')).digest('base64');
}

/** The URL forms the SDK accepts: as given, without the port, with the scheme's default port. */
export function urlForms(url: string): string[] {
  let parsed: URL;
  try { parsed = new URL(url); } catch { return [url]; }
  const forms = new Set([url]);
  const port = parsed.port || (parsed.protocol === 'https:' || parsed.protocol === 'wss:' ? '443' : '80');
  const auth = parsed.username ? `${parsed.username}${parsed.password ? `:${parsed.password}` : ''}@` : '';
  const rest = `${parsed.pathname}${parsed.search}${parsed.hash}`;
  forms.add(`${parsed.protocol}//${auth}${parsed.hostname}${rest}`);
  forms.add(`${parsed.protocol}//${auth}${parsed.hostname}:${port}${rest}`);
  return [...forms];
}

const same = (a: string, b: string): boolean => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && x.length > 0 && timingSafeEqual(x, y);
};

/** Whether `signature` is Twilio's for this URL and these fields. An empty token or signature never passes. */
export function validTwilioSignature(authToken: string, signature: string | undefined, url: string, params: SignedParams): boolean {
  if (!authToken || typeof signature !== 'string' || !signature) return false;
  return urlForms(url).some((form) => same(expectedSignature(authToken, form, params), signature));
}

/** application/x-www-form-urlencoded → fields in order (repeated names kept). */
export function formFields(body: string): Array<[string, string]> {
  return [...new URLSearchParams(body)].map(([name, value]) => [name, value]);
}

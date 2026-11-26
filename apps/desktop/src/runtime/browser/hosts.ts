// Page hosts: the normal form of a host (the resource of browser calls, site notes and knowledge scopes).
// Owns: host normalisation. Never: fetches anything or trusts page text – only the URL host counts.
//
// Decisions:
// * Normal host = lowercase, IDN as punycode (WHATWG URL), without a trailing dot and without a
//   leading "www." / "www2." label. "shop.example" and "www.shop.example" are one site.

/** The normal form of a host name (see Decisions), or undefined when it is not one. */
export function normalHost(host: string | undefined): string | undefined {
  if (typeof host !== 'string') return undefined;
  const raw = host.trim();
  if (!raw || /[/\\@?#\s]/.test(raw)) return undefined;
  let value: string;
  try { value = new URL(`http://${raw}`).hostname; } catch { return undefined; }
  value = value.replace(/\.$/, '').replace(/^www\d*\./, '');
  return value || undefined;
}

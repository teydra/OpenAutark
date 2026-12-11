// Task 3.1.138: which addresses count as the home network – the one rule the runtime (sign-in and MCP client) and the
// Add dialog's warning line share.
// Owns: homeOrigin, isLoopbackHost (this PC) and addressKind (the dialog's verdict on a typed address). Never: says who typed an address (runtime/apps/service-parts.ts typedHome).

/** The home network, as URL.hostname writes it: 10/8, 172.16/12, 192.168/16, Tailscale's 100.64/10 and fd00::/8 (Tailscale's
 *  fd7a:115c:a1e0::/48 is inside it), and the names *.local, *.lan and *.home.arpa (RFC 8375). Not this PC, not link-local. */
const HOME_HOST = /^(10|192\.168|172\.(1[6-9]|2\d|3[01])|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7]))(\.\d+){2,3}$|^\[fd[0-9a-f]{2}:[0-9a-f:]*\]$|\.(local|lan|home\.arpa)$/i;

/** Hostnames considered on the home network (URL.hostname representation). */
export function isHomeHost(hostname: string): boolean {
  return HOME_HOST.test(hostname);
}

/** The WHATWG URL parts read here (shared has no DOM or Node types; every layer's runtime has the global). */
interface Parts { protocol: string; username: string; password: string; hostname: string; origin: string }
declare const URL: new (input: string) => Parts;

/** The origin of a plain http:// address on the home network (no user name or password), or undefined. https and this
 *  PC's own addresses get undefined too: their rules need nothing new. */
export function homeOrigin(address: string): string | undefined {
  let url: Parts;
  try { url = new URL(address.trim()); } catch { return undefined; }
  return url.protocol === 'http:' && !url.username && !url.password && isHomeHost(url.hostname) ? url.origin : undefined;
}

/** This PC's own host names (URL.hostname): plain http is allowed there for every app, the one loopback rule of the
 *  MCP client, the sign-in and the Add dialog. */
const LOOPBACK_HOST = new Set(['127.0.0.1', 'localhost', '[::1]']);

export function isLoopbackHost(hostname: string): boolean {
  return LOOPBACK_HOST.has(hostname);
}

/** What the runtime does with an address the person types in the Add dialog: `home` – plain http on the home network
 *  (works, with the not-encrypted line); `thisPc` – plain http on this PC; `needsHttps` – the runtime refuses it (any
 *  other http:// address); `ok` – https, or nothing the dialog judges here (not an address yet, a user name in it – the
 *  runtime says its own reason). The same functions the MCP client uses (client/http.ts checkHttpUrl). */
export type AddressKind = 'home' | 'thisPc' | 'needsHttps' | 'ok';

export function addressKind(address: string): AddressKind {
  let url: Parts;
  try { url = new URL(address.trim()); } catch { return 'ok'; }
  if (url.protocol === 'https:' || url.username || url.password) return 'ok';
  if (homeOrigin(address)) return 'home';
  if (url.protocol === 'http:' && isLoopbackHost(url.hostname)) return 'thisPc';
  return 'needsHttps';
}

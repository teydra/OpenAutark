// Task 3.1.138: which addresses count as the home network – the one rule the runtime (sign-in and MCP client) and the
// Add dialog's warning line share.
// Owns: homeOrigin. Never: says who typed an address (runtime/apps/service-parts.ts typedHome).

/** *.local, 10/8, 172.16/12, 192.168/16 and fd00::/8, as URL.hostname writes them (not this PC, not link-local). */
const HOME_HOST = /^(10|192\.168|172\.(1[6-9]|2\d|3[01]))(\.\d+){2,3}$|^\[fd[0-9a-f]{2}:[0-9a-f:]*\]$|\.local$/i;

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

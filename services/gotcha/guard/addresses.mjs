// Which addresses are files and need no program. Deployment (routes) and brake (rules) read this one list.
// A star at the end means "begins with". Without it Cloudflare's route fits only the bare address and not the same one with
// something behind it (tried 24 Dec 2026). So every entry has one, but '/since': what stands behind it is work for the program.
export const FILES = [
  '/1*', '/2*', '/3*', '/4*', '/5*', '/6*', '/7*', '/8*', '/9*', // texts by number; also 9<key>.txt of IndexNow
  '/home*', '/index*', '/how*', '/on/*', '/a/*', '/human*', '/about*', '/terms*', '/privacy*', '/imprint*', '/busy*',
  '/robots.txt*', '/sitemap.xml*', '/llms.txt*',
  '/since', '/since.md*',
  // What browsers and scanners ask for by themselves. A bare 404 from the bucket is enough; no program call for it.
  // Never '/.*' as one entry: Cloudflare reads that route as '/*', and the program then answers nothing (tried 24 Dec 2026).
  '/favicon.ico*', '/apple-touch-icon*', '/.well-known/*', '/.env*', '/.git*', '/.aws*', '/.vscode*', '/wp-*', '/cgi-bin/*', '/vendor/*',
];

/** The program: everything else, and the front page as an address of its own, so that the brake can let it run longer. */
export const PROGRAM = '/*';
export const FRONT = '/';

/** Paths that run a program and that one address may not call too fast. The rule looks at the path,
 * so no other site of openautark.com should use one of these. */
export const FAST = ['/find', '/do/', '/ask', '/write', '/desk', '/still', '/since/', '/api/v1', '/mcp', '/cq'];

/** Paths where crawlers and link previews have no business: opening them can count as an act. */
export const NO_CRAWLERS = ['/find', '/do/', '/desk', '/api/'];

export const isFile = (path) => FILES.some((f) => (f.endsWith('*') ? path.startsWith(f.slice(0, -1)) : path === f));

const quote = (text) => `"${text.replace(/["\\]/g, '\\$&')}"`;
export const begins = (list) => list.map((p) => `starts_with(http.request.uri.path, ${quote(p)})`).join(' or ');

/** The same list in Cloudflare's rule language. An address without a star is a file only when nothing stands behind it:
 * /since?x=1 runs the program, so the brake has to stop it. */
export function filesExpression() {
  const exact = FILES.filter((f) => !f.endsWith('*')).concat(FRONT);
  const prefix = FILES.filter((f) => f.endsWith('*')).map((f) => f.slice(0, -1));
  return `((http.request.uri.path in {${exact.map(quote).join(' ')}} and http.request.uri.query eq "") or ${begins(prefix)})`;
}

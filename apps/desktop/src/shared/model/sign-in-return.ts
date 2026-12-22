// Where a CLI's sign-in page sends the browser once the person confirmed (RFC 8252): Codex, Claude Code, Copilot CLI
// and Antigravity listen on this PC's loopback, and the page redirects to http://localhost:<port>/<path>?code=…&state=…. A phone's browser reaches the
// phone's own loopback there, so the phone app listens on the same port, takes that address's query and the PC replays it
// to the CLI (task 2.1.110, Stanislaus 22.12.2026: "ich will aber keinen Code eingeben").
// Owns: reading that place off a sign-in page's address and which queries belong to it. Never: opens, stores or logs one.

/** `host` as the page writes it (the Host header the CLI sees); `state`: the sign-in's own mark, which its answer repeats. */
export interface ReturnPoint { host: 'localhost' | '127.0.0.1'; port: number; path: string; state: string }

interface Params { get(name: string): string | null; has(name: string): boolean }
interface Parts { protocol: string; hostname: string; port: string; pathname: string; username: string; password: string; search: string; hash: string; searchParams: Params }
// the shared layer has no DOM types
declare const URL: new (input: string) => Parts;
declare const URLSearchParams: new (query: string) => Params;

/** The longest query taken: a provider's code and state are a few hundred characters. */
export const RETURN_QUERY_MAX = 8192;

/** The loopback address a sign-in page returns to; undefined for any other page (a code page, a device page). */
export function returnPoint(page: string | undefined): ReturnPoint | undefined {
  if (!page) return undefined;
  try {
    const { searchParams, protocol } = new URL(page);
    const state = searchParams.get('state');
    const to = new URL(searchParams.get('redirect_uri') ?? '');
    const port = Number(to.port);
    if (protocol !== 'https:' || to.protocol !== 'http:' || (to.hostname !== 'localhost' && to.hostname !== '127.0.0.1')) return undefined;
    if (!state || state.length < 16 || !Number.isInteger(port) || port < 1024 || to.username || to.password || to.search || to.hash) return undefined;
    return { host: to.hostname, port, path: to.pathname, state };
  } catch { return undefined; }
}

/** Whether `query` (without its "?") is this sign-in's own answer. Codex's page may add to the end of the state. */
export function returnsTo(point: ReturnPoint, query: string): boolean {
  if (!query || query.length > RETURN_QUERY_MAX || !/^[\x21\x24-\x7e]+$/.test(query)) return false;
  const params = new URLSearchParams(query);
  return Boolean(params.get('state')?.startsWith(point.state)) && (params.has('code') || params.has('error'));
}

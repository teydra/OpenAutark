// A2A outbound, network layer: one HTTP request at a time with the SSRF rules of an agent card's world.
// A card and everything in it comes from a stranger, so the address of every request is checked, not trusted:
// * https:// only – http:// just for a private/loopback address the entry allowed ("allowPrivateNetwork": true).
// * No user name/password in an address. Literal IPs are checked before connecting.
// * Host names are resolved by OUR lookup at connect time, and every returned address must be public (or, with
//   allowPrivateNetwork, private for https and http; link-local/metadata/multicast never) – so a DNS rebinding answer cannot slip in between
//   a check and the connection (the socket connects to exactly the address that was checked).
// * Redirects: a GET follows at most MAX_REDIRECTS hops, each hop checked again. When a hop leaves the origin, NONE of the
//   caller's headers go along (a key can be called anything, also "accept" or "user-agent"): the next request carries only
//   CROSS_ORIGIN_HEADERS. They are not given back if a later hop returns to the first origin. A POST is never redirected
//   (the body would go to an address nobody checked).
// * Time: `timeoutMs` is ONE limit for the whole answer – connect, headers and body, over all redirect hops – and ends the
//   socket when it runs out. A stream says `deadline: 'headers'`: then the limit ends with the headers and the stream's own
//   deadline and idle limit (wire.ts) take over. A stop (signal) ends the socket at any point, also after the headers.
// * Answers are read with a size limit.
// Owns: address classification, the guarded lookup and the request. Never: logs a header value or a body.

import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { McpTransportError } from '../types.ts';

export const MAX_REDIRECTS = 3;
/** All that goes on when a redirect leaves the origin: fixed words of ours. No name or value of the caller's headers travels. */
const CROSS_ORIGIN_HEADERS: Readonly<Record<string, string>> = { accept: 'application/json' };

export interface NetPolicy {
  /** The entry says the agent lives on a private network or this PC ("allowPrivateNetwork": true). */
  allowPrivateNetwork: boolean;
}

/** `dns.lookup` as the guard needs it (a test seam: a resolver that answers what a rebinding attacker would). */
export type Resolver = (hostname: string, options: { all: true; verbatim?: boolean }, callback: (error: NodeJS.ErrnoException | null, addresses: Array<{ address: string; family: number }>) => void) => void;

const defaultResolver: Resolver = (hostname, options, callback) => { dns.lookup(hostname, { all: true, verbatim: options.verbatim ?? true }, callback); };

// ------------------------------------------------------------------ address classification

function v4Parts(ip: string): number[] | undefined {
  const parts = ip.split('.').map(Number);
  return parts.length === 4 && parts.every((part) => Number.isInteger(part) && part >= 0 && part <= 255) ? parts : undefined;
}

/** 'public' – globally routable unicast; 'private' – this PC, a LAN, CGNAT, documentation ranges (an entry may allow them); 'never' – link-local (cloud metadata), multicast, reserved, unspecified. */
export type AddressClass = 'public' | 'private' | 'never';

function classifyV4(parts: readonly number[]): AddressClass {
  const [a, b, c] = parts as [number, number, number, number];
  if (a === 0 || a >= 224 || (a === 169 && b === 254)) return 'never';
  if (a === 10 || a === 127) return 'private';
  if (a === 100 && b >= 64 && b <= 127) return 'private'; // carrier-grade NAT
  if (a === 172 && b >= 16 && b <= 31) return 'private';
  if (a === 192 && b === 168) return 'private';
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return 'private'; // IETF protocol, documentation
  if (a === 192 && b === 88 && c === 99) return 'private'; // 6to4 relay
  if (a === 198 && (b === 18 || b === 19)) return 'private'; // benchmarking
  if (a === 198 && b === 51 && c === 100) return 'private';
  if (a === 203 && b === 0 && c === 113) return 'private';
  return 'public';
}

/** The 16 bytes of an IPv6 address (zone ids dropped), or undefined. */
function v6Bytes(ip: string): number[] | undefined {
  let text = ip.replace(/^\[|\]$/g, '').split('%')[0] ?? '';
  if (!text.includes(':')) return undefined;
  const dotted = /(\d+\.\d+\.\d+\.\d+)$/.exec(text);
  if (dotted) {
    const parts = v4Parts(dotted[1]!);
    if (!parts) return undefined;
    text = `${text.slice(0, -dotted[1]!.length)}${((parts[0]! << 8) | parts[1]!).toString(16)}:${((parts[2]! << 8) | parts[3]!).toString(16)}`;
  }
  const halves = text.split('::');
  if (halves.length > 2) return undefined;
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const fill = 8 - head.length - tail.length;
  if (halves.length === 2 && fill < 1) return undefined;
  const groups = halves.length === 2 ? [...head, ...Array<string>(fill).fill('0'), ...tail] : head;
  if (groups.length !== 8) return undefined;
  const out: number[] = [];
  for (const group of groups) {
    if (!/^[0-9a-f]{1,4}$/i.test(group)) return undefined;
    const value = parseInt(group, 16);
    out.push(value >> 8, value & 0xff);
  }
  return out;
}

/** The class of `ip` (IPv4 or IPv6, any spelling a URL or resolver gives); what is no address at all is 'never'. */
export function classifyAddress(ip: string): AddressClass {
  const bare = ip.replace(/^\[|\]$/g, '');
  if (net.isIPv4(bare)) { const parts = v4Parts(bare); return parts ? classifyV4(parts) : 'never'; }
  const bytes = v6Bytes(bare);
  if (!bytes) return 'never';
  const embedded = (at: number) => classifyV4(bytes.slice(at, at + 4));
  const zeros = (from: number, to: number) => bytes.slice(from, to).every((byte) => byte === 0);
  if (zeros(0, 10) && bytes[10] === 0xff && bytes[11] === 0xff) return embedded(12); // ::ffff:a.b.c.d
  if (zeros(0, 15) && bytes[15] === 1) return 'private'; // ::1
  if (zeros(0, 12)) return 'never'; // :: and the deprecated IPv4-compatible form
  if (bytes[0] === 0 && bytes[1] === 0x64 && bytes[2] === 0xff && bytes[3] === 0x9b && zeros(4, 12)) return embedded(12); // 64:ff9b::/96
  if (bytes[0] === 0x20 && bytes[1] === 0x02) return embedded(2); // 6to4
  if (bytes[0] === 0xfe && (bytes[1]! & 0xc0) === 0x80) return 'never'; // fe80::/10 link-local
  if (bytes[0] === 0xff) return 'never'; // multicast
  if ((bytes[0]! & 0xe0) !== 0x20) return 'private'; // fc00::/7, fec0::/10 … – only 2000::/3 is global unicast
  if (bytes[0] === 0x20 && bytes[1] === 0x01 && (bytes[2]! < 0x02 || (bytes[2] === 0x0d && bytes[3] === 0xb8))) return 'private'; // 2001:0::/23 (Teredo …), 2001:db8::/32
  if (bytes[0] === 0x3f && bytes[1] === 0xff && (bytes[2]! & 0xf0) === 0) return 'private'; // 3fff::/20 documentation
  return 'public';
}

/** True when `ip` is a public, globally routable unicast address. */
export const isPublicAddress = (ip: string): boolean => classifyAddress(ip) === 'public';
// ------------------------------------------------------------------ the address of a request

/** The URL when the policy allows a request to it, else a McpTransportError (nothing was sent). */
export function checkUrl(raw: string, policy: NetPolicy): URL {
  let url: URL;
  try { url = new URL(raw); } catch { throw new McpTransportError('The agent address is not a valid web address.', false); }
  if (url.username || url.password) throw new McpTransportError('The agent address may not contain a user name or password.', false);
  if (!url.hostname) throw new McpTransportError('The agent address has no host.', false);
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase().replace(/\.$/, '');
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new McpTransportError('The agent address must start with https://.', false);
  const named = host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal') || host === 'metadata.google.internal';
  if (net.isIP(host)) {
    if (!allowedAddress(host, url.protocol, policy)) throw new McpTransportError(refusal(url.protocol, policy, host), false);
  } else if (named && !policy.allowPrivateNetwork) {
    throw new McpTransportError(refusal(url.protocol, policy, '127.0.0.1'), false);
  } else if (url.protocol === 'http:' && !policy.allowPrivateNetwork) {
    throw new McpTransportError('The agent address must start with https://.', false);
  }
  url.hash = '';
  return url;
}

function allowedAddress(ip: string, protocol: string, policy: NetPolicy): boolean {
  const kind = classifyAddress(ip);
  if (kind === 'never') return false; // link-local (cloud metadata), multicast, reserved: no entry can allow them
  if (protocol === 'http:') return policy.allowPrivateNetwork && kind === 'private'; // cleartext never leaves for the internet
  return kind === 'public' || policy.allowPrivateNetwork;
}

/** Why an address was refused, in words for the person and the AI (`ip`: the literal or resolved address, when known). */
function refusal(protocol: string, policy: NetPolicy, ip?: string): string {
  const kind = ip ? classifyAddress(ip) : undefined;
  if (kind === 'never') return 'The agent address is a link-local or reserved address (such as a cloud metadata address); no entry can allow it.';
  if (protocol === 'http:' && (!policy.allowPrivateNetwork || kind === 'public')) return 'The agent address must start with https://.';
  return 'The agent address points to this PC or a private network, which an agent card may not name – set "allowPrivateNetwork": true in its entry if that is intended.';
}
/** `dns.lookup` for the socket: every address the host resolves to must pass the policy, and only those are connected to. */
export function guardedLookup(protocol: string, policy: NetPolicy, resolver: Resolver = defaultResolver) {
  return (hostname: string, options: { all?: boolean; family?: number }, callback: (...args: unknown[]) => void): void => {
    resolver(hostname, { all: true, verbatim: true }, (error, addresses) => {
      if (error) { callback(error); return; }
      const list = (addresses ?? []).filter((entry) => !options.family || entry.family === options.family);
      if (!list.length) { callback(Object.assign(new Error(`getaddrinfo ENOTFOUND ${hostname}`), { code: 'ENOTFOUND' })); return; }
      const refused = list.find((entry) => !allowedAddress(entry.address, protocol, policy));
      if (refused) {
        callback(Object.assign(new Error(refusal(protocol, policy, refused.address)), { code: 'A2A_ADDRESS_REFUSED' }));
        return;
      }
      if (options.all) callback(null, list); else callback(null, list[0]!.address, list[0]!.family);
    });
  };
}

// ------------------------------------------------------------------ the request

export interface NetRequest {
  method: 'GET' | 'POST';
  url: string;
  headers: Record<string, string>;
  body?: string;
  signal?: AbortSignal;
  /** The time limit in ms (default 30 s): for the whole answer, or only until its headers with `deadline: 'headers'`. */
  timeoutMs?: number;
  /** 'response' (default): the limit covers headers and body. 'headers': it ends when the headers are there (a stream sets its own limits). */
  deadline?: 'response' | 'headers';
  policy: NetPolicy;
  resolver?: Resolver;
}

export interface NetResponse {
  status: number;
  /** Lower-case names. */
  headers: Record<string, string>;
  /** The address that finally answered. */
  url: string;
  body: AsyncIterable<Buffer>;
  /** Ends the connection now. */
  destroy(): void;
}

const DEFAULT_TIMEOUT_MS = 30_000;
const sameOrigin = (a: URL, b: URL) => a.origin === b.origin;
const stopped = () => Object.assign(new Error('The call was stopped.'), { name: 'AbortError' });

/** The answer (any HTTP status); rejects with McpTransportError (`sent`: the body may have reached the server). */
export async function send(request: NetRequest): Promise<NetResponse> {
  let url = checkUrl(request.url, request.policy);
  let headers = { ...request.headers };
  const end = Date.now() + (request.timeoutMs ?? DEFAULT_TIMEOUT_MS); // one limit for all hops
  for (let hop = 0; ; hop++) {
    const response = await once(url, { ...request, headers, timeoutMs: Math.max(1, end - Date.now()) });
    const location = response.headers.location;
    if (response.status < 300 || response.status >= 400 || response.status === 304 || !location) return response;
    response.destroy();
    if (request.method !== 'GET') throw new McpTransportError('The agent redirected a request; redirects are not followed for sends.', true);
    if (hop >= MAX_REDIRECTS) throw new McpTransportError('The agent redirected too often.', false);
    let next: URL;
    try { next = new URL(location, url); } catch { throw new McpTransportError('The agent redirected to an invalid address.', false); }
    next = checkUrl(next.href, request.policy);
    if (!sameOrigin(url, next)) headers = { ...CROSS_ORIGIN_HEADERS };
    url = next;
  }
}

function once(url: URL, request: NetRequest & { headers: Record<string, string> }): Promise<NetResponse> {
  return new Promise<NetResponse>((resolve, reject) => {
    const secure = url.protocol === 'https:';
    let sent = false;
    let settled = false;
    const fail = (error: unknown) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      request.signal?.removeEventListener('abort', onAbort);
      const code = (error as NodeJS.ErrnoException | undefined)?.code;
      if (error instanceof McpTransportError) reject(error);
      else if (code === 'A2A_ADDRESS_REFUSED') reject(new McpTransportError((error as Error).message, false));
      else if (request.signal?.aborted) reject(stopped());
      else reject(new McpTransportError(code === 'ENOTFOUND' ? 'The agent address was not found.' : code === 'ETIMEDOUT' ? 'The agent did not answer in time.' : code === 'ECONNREFUSED' ? 'The agent refused the connection.' : code === 'ERR_INVALID_CHAR' || code === 'ERR_HTTP_INVALID_HEADER_VALUE' ? 'A header value is not valid.' : 'The agent could not be reached.', sent));
    };
    let res: http.IncomingMessage | undefined;
    const onAbort = () => req.destroy(new Error('aborted'));
    // Before the headers the timeout ends the request; after them (deadline 'response') it ends the answer's socket, so a
    // body that stalls makes readText fail with ETIMEDOUT instead of hanging.
    const timer = setTimeout(() => {
      const error = Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' });
      if (res) res.destroy(error);
      req.destroy(error);
    }, request.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    if (request.signal?.aborted) { fail(new Error('aborted')); return; }
    const options: http.RequestOptions = {
      method: request.method, headers: { ...request.headers, host: url.host, ...(request.body !== undefined ? { 'content-length': String(Buffer.byteLength(request.body)) } : {}) },
      hostname: url.hostname.replace(/^\[|\]$/g, ''), port: url.port || (secure ? 443 : 80), path: `${url.pathname}${url.search}`, agent: false,
      lookup: guardedLookup(url.protocol, request.policy, request.resolver) as unknown as http.RequestOptions['lookup'],
    };
    let req: http.ClientRequest;
    try { req = (secure ? https : http).request(options); } catch (error) { fail(error); return; }
    request.signal?.addEventListener('abort', onAbort, { once: true });
    req.on('finish', () => { sent = true; });
    req.on('error', fail);
    req.on('response', (answer) => {
      if (settled) { answer.destroy(); return; }
      settled = true;
      res = answer;
      if (request.deadline === 'headers') clearTimeout(timer); // a stream's own deadline and idle limit are the caller's
      else answer.on('close', () => clearTimeout(timer));
      request.signal?.removeEventListener('abort', onAbort);
      const headers: Record<string, string> = {};
      for (const [name, value] of Object.entries(answer.headers)) if (value !== undefined) headers[name] = Array.isArray(value) ? value.join(', ') : String(value);
      const destroy = () => { answer.destroy(); req.destroy(); };
      const onStop = () => { answer.destroy(stopped()); req.destroy(); }; // the read ends as a stop, not as a broken connection
      request.signal?.addEventListener('abort', onStop, { once: true });
      answer.on('close', () => request.signal?.removeEventListener('abort', onStop));
      resolve({ status: answer.statusCode ?? 0, headers, url: url.href, body: answer, destroy });
    });
    try { req.end(request.body); } catch (error) { fail(error); }
  });
}

/** The whole answer as text, at most `maxBytes` (a bigger one ends in a McpTransportError). */
export async function readText(response: NetResponse, maxBytes: number, sent = true): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > maxBytes) { response.destroy(); throw new McpTransportError('The agent answered with more data than allowed.', sent); }
      chunks.push(chunk);
    }
  } catch (error) {
    if (error instanceof McpTransportError) throw error;
    if ((error as Error)?.name === 'AbortError') throw error;
    if ((error as NodeJS.ErrnoException)?.code === 'ETIMEDOUT') throw new McpTransportError('The agent did not answer in time.', sent);
    throw new McpTransportError('The connection to the agent broke.', sent);
  }
  return Buffer.concat(chunks).toString('utf8');
}

// WebDAV / CalDAV requests (29.11.2026): one call with Basic sign-in, a timeout, a size cap and redirects followed by hand
// (the sign-in goes only to the server's own site), a small namespace-tolerant XML reader (local names, entities,
// CDATA – no dependency) and the PROPFIND / REPORT bodies Autark sends. The XML from a server is data: only the elements
// asked for are read.
// Owns: the requests, the XML reader and the multistatus shapes. Never: a password, an Authorization header, an address
// or a response body in an error text or a log.

import { WorkforceError } from '../../../../shared/errors.ts';
import { readCapped, type FetchFn, type FetchResponse } from '../http.ts';

export const DAV_LIMITS = Object.freeze({ bytes: 10_000_000, timeoutMs: 30_000, redirects: 5, depth: 48 });

export interface XNode { name: string; attrs: Record<string, string>; text: string; kids: XNode[] }

const ENTITIES: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
const decode = (value: string): string => value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, body: string) => {
  if (body[0] === '#') {
    const code = body[1].toLowerCase() === 'x' ? parseInt(body.slice(2), 16) : Number(body.slice(1));
    return Number.isInteger(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
  }
  return ENTITIES[body.toLowerCase()] ?? all;
});
const local = (name: string) => name.slice(name.lastIndexOf(':') + 1).toLowerCase();

/** The root element of `xml` with every element's local name (lowercase), attributes, text and children; undefined when it is none. */
export function parseXml(xml: string): XNode | undefined {
  const root: XNode = { name: '', attrs: {}, text: '', kids: [] };
  const stack: XNode[] = [root];
  const token = /<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>|<(\/?)([A-Za-z_][\w.:-]*)((?:"[^"]*"|'[^']*'|[^>"'])*?)(\/?)>|([^<]+)/g;
  for (let m = token.exec(xml); m; m = token.exec(xml)) {
    const top = stack[stack.length - 1];
    if (m[1] !== undefined) top.text += m[1];
    else if (m[6] !== undefined) top.text += decode(m[6]);
    else if (m[3] !== undefined) {
      if (m[2]) { if (stack.length > 1 && top.name === local(m[3])) stack.pop(); continue; }
      const attrs: Record<string, string> = {};
      for (const a of m[4].matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[local(a[1])] = decode(a[2] ?? a[3] ?? '');
      const node: XNode = { name: local(m[3]), attrs, text: '', kids: [] };
      top.kids.push(node);
      if (!m[5]) { if (stack.length > DAV_LIMITS.depth) return undefined; stack.push(node); }
    }
  }
  return root.kids[0];
}

/** The first child named `name` (local name). */
export const child = (node: XNode | undefined, name: string): XNode | undefined => node?.kids.find((kid) => kid.name === name);
/** The first descendant along `path`. */
export const dig = (node: XNode | undefined, ...path: string[]): XNode | undefined => path.reduce<XNode | undefined>((at, name) => child(at, name), node);
/** The trimmed text of the first descendant along `path`. */
export const textAt = (node: XNode | undefined, ...path: string[]): string | undefined => dig(node, ...path)?.text.trim() || undefined;

/** One `response` of a multistatus: its href, its status and the props the server said it has (2xx propstats; a prop of a 404 is left out). */
export interface DavResponse { href: string; status?: number; prop: XNode }

const statusOf = (text: string | undefined): number | undefined => { const m = /\s(\d{3})(?:\s|$)/.exec(text ?? ''); return m ? Number(m[1]) : undefined; };

export function multistatus(xml: string): DavResponse[] {
  const root = parseXml(xml);
  if (!root || root.name !== 'multistatus') return [];
  const out: DavResponse[] = [];
  for (const response of root.kids.filter((kid) => kid.name === 'response')) {
    const href = textAt(response, 'href');
    if (!href) continue;
    const prop: XNode = { name: 'prop', attrs: {}, text: '', kids: [] };
    for (const set of response.kids.filter((kid) => kid.name === 'propstat')) {
      const status = statusOf(textAt(set, 'status'));
      if (status === undefined || (status >= 200 && status < 300)) prop.kids.push(...(child(set, 'prop')?.kids ?? []));
    }
    out.push({ href, status: statusOf(textAt(response, 'status')), prop });
  }
  return out;
}

const NS = 'xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:cs="http://calendarserver.org/ns/" xmlns:ic="http://apple.com/ns/ical/"';
const report = (name: string, prop: string, rest: string) => `<?xml version="1.0" encoding="utf-8"?><c:${name} ${NS}><d:prop>${prop}</d:prop>${rest}</c:${name}>`;
const inRange = (start: string, end: string) => `<c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT"><c:time-range start="${start}" end="${end}"/></c:comp-filter></c:comp-filter></c:filter>`;
const escapeXml = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const propfind = (props: string) => `<?xml version="1.0" encoding="utf-8"?><d:propfind ${NS}><d:prop>${props}</d:prop></d:propfind>`;
export const BODIES = Object.freeze({
  principal: propfind('<d:current-user-principal/>'),
  home: propfind('<c:calendar-home-set/><c:calendar-user-address-set/><c:schedule-default-calendar-URL/>'),
  calendars: propfind('<d:resourcetype/><d:displayname/><c:supported-calendar-component-set/><d:current-user-privilege-set/><cs:getctag/><d:sync-token/><ic:calendar-color/>'),
  /** Every VEVENT resource overlapping [start, end) (UTC basic format). */
  events: (start: string, end: string) => report('calendar-query', '<d:getetag/><c:calendar-data/>', inRange(start, end)),
  /** The same resources by address and version only. */
  inventory: (start: string, end: string) => report('calendar-query', '<d:getetag/>', inRange(start, end)),
  /** The named resources whole. */
  multiget: (hrefs: readonly string[]) => report('calendar-multiget', '<d:getetag/><c:calendar-data/>', hrefs.map((href) => `<d:href>${escapeXml(href)}</d:href>`).join('')),
});

export interface DavAnswer { status: number; text: string; etag?: string; /** Seconds the server asks to wait (Retry-After). */ retryAfter?: number; /** The address the answer came from after redirects. */ url: string }

/** The same site: the same host, or hosts under one registrable-looking domain (caldav.icloud.com → p12-caldav.icloud.com). */
export function sameSite(a: string, b: string): boolean {
  const x = a.toLowerCase();
  const y = b.toLowerCase();
  if (x === y) return true;
  const tail = (host: string) => host.split('.').slice(-2).join('.');
  return x.includes('.') && y.includes('.') && !/^[\d.]+$/.test(x) && tail(x) === tail(y);
}

/** https, or http for localhost only. */
export function allowedUrl(url: URL): boolean {
  if (url.username || url.password) return false;
  return url.protocol === 'https:' || (url.protocol === 'http:' && (url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '[::1]'));
}

/** Requests to one CalDAV site with one login. */
export class Dav {
  private readonly fetchFn: FetchFn;
  private readonly auth: string;
  private readonly host: string;

  /** `home`: the server's address; the login is sent only to its site. */
  constructor(fetchFn: FetchFn, user: string, password: string, home: string) {
    this.fetchFn = fetchFn;
    this.auth = `Basic ${Buffer.from(`${user}:${password}`, 'utf8').toString('base64')}`;
    this.host = new URL(home).hostname;
  }

  async send(method: string, target: string, options: { depth?: '0' | '1'; body?: string; headers?: Record<string, string> } = {}): Promise<DavAnswer> {
    let url = new URL(target);
    for (let hop = 0; ; hop++) {
      if (!allowedUrl(url) || !sameSite(url.hostname, this.host)) throw new WorkforceError('unavailable', 'The calendar server sent Autark to another site.');
      const headers: Record<string, string> = { authorization: this.auth, ...(options.depth ? { depth: options.depth } : {}), ...(options.body !== undefined ? { 'content-type': 'application/xml; charset=utf-8' } : {}), ...options.headers };
      let response: FetchResponse;
      try {
        response = await this.fetchFn(url.href, { method, headers, body: options.body, redirect: 'manual', signal: AbortSignal.timeout(DAV_LIMITS.timeoutMs) });
      } catch (error) {
        const name = (error as { name?: string } | undefined)?.name;
        if (name === 'TimeoutError' || name === 'AbortError') throw new WorkforceError('timeout', 'The calendar server did not answer in time.', { details: { network: true } });
        throw new WorkforceError('unavailable', 'The calendar server could not be reached.', { details: { network: true } });
      }
      const location = response.headers.get('location');
      if ([301, 302, 307, 308].includes(response.status) && location) {
        if (hop >= DAV_LIMITS.redirects) throw new WorkforceError('unavailable', 'The calendar server redirected too often.');
        try { url = new URL(location, url); } catch { throw new WorkforceError('unavailable', 'The calendar server sent a redirect Autark cannot follow.'); }
        continue;
      }
      const text = method === 'DELETE' || response.status === 204 ? '' : await readCapped(response, DAV_LIMITS.bytes, 'The calendar server\'s answer').catch((error: unknown) => {
        if (error instanceof WorkforceError) throw error;
        throw new WorkforceError('unavailable', 'The calendar server\'s answer could not be read.');
      });
      const wait = Number(response.headers.get('retry-after'));
      return { status: response.status, text, etag: response.headers.get('etag') ?? undefined, ...(wait > 0 ? { retryAfter: wait } : {}), url: url.href };
    }
  }
}

/** A user-safe error for an answer that is no success (never the address or the body). */
export function refusal(status: number, what: string, retryAfter?: number): WorkforceError {
  if (status === 429 || status === 503) return new WorkforceError('rate_limited', 'The calendar server asks Autark to slow down.', retryAfter ? { retryAfterMs: retryAfter * 1000 } : undefined);
  if (status === 401 || status === 403) return new WorkforceError('forbidden', 'The calendar server refused the user name or app password.');
  if (status === 404 || status === 410) return new WorkforceError('not_found', `${what} was not found on the calendar server.`);
  if (status === 412) return new WorkforceError('conflict', 'The entry changed meanwhile; read the calendar again.');
  return new WorkforceError('unavailable', `The calendar server answered with HTTP ${status}.`);
}

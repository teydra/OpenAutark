// A fake CalDAV server for the CalDAV provider tests (29.11.2026): answers PROPFIND (principal, home, collections), REPORT
// calendar-query, GET, PUT and DELETE with etags and If-Match / If-None-Match, checks the Basic login, and speaks in two
// styles – 'icloud' (prefix-less DAV: default namespace, absolute hrefs on a partition host, entity-escaped calendar-data,
// PUT answers 201 without an ETag) and 'nextcloud' (d: / cal: prefixes, /.well-known/caldav redirect, CDATA, ETag on PUT).
// Owns: fixtures only. Never imported by src/.

import type { FetchFn, FetchResponse } from '../../../src/runtime/calendar/sources/http.ts';

export interface Collection { path: string; name: string; comps?: string[]; privileges: string[]; inbox?: boolean }
export interface Call { method: string; url: string; headers: Record<string, string>; body?: string }

export const reply = (status: number, body = '', headers: Record<string, string> = {}): FetchResponse => {
  const lower = Object.fromEntries(Object.entries(headers).map(([key, value]) => [key.toLowerCase(), value]));
  return { ok: status >= 200 && status < 300, status, headers: { get: (name) => lower[name.toLowerCase()] ?? null }, text: async () => body };
};

export class FakeCaldav {
  readonly style: 'icloud' | 'nextcloud';
  readonly user: string;
  readonly password: string;
  /** The host that answers first (the preset or the server given). */
  readonly entry: string;
  /** The host the calendars live on. */
  readonly home: string;
  readonly principal: string;
  readonly homePath: string;
  readonly collections: Collection[];
  readonly address: string;
  readonly resources = new Map<string, { etag: string; text: string }>();
  readonly calls: Call[] = [];
  /** Answers every request with this status (a refused login: 401), with `retryAfter` seconds as Retry-After. */
  failWith?: number;
  retryAfter?: number;
  /** Changes inside each calendar: its ctag. */
  private readonly changes = new Map<string, number>();
  private counter = 0;

  constructor(style: 'icloud' | 'nextcloud', options: { user?: string; password?: string; address?: string } = {}) {
    this.style = style;
    this.user = options.user ?? 'robin@example.org';
    this.password = options.password ?? 'abcd-efgh-ijkl-mnop';
    this.address = options.address ?? 'robin@example.org';
    if (style === 'icloud') {
      this.entry = 'caldav.icloud.com';
      this.home = 'p12-caldav.icloud.com';
      this.principal = '/1234567/principal/';
      this.homePath = '/1234567/calendars/';
      this.collections = [
        { path: '/1234567/calendars/home/', name: 'Home', privileges: ['read', 'write'] },
        { path: '/1234567/calendars/work/', name: 'Work', privileges: ['read', 'write'] },
        { path: '/1234567/calendars/tasks/', name: 'Reminders', comps: ['VTODO'], privileges: ['read', 'write'] },
        { path: '/1234567/calendars/inbox/', name: 'inbox', inbox: true, privileges: ['read'] },
      ];
    } else {
      this.entry = 'cloud.example.org';
      this.home = 'cloud.example.org';
      this.principal = '/remote.php/dav/principals/users/robin/';
      this.homePath = '/remote.php/dav/calendars/robin/';
      this.collections = [
        { path: '/remote.php/dav/calendars/robin/contact_birthdays/', name: 'Contact birthdays', privileges: ['read'] },
        { path: '/remote.php/dav/calendars/robin/personal/', name: 'Personal', privileges: ['read', 'all'] },
        { path: '/remote.php/dav/calendars/robin/tasks/', name: 'Tasks', comps: ['VTODO'], privileges: ['read', 'write'] },
      ];
    }
  }

  /** An entry as the server holds it. */
  put(path: string, text: string): string {
    const etag = `"e${++this.counter}"`;
    this.resources.set(path, { etag, text });
    this.bump(path);
    return etag;
  }

  private bump(path: string): void {
    const collection = this.collections.find((item) => path.startsWith(item.path));
    if (collection) this.changes.set(collection.path, (this.changes.get(collection.path) ?? 0) + 1);
  }

  /** Someone else changes the entry: a new etag. */
  touch(path: string): void { this.put(path, this.resources.get(path)!.text); }

  private tag(name: string, dav: boolean): string {
    if (this.style === 'icloud') return dav ? name : `C:${name}`;
    return dav ? `d:${name}` : `cal:${name}`;
  }

  private ns(): string {
    return this.style === 'icloud' ? 'xmlns="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav"' : 'xmlns:d="DAV:" xmlns:cal="urn:ietf:params:xml:ns:caldav"';
  }

  private multi(responses: string[]): FetchResponse {
    const d = (name: string) => this.tag(name, true);
    return reply(207, `<?xml version="1.0" encoding="UTF-8"?>\n<${d('multistatus')} ${this.ns()}>${responses.join('')}</${d('multistatus')}>`, { 'content-type': 'application/xml' });
  }

  private ok(href: string, props: string): string {
    const d = (name: string) => this.tag(name, true);
    return `<${d('response')}><${d('href')}>${href}</${d('href')}><${d('propstat')}><${d('prop')}>${props}</${d('prop')}><${d('status')}>HTTP/1.1 200 OK</${d('status')}></${d('propstat')}>`
      + `<${d('propstat')}><${d('prop')}><${d('getetag')}/></${d('prop')}><${d('status')}>HTTP/1.1 404 Not Found</${d('status')}></${d('propstat')}></${d('response')}>`;
  }

  private escape(text: string): string {
    if (this.style === 'nextcloud') return `<![CDATA[${text}]]>`;
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\r/g, '&#13;');
  }

  readonly fetch: FetchFn = async (url, init) => {
    this.calls.push({ method: init.method, url, headers: init.headers, body: init.body });
    const target = new URL(url);
    const d = (name: string) => this.tag(name, true);
    const c = (name: string) => this.tag(name, false);
    if (this.failWith) return reply(this.failWith, '', this.retryAfter ? { 'retry-after': String(this.retryAfter) } : {});
    const expected = `Basic ${Buffer.from(`${this.user}:${this.password}`).toString('base64')}`;
    if (init.headers.authorization !== expected) return reply(401, 'unauthorized');
    if (target.hostname !== this.entry && target.hostname !== this.home) return reply(404);
    const path = target.pathname;
    if (init.method === 'PROPFIND') {
      if (this.style === 'nextcloud' && path === '/.well-known/caldav') return reply(301, '', { location: '/remote.php/dav/' });
      const body = init.body ?? '';
      if (body.includes('current-user-principal')) {
        if (this.style === 'icloud' ? path !== '/' : path !== '/remote.php/dav/') return reply(404);
        return this.multi([this.ok(path, `<${d('current-user-principal')}><${d('href')}>${this.principal}</${d('href')}></${d('current-user-principal')}>`)]);
      }
      if (body.includes('calendar-home-set')) {
        if (path !== this.principal) return reply(404);
        const homeHref = this.style === 'icloud' ? `https://${this.home}:443${this.homePath}` : this.homePath;
        const dflt = this.collections.find((collection) => collection.name === 'Personal' || collection.name === 'Home');
        return this.multi([this.ok(path, `<${c('calendar-home-set')}><${d('href')}>${homeHref}</${d('href')}></${c('calendar-home-set')}>`
          + `<${c('calendar-user-address-set')}><${d('href')}>mailto:${this.address}</${d('href')}><${d('href')}>${this.principal}</${d('href')}></${c('calendar-user-address-set')}>`
          + (this.style === 'nextcloud' ? `<${c('schedule-default-calendar-URL')}><${d('href')}>${dflt!.path}</${d('href')}></${c('schedule-default-calendar-URL')}>` : ''))]);
      }
      if (body.includes('supported-calendar-component-set')) {
        if (path !== this.homePath || target.hostname !== this.home) return reply(404);
        const items = this.collections.map((collection) => {
          const type = collection.inbox ? `<${c('schedule-inbox')}/>` : `<${c('calendar')}/>`;
          const comps = (collection.comps ?? ['VEVENT', 'VTODO']).map((name) => `<${c('comp')} name="${name}"/>`).join('');
          const privileges = collection.privileges.map((name) => `<${d('privilege')}><${d(name)}/></${d('privilege')}>`).join('');
          return this.ok(this.style === 'icloud' ? `https://${this.home}:443${collection.path}` : collection.path,
            `<${d('resourcetype')}><${d('collection')}/>${type}</${d('resourcetype')}><${d('displayname')}>${collection.name}</${d('displayname')}><${d('getctag')}>ctag-${this.changes.get(collection.path) ?? 0}</${d('getctag')}>`
            + `<${c('supported-calendar-component-set')}>${comps}</${c('supported-calendar-component-set')}><${d('current-user-privilege-set')}>${privileges}</${d('current-user-privilege-set')}>`);
        });
        return this.multi([this.ok(this.homePath, `<${d('resourcetype')}><${d('collection')}/></${d('resourcetype')}>`), ...items]);
      }
      return reply(400);
    }
    if (init.method === 'REPORT') {
      const body = init.body ?? '';
      const collection = this.collections.find((item) => item.path === path);
      if (!collection) return reply(404);
      const entry = (href: string, value: { etag: string; text: string }, data: boolean) =>
        this.ok(href, `<${d('getetag')}>${value.etag}</${d('getetag')}>${data ? `<${c('calendar-data')}>${this.escape(value.text)}</${c('calendar-data')}>` : ''}`);
      if (body.includes('calendar-multiget')) {
        const hrefs = [...body.matchAll(/<d:href>([^<]*)<\/d:href>/g)].map((match) => match[1].replace(/&amp;/g, '&'));
        return this.multi(hrefs.flatMap((href) => { const value = this.resources.get(href); return value ? [entry(href, value, true)] : []; }));
      }
      if (!body.includes('time-range')) return reply(400);
      const data = body.includes('calendar-data'); // without it: the inventory, by address and version
      return this.multi([...this.resources].filter(([key]) => key.startsWith(path)).map(([key, value]) => entry(key, value, data)));
    }
    const found = this.resources.get(path);
    if (init.method === 'GET') return found ? reply(200, found.text, { etag: found.etag, 'content-type': 'text/calendar' }) : reply(404);
    if (init.method === 'PUT') {
      if (init.headers['if-none-match'] === '*' && found) return reply(412);
      if (init.headers['if-match'] && init.headers['if-match'] !== found?.etag) return reply(412);
      const etag = this.put(path, init.body ?? '');
      return reply(found ? 204 : 201, '', this.style === 'nextcloud' ? { etag } : {});
    }
    if (init.method === 'DELETE') {
      if (!found) return reply(404);
      if (init.headers['if-match'] && init.headers['if-match'] !== found.etag) return reply(412);
      this.resources.delete(path);
      this.bump(path);
      return reply(204);
    }
    return reply(405);
  };
}

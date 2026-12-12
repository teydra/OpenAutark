// Finding a CalDAV account's server and calendars from its address (29.11.2026): shipped presets by the address's domain
// (iCloud, Fastmail, GMX, web.de, mailbox.org, Posteo, Yahoo), an honest "not here" for Google and Outlook addresses
// (they connect another way), then the server the person gave, the domain's /.well-known/caldav and its DNS SRV record.
// Then the standard walk: current-user-principal → calendar-home-set → the collections that hold events and the one to
// write to. Only the domain is looked up; server answers are data.
// Owns: the candidate addresses and the discovery walk. Never: stores anything, or a password / address in an error text.

import { resolveSrv as dnsResolveSrv } from 'node:dns/promises';
import { WorkforceError } from '../../../../shared/errors.ts';
import type { CaldavInput } from '../../../../shared/model/calendar.ts';
import { allowedUrl, BODIES, child, Dav, dig, multistatus, refusal, textAt, type XNode } from './dav.ts';

export type SrvResolver = (name: string) => Promise<Array<{ name: string; port: number; priority?: number }>>;
export const defaultSrv: SrvResolver = (name) => dnsResolveSrv(name);

const PRESETS: Array<{ domains: string[]; server: string }> = [
  { domains: ['icloud.com', 'me.com', 'mac.com'], server: 'https://caldav.icloud.com' },
  { domains: ['fastmail.com', 'fastmail.fm'], server: 'https://caldav.fastmail.com' },
  { domains: ['gmx.de', 'gmx.net', 'gmx.at', 'gmx.ch'], server: 'https://caldav.gmx.net' },
  { domains: ['web.de'], server: 'https://caldav.web.de' },
  { domains: ['mailbox.org'], server: 'https://dav.mailbox.org' },
  { domains: ['posteo.de', 'posteo.net'], server: 'https://posteo.de:8443' },
  { domains: ['yahoo.com'], server: 'https://caldav.calendar.yahoo.com' },
];
const GOOGLE = /^(gmail|googlemail)\.com$/;
const MICROSOFT = /^(outlook|hotmail|live)\.[a-z.]{2,6}$|^msn\.com$/;
const DOMAIN = /^(?=.{3,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

export const isEmail = (value: string) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value.trim());
export const domainOf = (address: string): string | undefined => {
  const domain = /@([^@\s]+)$/.exec(address.trim())?.[1].toLowerCase().replace(/\.$/, '');
  return domain && DOMAIN.test(domain) ? domain : undefined;
};

/** The preset server of the address's domain, if it has one. */
export const presetServer = (address: string): string | undefined => PRESETS.find((entry) => entry.domains.includes(domainOf(address) ?? ''))?.server;

/** The server the person gave: https (plain http for localhost only), no login in it; a bare host name is read as https. */
export function givenServer(value: string): URL {
  const bad = () => new WorkforceError('bad_request', 'Give the server address as https://your-server.example.');
  let url: URL;
  try { url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(value.trim()) ? value.trim() : `https://${value.trim()}`); } catch { throw bad(); }
  if (!allowedUrl(url) || !url.hostname) throw bad();
  url.search = '';
  url.hash = '';
  return url;
}

/** The addresses to ask for the principal, best first, computed lazily (the SRV lookup only when nothing before it answered). */
export async function* candidates(input: CaldavInput, srv: SrvResolver): AsyncGenerator<URL> {
  const domain = domainOf(input.address);
  if (input.server?.trim()) {
    const url = givenServer(input.server);
    if (url.pathname === '/') yield new URL('/.well-known/caldav', url);
    yield url;
    return;
  }
  if (!domain) throw new WorkforceError('bad_request', 'Give the e-mail address of the account (or the server address).');
  if (GOOGLE.test(domain)) throw new WorkforceError('bad_request', 'Google calendars connect through Google sign-in or their secret address in iCal format.');
  if (MICROSOFT.test(domain)) throw new WorkforceError('bad_request', 'Outlook calendars connect through Microsoft sign-in or their published ICS address.');
  const preset = PRESETS.find((entry) => entry.domains.includes(domain));
  if (preset) { yield new URL(`${preset.server}/`); return; }
  yield new URL(`https://${domain}/.well-known/caldav`);
  try {
    const [record] = (await srv(`_caldavs._tcp.${domain}`)).sort((a, b) => (a.priority ?? 0) - (b.priority ?? 0));
    if (record?.name && DOMAIN.test(record.name.toLowerCase().replace(/\.$/, ''))) {
      const host = `https://${record.name.replace(/\.$/, '')}${record.port && record.port !== 443 ? `:${record.port}` : ''}`;
      yield new URL('/.well-known/caldav', host);
      yield new URL('/', host);
    }
  } catch { /* no SRV record */ }
}

export interface FoundCalendar { path: string; name: string; writable: boolean; color?: string; /** Changes with every change inside the calendar. */ ctag?: string }
export interface Found {
  /** The origin the calendars live on (iCloud: the account's own partition host). */
  server: string;
  /** The path that holds the calendars (listed again at each read). */
  home: string;
  calendars: FoundCalendar[];
  writeHref?: string;
  /** The account's own e-mail address from calendar-user-address-set. */
  address?: string;
}

const hrefs = (node: XNode | undefined) => (node?.kids ?? []).filter((kid) => kid.name === 'href').map((kid) => kid.text.trim()).filter(Boolean);
const WRITE = ['write', 'write-content', 'all'];
const PREFERRED = /calendar|kalender|home|personal|default/i;

/** The origin plus path of `href` as the server meant it, relative to the address the answer came from. */
function resolve(href: string, base: string): URL | undefined {
  try { const url = new URL(href, base); return allowedUrl(url) ? url : undefined; } catch { return undefined; }
}

/** The collections that hold events in a listing of the calendar home (PROPFIND depth 1 answered from `url`). */
export function collections(xml: string, url: string, origin: string): FoundCalendar[] {
  const calendars: FoundCalendar[] = [];
  for (const response of multistatus(xml)) {
    const prop = response.prop;
    if (!dig(prop, 'resourcetype', 'calendar')) continue;
    const components = child(prop, 'supported-calendar-component-set');
    if (components && components.kids.length && !components.kids.some((kid) => kid.name === 'comp' && kid.attrs.name?.toUpperCase() === 'VEVENT')) continue;
    const at = resolve(response.href, url);
    if (!at || at.origin !== origin) continue;
    const privileges = child(prop, 'current-user-privilege-set');
    // a server that does not report privileges is tried (a refused write says so then)
    const writable = !privileges || privileges.kids.some((privilege) => privilege.kids.some((kid) => WRITE.includes(kid.name)));
    const color = /^#[0-9a-f]{6}/i.exec(textAt(prop, 'calendar-color') ?? '')?.[0];
    const ctag = textAt(prop, 'getctag') ?? textAt(prop, 'sync-token');
    calendars.push({ path: at.pathname + at.search, name: textAt(prop, 'displayname') ?? '', writable, ...(color ? { color } : {}), ...(ctag ? { ctag } : {}) });
  }
  return calendars;
}

/** The principal → home → collections walk from `start`. undefined: nothing calendar-like there (try the next candidate). Throws 'forbidden' for a refused login. */
export async function walk(dav: Dav, start: URL): Promise<Found | undefined> {
  const asked = await dav.send('PROPFIND', start.href, { depth: '0', body: BODIES.principal });
  if ([401, 403, 429, 503].includes(asked.status)) throw refusal(asked.status, 'The account', asked.retryAfter);
  if (asked.status !== 207) return undefined;
  const first = multistatus(asked.text)[0];
  const principalHref = hrefs(dig(first?.prop, 'current-user-principal'))[0];
  const principal = (principalHref && resolve(principalHref, asked.url)) || new URL(asked.url);
  const homeAnswer = await dav.send('PROPFIND', principal.href, { depth: '0', body: BODIES.home });
  if ([401, 403, 429, 503].includes(homeAnswer.status)) throw refusal(homeAnswer.status, 'The account', homeAnswer.retryAfter);
  if (homeAnswer.status !== 207) return undefined;
  const props = multistatus(homeAnswer.text)[0]?.prop;
  const homeHref = hrefs(child(props, 'calendar-home-set'))[0];
  const home = homeHref && resolve(homeHref, homeAnswer.url);
  if (!home) return undefined;
  const mailto = hrefs(child(props, 'calendar-user-address-set')).map((value) => /^mailto:(.+)$/i.exec(value)?.[1]?.trim().toLowerCase()).find((value) => value && isEmail(value));
  const defaultHref = hrefs(child(props, 'schedule-default-calendar-url'))[0];
  const listing = await dav.send('PROPFIND', home.href, { depth: '1', body: BODIES.calendars });
  if ([401, 403, 429, 503].includes(listing.status)) throw refusal(listing.status, 'The account', listing.retryAfter);
  if (listing.status !== 207) return undefined;
  const calendars = collections(listing.text, listing.url, home.origin);
  if (!calendars.length) return undefined;
  const preferred = defaultHref ? resolve(defaultHref, homeAnswer.url) : undefined;
  const byDefault = preferred && calendars.find((calendar) => calendar.writable && calendar.path.replace(/\/$/, '') === preferred.pathname.replace(/\/$/, ''));
  const write = byDefault ?? calendars.find((calendar) => calendar.writable && PREFERRED.test(calendar.name)) ?? calendars.find((calendar) => calendar.writable);
  return { server: home.origin, home: home.pathname, calendars, ...(write ? { writeHref: write.path } : {}), ...(mailto ? { address: mailto } : {}) };
}

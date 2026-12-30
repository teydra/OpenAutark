// The logins a Moonwalk job may use: the company's saved ones, by name.
// Owns: the name each gets for the job, which site or app it was saved for, and that its value leaves the vault only for that
// one or for the place the choice allowed (logins.ts). A place is a site's host, `app:<package>` or `pc:<program>`.
// Never: hands a value to a model, a log or an error, or uses what the app holds
// for itself.

import { SYSTEM_ID } from '../../shared/ids.ts';
import type { SecretGroup, SecretInfo } from '../../shared/model/security.ts';
import type { RuntimeServices } from '../contracts.ts';
import { secretHostRank, secretWebHost } from '../secrets/hosts.ts';
import { heldByApp } from '../secrets/units.ts';
import { siteOwnsApp } from './app-links.ts';
import type { MoonLogins } from './types.ts';

type Services = Pick<RuntimeServices, 'db' | 'secrets' | 'settings'>;
interface Saved { name: string; about: string; source?: string; user?: string; password: string }

const USER = /^(?:user ?-?_?name|user|e-?mail|login)$/i;
const REF = /^@([\w-]+)\.(user|password)$/;
const ABOUT_MAX = 160;

/** The label as the worker can write it: letters, digits, _ and -, and no name twice. */
function nameFor(label: string, taken: ReadonlySet<string>): string {
  const plain = label.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'login';
  let name = plain;
  for (let i = 2; taken.has(name); i++) name = `${plain}-${i}`;
  return name;
}

function aboutOf(group: SecretGroup): string {
  return [group.label, group.source, group.description, ...(group.tags ?? [])].filter(Boolean).join(', ').replace(/\s+/g, ' ').slice(0, ABOUT_MAX);
}

function read(services: Services): Map<string, Saved> {
  const held = heldByApp(services);
  const fields = new Map<string, SecretInfo[]>();
  for (const info of services.secrets.list()) {
    if (info.group) fields.set(info.group.id, [...(fields.get(info.group.id) ?? []), info]);
  }
  const out = new Map<string, Saved>();
  const taken = new Set<string>();
  for (const group of services.secrets.groups()) {
    const own = fields.get(group.id) ?? [];
    if (group.kind !== 'login' || group.createdBy === SYSTEM_ID || held.has(group.id) || own.some(({ id }) => held.has(id))) continue;
    const password = own.find((info) => info.kind === 'password' && !info.unreadable);
    if (!password) continue;
    const user = own.find((info) => USER.test(info.field ?? '') && !info.unreadable);
    const name = nameFor(group.label, taken);
    taken.add(name);
    out.set(name, { name, about: aboutOf(group), password: password.id, ...(group.source ? { source: group.source } : {}), ...(user ? { user: user.id } : {}) });
  }
  return out;
}

/** A store that cannot be read gives no logins: most jobs need none, and those go on. */
function readable(services: Services): Map<string, Saved> {
  try { return read(services); } catch { return new Map(); }
}

const bareHost = (host: string): string => host.replace(/^www\./, '');

/**
 * How well a saved login fits this place; 0: not at all. On the web by the store's own rule (secretHostRank): the very site first,
 * then the main domain it was saved for, never a sibling or a host that different people share (github.io). An app's package never
 * counts as a site, however much it looks like one.
 */
function fit(place: string, source?: string): number {
  if (!place || !source || place.startsWith('pc:')) return 0;
  if (!place.startsWith('app:')) {
    const site = secretWebHost(source);
    return site ? secretHostRank(bareHost(place), bareHost(site)) : 0;
  }
  const pkg = place.slice(4);
  // Password managers note an app as android://<signature>@<package>/, and an import keeps that as "android app <package>" (import-parse.ts).
  // A bare name could be a site's, and an app can call itself like one.
  return /^android(?::\/\/(?:[^@/\s]*@)?| app )([\w.]+)\/?$/.exec(source.trim())?.[1] === pkg ? 2 : 0;
}

/** The saved logins for one job of this agent, read once in it. */
export function savedLogins(services: Services, agentId: string, owns = siteOwnsApp): MoonLogins {
  let all: Map<string, Saved> | undefined;
  const logins = (): Map<string, Saved> => all ??= readable(services);
  /** A login that was picked goes to one place at most in a job, besides the site it was saved for. */
  const allowed = new Map<string, string>();
  return {
    noted(place) {
      const fitting = [...logins().values()].map(({ name, source }) => ({ name, rank: fit(place, source) })).filter(({ rank }) => rank > 0);
      const best = Math.max(0, ...fitting.map(({ rank }) => rank));
      return fitting.filter(({ rank }) => rank === best).map(({ name }) => name);
    },
    // An app is mostly one of a site, and its login was saved there: those can be picked too, and allow() asks the site.
    open: (place) => [...logins().values()].filter(({ source }) => !source || (place.startsWith('app:') && !!secretWebHost(source)))
      .map(({ name, about }) => ({ name, about })),
    async allow(name, place) {
      const login = logins().get(name);
      if (!login || !place) return false;
      const known = allowed.get(name);
      if (known !== undefined) return known === place;
      if (login.source) {
        const site = place.startsWith('app:') ? secretWebHost(login.source) : undefined;
        if (!site || !(await owns(site, place.slice(4)))) return false;
      }
      if (allowed.has(name)) return allowed.get(name) === place; // another place was quicker while the site was asked
      allowed.set(name, place);
      return true;
    },
    about: (name) => logins().get(name)?.about ?? '',
    async value(ref, place) {
      const [, name = '', part] = REF.exec(ref) ?? [];
      const login = logins().get(name);
      if (!login) return { why: `there is no login ${ref}` };
      if (!place || !(fit(place, login.source) > 0 || allowed.get(name) === place)) return { why: `@${name} does not belong to ${place.replace(/^(?:app|pc):/, '') || 'this place'}` };
      const id = part === 'user' ? login.user : login.password;
      if (!id) return { why: `@${name} has no user name saved` };
      try {
        return { value: await services.secrets.use(id, agentId, place) };
      } catch {
        return { why: `@${name} could not be read from the saved logins` }; // the vault's own words may name more than the worker needs
      }
    },
  };
}

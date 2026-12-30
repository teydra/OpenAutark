// The logins a Moonwalk job may use: the company's saved ones, by name.
// Owns: the name each gets for the job, which site it was saved for, and that its value leaves the vault only for that site
// or for the one the choice allowed (logins.ts). Never: hands a value to a model, a log or an error, or uses what the app holds
// for itself.

import { SYSTEM_ID } from '../../shared/ids.ts';
import type { SecretGroup, SecretInfo } from '../../shared/model/security.ts';
import type { RuntimeServices } from '../contracts.ts';
import { secretHostRank } from '../secrets/hosts.ts';
import { heldByApp } from '../secrets/units.ts';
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

/** The saved logins for one job of this agent, read once in it. */
export function savedLogins(services: Services, agentId: string): MoonLogins {
  let all: Map<string, Saved> | undefined;
  const logins = (): Map<string, Saved> => all ??= readable(services);
  /** A login without a site goes to one site at most in a job. */
  const allowed = new Map<string, string>();
  return {
    noted: (host) => [...logins().values()]
      .map(({ name, source }) => ({ name, rank: source ? secretHostRank(host, source) : 0 }))
      .filter(({ rank }) => rank > 0).sort((a, b) => b.rank - a.rank).map(({ name }) => name),
    open: () => [...logins().values()].filter(({ source }) => !source).map(({ name, about }) => ({ name, about })),
    allow(name, host) {
      const login = logins().get(name);
      if (login && !login.source && host && !allowed.has(name)) allowed.set(name, host);
    },
    about: (name) => logins().get(name)?.about ?? '',
    async value(ref, host) {
      const [, name = '', part] = REF.exec(ref) ?? [];
      const login = logins().get(name);
      if (!login) return { why: `there is no login ${ref}` };
      const fits = !!host && (login.source ? secretHostRank(host, login.source) > 0 : allowed.get(name) === host);
      if (!fits) return { why: `@${name} does not belong to ${host || 'this place'}` };
      const id = part === 'user' ? login.user : login.password;
      if (!id) return { why: `@${name} has no user name saved` };
      try {
        return { value: await services.secrets.use(id, agentId, host) };
      } catch {
        return { why: `@${name} could not be read from the saved logins` }; // the vault's own words may name more than the worker needs
      }
    },
  };
}

// Team › People, pure parts (F-52): status labels, the "reports to" choices (the owner, other people
// or agents – one org chart), who reports to whom, and the short code grouping.
// B-041 §8: the org chart with people as nodes (peopleOrg: an agent under a person nests under that
// person), whom an agent reports to from this connection's side (managerOf: no manager is the top –
// the caller on the owner's PC, the CEO on a person's device) and which side a chat message is drawn
// on (messageSide: only the caller's own words are the right-hand bubble).
// F13/F14 (owner 15.11.2026): who is in the org chart and who still sits under "Invited" (splitInvited: a person counts
// once they joined). F13: the role choice – a member or a second CEO – and its line (ROLE_OPTIONS, roleHint).
// CEO 16.12.2026 (task 2.1.28): nobody fills in person fields any more – a person comes by one click on Accept, named
// by the joining device, so newPersonOf and team/person-fields.tsx are gone. 2.1.83: what "Remove access" says goes
// (accessGoesText: their devices by name).
// Owns: these derivations. Never: calls the runtime or renders.

import { HUMAN_ID } from '../../shared/ids.ts';
import type { Message } from '../../shared/model/chat.ts';
import type { Device } from '../../shared/model/devices.ts';
import type { Agent } from '../../shared/model/org.ts';
import { externalIds } from '../../shared/model/external-contacts.ts';
import { isHumanActor, OWNER_ALIAS } from '../../shared/model/people.ts';
import type { Person, PersonRole } from '../../shared/model/people.ts';
import { buildOrg, type OrgEntry } from './model.ts';

export function statusLabel(person: Pick<Person, 'owner' | 'status'>): string {
  if (person.owner) return 'Owner';
  return person.status === 'active' ? 'Active' : person.status === 'invited' ? 'Invited' : 'Access removed';
}

/** Choices for "Reports to": nobody, the owner, other active people, active agents (never the person themself). Of the
 * company's people a linked PC lists (fromEmployer) only the CEO ('owner'): a save refuses the others. */
export function managerOptions(selfId: string | undefined, people: readonly Person[], agents: readonly Agent[]): Array<{ value: string; label: string }> {
  const out = [{ value: '', label: 'Nobody (top of the organisation)' }];
  for (const person of people) {
    if (person.id === selfId || person.status === 'revoked' || person.nameOnly || (person.fromEmployer && person.id !== OWNER_ALIAS)) continue;
    out.push({ value: person.id, label: person.title ? `${person.name} · ${person.title}` : person.name });
  }
  for (const agent of agents) {
    if (agent.archivedAt !== undefined) continue;
    out.push({ value: agent.id, label: `${agent.name}${agent.role ? ` · ${agent.role}` : ''} (agent)` });
  }
  return out;
}

/**
 * 2.1.83 (review of PR 903): the body of "Remove access" – which devices go, by name, so nobody learns afterwards that a
 * PC left the company: a PC in the devices list that joined for them (its person, or a member's PC under their name, as
 * Settings › Devices pairs them) and their phones and browsers. A list not loaded yet names none: then it says that their
 * PCs leave the company.
 */
export function accessGoesText(person: Pick<Person, 'id' | 'name' | 'devices'>, devices: ReadonlyArray<Pick<Device, 'name' | 'personId' | 'userName' | 'member' | 'self' | 'status'>>): string {
  const pcs = devices.filter((device) => !device.self && device.status !== 'revoked' && (device.personId === person.id || (device.member === true && device.userName === person.name)));
  const names = [...new Set([...pcs, ...(person.devices ?? [])].map((device) => device.name.trim()).filter(Boolean))];
  const rest = 'They leave their chats and their open work goes back to the team. Their messages stay.';
  return names.length
    ? `Their devices go: ${names.join(', ')} – signed out at once and out of the company's devices list. ${rest}`
    : `Their devices are signed out at once and their PCs leave the company's devices list. ${rest}`;
}

/** F13: the role choice – a member of the organisation, or a second CEO beside the owner. */
export const ROLE_OPTIONS: Array<{ value: PersonRole; label: string }> = [{ value: 'member', label: 'Member' }, { value: 'ceo', label: 'CEO' }];

/** F13: the line under the role choice (it has its place for either role, so nothing below moves). */
export function roleHint(role: PersonRole): string {
  return role === 'ceo'
    ? 'Like you: every agent, person, task and company chat – not your plans, keys, secrets, Settings or 1:1s'
    : 'Their own chats, with the agents and permissions you give them';
}

// ------------------------------------------------------------------ one org chart (B-041 §8)

/** A person in the org chart with the people and the agent branches that report to them. */
export interface PersonEntry { person: Person; people: PersonEntry[]; agents: OrgEntry[] }

/** The organisation's top from this connection's side: the owner's row ('human' on the owner's PC, 'owner' on a person's device). */
export function topPersonId(people: ReadonlyArray<Pick<Person, 'id' | 'owner'>>): string {
  return people.find((person) => person.owner)?.id ?? HUMAN_ID;
}

/**
 * The people part of the one org chart. `tree` is buildOrg's agent forest (an agent whose manager
 * is no agent is one of its roots). A root whose manager is a listed person other than the top
 * moves under that person with its whole branch; the top's own agents (no manager, or the top's
 * id) stay in `agents` – the space-grouped tree under People – and so does a root whose person
 * manager is not listed. People nest under a listed person manager (a cycle is broken: such a
 * person becomes a root); the top first, removed access last, else by name.
 */
export function peopleOrg(people: readonly Person[], tree: readonly OrgEntry[]): { people: PersonEntry[]; agents: OrgEntry[] } {
  const top = topPersonId(people);
  const byId = new Map(people.map((person) => [person.id, person]));
  const underPerson = new Map<string, OrgEntry[]>();
  const agents: OrgEntry[] = [];
  for (const entry of tree) {
    const manager = entry.agent.managerId;
    if (manager && manager !== top && byId.has(manager)) push(underPerson, manager, entry);
    else agents.push(entry);
  }
  const children = new Map<string, Person[]>();
  const roots: Person[] = [];
  for (const person of people) {
    const manager = person.managerId && person.managerId !== person.id ? byId.get(person.managerId) : undefined;
    if (manager && !reaches(person.id, manager.id, byId)) push(children, manager.id, person);
    else roots.push(person);
  }
  const order = (a: Person, b: Person) => Number(b.id === top) - Number(a.id === top)
    || Number(a.status === 'revoked') - Number(b.status === 'revoked') || a.name.localeCompare(b.name);
  const build = (person: Person): PersonEntry => ({
    person,
    people: (children.get(person.id) ?? []).sort(order).map(build),
    agents: underPerson.get(person.id) ?? [],
  });
  return { people: roots.sort(order).map(build), agents };
}

function push<T>(map: Map<string, T[]>, key: string, value: T): void {
  const list = map.get(key);
  if (list) list.push(value); else map.set(key, [value]);
}

/** One row of the team list, `depth` levels under the top. */
export type TeamRow = { depth: number; person: Person; agent?: undefined } | { depth: number; agent: Agent; person?: undefined };

/** The whole organisation as a list: under each person their people, then their agents, each followed by their own. */
export function teamRows(people: readonly Person[], agents: readonly Agent[]): TeamRow[] {
  const chart = peopleOrg(people, buildOrg(agents));
  const top = topPersonId(people);
  const rows: TeamRow[] = [];
  const branch = (entries: readonly OrgEntry[], depth: number) => {
    for (const entry of entries) { rows.push({ depth, agent: entry.agent }); branch(entry.reports, depth + 1); }
  };
  const walk = (entry: PersonEntry, depth: number) => {
    rows.push({ depth, person: entry.person });
    for (const report of entry.people) walk(report, depth + 1);
    branch(entry.agents, depth + 1);
    if (entry.person.id === top) branch(chart.agents, depth + 1);
  };
  for (const entry of chart.people) walk(entry, 0);
  if (!people.some((person) => person.id === top)) branch(chart.agents, 0);
  return rows;
}

/** True when following managers up from `from` comes back to `self` (a cycle in damaged data). */
function reaches(self: string, from: string, byId: ReadonlyMap<string, Pick<Person, 'id' | 'managerId'>>): boolean {
  const seen = new Set<string>();
  for (let id: string | undefined = from; id && !seen.has(id); id = byId.get(id)?.managerId) {
    if (id === self) return true;
    seen.add(id);
  }
  return false;
}

/** Whom an agent reports to, as the agent page shows it. */
export type ManagerRef = { kind: 'self' } | { kind: 'agent'; id: string } | { kind: 'person'; id: string };

/**
 * An agent's manager from this connection's side. No manager (or an id that is neither an agent
 * nor a human – a removed manager) is the organisation's top: the caller on the owner's PC
 * ("You"), the CEO ('owner') on a person's device. 'human' is always the caller.
 */
export function managerOf(managerId: string | undefined, options: { isAgent: (id: string) => boolean; isPerson?: (id: string) => boolean; personSession: boolean }): ManagerRef {
  const top: ManagerRef = options.personSession ? { kind: 'person', id: OWNER_ALIAS } : { kind: 'self' };
  if (!managerId) return top;
  if (managerId === HUMAN_ID) return { kind: 'self' };
  if (options.isAgent(managerId)) return { kind: 'agent', id: managerId };
  const person = options.isPerson?.(managerId) || isHumanActor(managerId);
  return person ? { kind: 'person', id: managerId } : top;
}

/**
 * Where a chat message is drawn: 'own' – the caller's words, the right-hand bubble without a name
 * ('human' is the caller on every device); 'person' – another human (a colleague, or the CEO on a
 * person's device), on the left with name and round avatar; 'other' – agents, external contacts, system.
 */
export function messageSide(message: Pick<Message, 'authorKind' | 'authorId'>): 'own' | 'person' | 'other' {
  if (message.authorKind !== 'human') return 'other';
  return message.authorId === HUMAN_ID ? 'own' : 'person';
}

/** The IDs a person's page shows (task 1.1.9, 20.12.2026) – also for someone this device does not know, who left the
 *  company or is outside it: their id here; an outside contact's ('ext:<channel>:<id>') channel and id. None for the
 *  caller or, on a person's device, the CEO – their ids are the Company ID (Settings › Team, Add a person) and My ID (the profile menu). */
export function personIds(id: string): Array<{ label: string; value: string }> {
  if (id === HUMAN_ID || id === OWNER_ALIAS) return [];
  const outside = externalIds(id);
  if (!outside) return [{ label: 'ID', value: id }];
  return [{ label: 'Channel', value: outside.channel }, { label: 'ID', value: outside.id }].filter((row) => row.value);
}

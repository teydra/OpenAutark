// People of the organisation in the client (F-52): the list the owner manages (Team › People) or,
// on a person's device, the directory (ids from the person's side: 'human' = them, 'owner' = the
// CEO). Loaded on every (re)connect when this connection may read it, kept fresh by
// `person.upserted` and (F14) `person.removed`. Views name and draw a chat member, a message author or a task owner that is
// not an agent from here (store.agentName, avatar.tsx). phone-local 02.12.2026: a phone app whose local store holds people (a CEO
// user's phone: the people rows are units of its window) reads them from there (pwa/local-page.ts takePeople) – no call, no event;
// a member's phone, whose window carries no people rows, loads them by call as before (the fallback).
// Owns: the people signal, its loader and name lookups. Never: changes people (the Team view calls
// people.* itself) or polls.

import { computed, signal } from '@preact/signals';
import { hasJoined, type Person } from '../../shared/model/people.ts';
import { thingGone } from './router.ts';
import { rpc } from './rpc.ts';
import { can, session } from './session.ts';

export const people = signal<Person[]>([]);
export const peopleMap = computed(() => new Map(people.value.map((person) => [person.id, person])));
/** True once this device got the people (a call or its local store): only then is someone not among them gone (task 1.1.9). */
export const peopleRead = signal(false);

/** True on a person's device (not the owner's window or the owner's phones). */
export function isPersonSession(): boolean {
  return session.value?.kind === 'person';
}

/** A person's display name by id (the owner's view: 'per_…' and 'human'; a person's view: 'owner' and colleagues). */
export function personName(id: string): string | undefined {
  return peopleMap.value.get(id)?.name;
}

/** People other than the caller who are still in the organisation, by name – the ones a chat can add. Team-Call
 *  21.11.2026: a company colleague shown on an employee's PC (fromEmployer) is no member here, so no chat picker lists them. */
export function colleagues(): Person[] {
  return people.value.filter((person) => person.status !== 'revoked' && person.id !== 'human' && !person.fromEmployer).sort((a, b) => a.name.localeCompare(b.name));
}

/** Whether anybody else is in this company. Alone, "the company's" and "mine" are the same, so nothing offers the difference. */
export const isShared = (): boolean => isPersonSession() || colleagues().some(hasJoined);

/** True once a phone app's local store gave the people (pwa/local-page.ts): then they are its, not a call's or an event's. */
let fromStore = false;

/** The people as this device's local store holds them (a phone app). */
export function takePeople(list: Person[]): void {
  fromStore = true;
  people.value = list;
  peopleRead.value = true;
}

/** The people as the device's copy keeps them (pwa/device-copy.ts): none where the local store holds them. */
export const peopleToKeep = (): Person[] => (fromStore ? [] : people.peek());

/** The last known people at a start without a PC (22.12.2026: the own row and every colleague were missing then). peopleRead
 *  stays as it is: who is not among them may have come since. */
export function restorePeople(list: Person[]): void {
  if (!fromStore && list.length) people.value = list;
}

export async function loadPeople(current?: () => boolean): Promise<void> {
  if (fromStore) return;
  if (!can('people.list')) { people.value = []; return; }
  try {
    const list = await rpc.call('people.list');
    if (!current || current()) { people.value = list; peopleRead.value = true; }
  } catch { /* keep what is shown; the next connect loads again */ }
}

export function upsertPerson(person: Person): void {
  const index = people.value.findIndex((entry) => entry.id === person.id);
  if (index === -1) people.value = [...people.value, person];
  else { const next = people.value.slice(); next[index] = person; people.value = next; }
}

/** F14: a person who never joined left for good (people.remove, here or on my other PC). */
export function dropPerson(id: string): void {
  thingGone('person', id); // Back passes their page (router.ts)
  if (people.value.some((entry) => entry.id === id)) people.value = people.value.filter((entry) => entry.id !== id);
}

/** Called once from store-events.ts: loads after each connect (once session.info is known) and applies changes. */
export function wirePeople(): void {
  rpc.on('person.upserted', (person) => { if (!fromStore) upsertPerson(person); });
  rpc.on('person.removed', ({ id }) => { if (!fromStore) dropPerson(id); });
}

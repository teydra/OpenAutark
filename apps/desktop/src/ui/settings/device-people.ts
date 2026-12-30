// Settings › Devices as the person reads it (2.1.163, CEO 22.12.2026: "list the users and below each their devices"): one group
// per person – the one using this page first, then the others by name, devices of nobody known last –, each with their devices:
// the one in the hand first, then the order of device-wake.ts shownDevices. A PC inside a phone's Autark app (caps.onPhone)
// stands under its phone, if both are the same person's: it says that phone itself, and it leaves with it (devices/remove.ts).
// Whose a device is, says its user number (Device.user); its person link and its name only where a row has none. Which device this
// page runs on, the runtime says: `self` in the PC's own window, session.info `device` for a phone or browser (the PC such a page
// is connected to is `self` too, but not the device in the hand).
// Of these the page shows the person using it open, the others in a closed list (apart, 23.12.2026).
// Owns: that grouping, its order and which of them stand open. Never: words (connect-text.ts), rendering, or signals (callers pass what they read).

import type { SessionInfo } from '../../shared/api/methods.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import type { Device } from '../../shared/model/devices.ts';
import { OWNER_ALIAS, type Person } from '../../shared/model/people.ts';
import { shownDevices } from './device-wake.ts';

type Known = Pick<Person, 'id' | 'name' | 'nameOnly'>;

export interface DeviceNode {
  device: Device;
  /** This page runs on it. */
  here: boolean;
  /** Another device of the list has the same name, so the row says more to tell them apart. */
  twin: boolean;
  /** The PC inside this phone's Autark app. */
  inside: DeviceNode[];
}

export interface DevicePerson {
  key: string;
  /** Their id in the people list (avatar.tsx draws them by it); undefined: not known here. */
  personId?: string;
  /** Undefined: nobody is known for these devices. */
  name?: string;
  /** The person using this page. */
  you: boolean;
  devices: DeviceNode[];
}

export interface DevicePage {
  /** The PC's own window (its `self` row is this device), else a phone or browser. */
  desktop: boolean;
  session: Pick<SessionInfo, 'kind' | 'device' | 'person'> | null;
  people: readonly Known[];
}

/** The device this page runs on, if the list holds it. */
export function deviceHere(list: readonly Device[], page: Pick<DevicePage, 'desktop' | 'session'>): Device | undefined {
  return list.find((device) => (page.desktop ? device.self : device.id === page.session?.device));
}

const nameOf = (device: Pick<Device, 'userName'>): string | undefined => device.userName?.trim() || undefined;

/**
 * Whose each device is: its user number wherever the row has one. Two people may share a name, so a name decides only while it
 * can mean one person: for a row from before the numbers, and to find a person's entry (their picture) in the people list.
 */
function owners(shown: readonly Device[], people: readonly Known[]) {
  const ids = new Map<number, string>(); // a user's person id, from any row of theirs
  const named = new Map<string, Set<number>>();
  for (const device of shown) {
    if (device.user === undefined) continue;
    if (device.personId && !ids.has(device.user)) ids.set(device.user, device.personId);
    const name = nameOf(device);
    if (name) named.set(name, (named.get(name) ?? new Set()).add(device.user));
  }
  const entries = (name: string) => people.filter((person) => person.name === name);
  /** The one user of this name, if it can mean one only. */
  const userNamed = (name: string): number | undefined => (named.get(name)?.size === 1 && entries(name).length < 2 ? [...named.get(name)!][0] : undefined);
  return {
    key(device: Pick<Device, 'user' | 'userName' | 'personId'>): string {
      if (device.user !== undefined) return `user:${device.user}`;
      const id = device.personId;
      const name = nameOf(device) ?? people.find((person) => id !== undefined && person.id === id)?.name;
      const user = [...ids].find(([, known]) => known === id)?.[0] ?? (name ? userNamed(name) : undefined);
      if (user !== undefined && (!id || (ids.get(user) ?? id) === id)) return `user:${user}`;
      return id ? `person:${id}` : name ? `name:${name}` : '';
    },
    /** The entry in the people list, for everyone but the one it calls 'human'. */
    entry(device: Device): string | undefined {
      const known = (id: string | undefined) => people.find((person) => id !== undefined && person.id === id)?.id;
      const name = nameOf(device);
      const same = name && (named.get(name)?.size ?? 0) < 2 ? entries(name) : [];
      return (device.user === 1 ? known(OWNER_ALIAS) : undefined) ?? known(device.user === undefined ? device.personId : ids.get(device.user))
        ?? (same.length === 1 && same[0]!.id !== HUMAN_ID && same[0]!.id !== OWNER_ALIAS ? same[0]!.id : undefined);
    },
  };
}

/** Who stands open on the page and who in the closed list below: the person using it, and everyone else. Is that person not among them, all stand open. */
export function apart(persons: readonly DevicePerson[]): { yours: DevicePerson[]; others: DevicePerson[] } {
  const yours = persons.filter((person) => person.you);
  return yours.length ? { yours, others: persons.filter((person) => !person.you) } : { yours: [...persons], others: [] };
}

/** How many devices these persons have, a PC inside a phone's app counted as the device it is. */
export function countDevices(persons: readonly DevicePerson[]): number {
  const count = (nodes: readonly DeviceNode[]): number => nodes.reduce((sum, node) => sum + 1 + count(node.inside), 0);
  return persons.reduce((sum, person) => sum + count(person.devices), 0);
}

/** The page's persons, each with their devices; a removed device is in no list, unless its person is asked about it (shownDevices). */
export function devicePeople(list: readonly Device[], page: DevicePage): DevicePerson[] {
  const shown = shownDevices(list);
  const here = deviceHere(shown, page);
  const owner = owners(shown, page.people.filter((person) => !person.nameOnly));
  // Without a row of its own (an older PC, a kept list from before) the page belongs to the colleague its session names, else to
  // the person of the PC that answers, else to the company's first.
  const colleague = page.session?.kind === 'person' ? page.session.person : undefined;
  const self = shown.find((device) => device.self);
  const yours = (here && owner.key(here)) || (colleague ? owner.key({ personId: colleague.id, userName: colleague.name }) : (self && owner.key(self)) || 'user:1');
  // Whom the people list calls 'human': the colleague in their own session, else the person of the PC that answers
  const human = (!colleague && self && owner.key(self)) || yours;
  const names = new Map<string, number>();
  for (const { name } of shown) names.set(name, (names.get(name) ?? 0) + 1);
  const phoneOf = (device: Device): Device | undefined => (device.kind === 'pc' && device.caps.onPhone !== undefined
    ? shown.find((entry) => entry.kind === 'phone' && entry.id === device.caps.onPhone && entry.user === device.user) : undefined);
  const node = (device: Device): DeviceNode => ({
    device, here: device === here, twin: (names.get(device.name) ?? 0) > 1,
    inside: device.kind === 'phone' ? shown.filter((entry) => phoneOf(entry) === device).map(node) : [],
  });

  const groups = new Map<string, DevicePerson>();
  for (const device of shown) {
    if (phoneOf(device)) continue;
    const key = owner.key(device);
    let group = groups.get(key);
    if (!group) {
      const id = !key ? undefined : key === human ? HUMAN_ID : owner.entry(device);
      const name = nameOf(device) ?? page.people.find((person) => person.id === id)?.name ?? (key ? 'Unknown person' : undefined);
      groups.set(key, group = { key, you: key !== '' && key === yours, devices: [], ...(id ? { personId: id } : {}), ...(name ? { name } : {}) });
    }
    group.devices.push(node(device));
  }
  for (const group of groups.values()) group.devices.sort((a, b) => Number(b.here) - Number(a.here)); // the rest keeps its order
  return [...groups.values()].sort((a, b) => Number(b.you) - Number(a.you) || Number(!a.key) - Number(!b.key) || (a.name ?? '').localeCompare(b.name ?? ''));
}

// Settings › Devices as the person reads it (2.1.163, CEO 22.12.2026: "list the users and below each their devices"): one group
// per person – the one using this page first, then the others by name, devices of nobody known last –, each with their devices:
// the one in the hand first, then the order of device-wake.ts shownDevices. A PC inside a phone's Autark app (caps.onPhone)
// stands under its phone, whoever it is entered for: it is that phone.
// Whose a device is, is its user of the numbers island (Device.user, userName), before those its person link. Which device this
// page runs on, the runtime says: `self` in the PC's own window, session.info `device` for a phone or browser (the PC such a page
// is connected to is `self` too, but not the device in the hand).
// Owns: that grouping and its order. Never: words (connect-text.ts), rendering, or signals (callers pass what they read).

import type { SessionInfo } from '../../shared/api/methods.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import type { Device } from '../../shared/model/devices.ts';
import { OWNER_ALIAS, type Person } from '../../shared/model/people.ts';
import { shownDevices } from './device-wake.ts';

type Known = Pick<Person, 'id' | 'name'>;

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

const ownerKey = (device: Pick<Device, 'user' | 'userName' | 'personId'>): string => (device.user !== undefined ? `user:${device.user}` : device.personId ? `person:${device.personId}` : device.userName?.trim() ? `name:${device.userName.trim()}` : '');

/** The device's person as the people list here names them: 'human' is the one using this page, 'owner' the company's first person (user 1) seen by another. */
function personId(device: Device, you: boolean, page: DevicePage): string | undefined {
  const known = (id: string | undefined) => page.people.find((person) => person.id === id)?.id;
  if (you) return HUMAN_ID;
  if (device.user === 1) return known(OWNER_ALIAS);
  const name = device.userName?.trim();
  return known(device.personId) ?? (name ? page.people.find((person) => person.id !== HUMAN_ID && person.id !== OWNER_ALIAS && person.name === name)?.id : undefined);
}

/** The page's persons, each with their devices; a removed device is in no list. */
export function devicePeople(list: readonly Device[], page: DevicePage): DevicePerson[] {
  const shown = shownDevices(list);
  const here = deviceHere(shown, page);
  // A colleague's session names its person. Without a row of its own (an older PC, a kept list from before) the page belongs to
  // the person of the PC that answers, else to the company's first.
  const colleague = page.session?.kind === 'person' ? page.session.person : undefined;
  const yours = ownerKey(here ?? {}) || (colleague ? '' : ownerKey(shown.find((device) => device.self) ?? {}) || 'user:1');
  const isYours = (device: Device): boolean => ownerKey(device) === yours
    || (colleague !== undefined && (device.personId === colleague.id || (device.user !== 1 && device.userName?.trim() === colleague.name)));
  const names = new Map<string, number>();
  for (const { name } of shown) names.set(name, (names.get(name) ?? 0) + 1);
  const phones = new Set(shown.filter((device) => device.kind === 'phone').map((device) => device.id));
  const isInside = (device: Device): boolean => device.kind === 'pc' && device.caps.onPhone !== undefined && phones.has(device.caps.onPhone);
  const node = (device: Device): DeviceNode => ({
    device, here: device === here, twin: (names.get(device.name) ?? 0) > 1,
    inside: device.kind === 'phone' ? shown.filter((entry) => isInside(entry) && entry.caps.onPhone === device.id).map(node) : [],
  });

  const groups = new Map<string, DevicePerson>();
  for (const device of shown) {
    if (isInside(device)) continue;
    const owner = ownerKey(device);
    const you = owner !== '' && isYours(device);
    const id = owner ? personId(device, you, page) : undefined;
    const key = id ?? owner; // a row from before the numbers joins the person's others
    let group = groups.get(key);
    if (!group) {
      const name = device.userName?.trim() || page.people.find((person) => person.id === id)?.name || (key ? 'Unknown person' : undefined);
      groups.set(key, group = { key, you, devices: [], ...(id ? { personId: id } : {}), ...(name ? { name } : {}) });
    }
    group.devices.push(node(device));
  }
  for (const group of groups.values()) group.devices.sort((a, b) => Number(b.here) - Number(a.here)); // the rest keeps its order
  return [...groups.values()].sort((a, b) => Number(b.you) - Number(a.you) || Number(!a.key) - Number(!b.key) || (a.name ?? '').localeCompare(b.name ?? ''));
}

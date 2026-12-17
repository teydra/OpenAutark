// The legend the AI hears once in its prompt (identity-sync §3.1): who user n and device n are, so a stamp `1.3.58`, a
// tool's `device: 3` and a line "on device 3" read as-is – "Users: 1 Noah (CEO) · 2 Manager (AI) · … Devices: 1 Noah's PC
// (this device) · 3 Pixel (phone, agents off) …" – agents off: that device's switch "Agents may work on this device" is off. Active users and present devices only, capped; the rest are
// named by people.list, agents.list and devices.list.
// Owns: that text. Never: reads storage (the door hands in the entries).

import type { DeviceEntry, UserEntry } from './types.ts';

/** At most this many users and devices are named; the line says how many more there are and where. */
export const LEGEND_USERS = 16;
export const LEGEND_DEVICES = 10;

const clip = (text: string, max = 40): string => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

function userText(user: UserEntry): string {
  const what = user.kind === 'ai' ? ['AI', ...(user.title ? [clip(user.title, 30)] : [])] : [user.role === 'ceo' && user.title !== 'CEO' ? 'CEO' : '', ...(user.title ? [clip(user.title, 30)] : [])];
  const said = what.filter(Boolean);
  return `${user.n} ${clip(user.name)}${said.length ? ` (${said.join(', ')})` : ''}`;
}

function deviceText(device: DeviceEntry, self: number | undefined, owner: number | undefined, names: Map<number, string>): string {
  const said = [
    ...(device.n === self ? ['this device'] : []),
    ...(device.kind === 'pc' ? [] : [device.kind]),
    ...(device.user !== owner && names.has(device.user) ? [`of ${names.get(device.user)}`] : []),
    ...(device.commOnly ? ['agents off'] : []),
  ];
  return `${device.n} ${clip(device.name)}${said.length ? ` (${said.join(', ')})` : ''}`;
}

/** The legend; '' while there are no numbers yet. */
export function legendText(users: readonly UserEntry[], devices: readonly DeviceEntry[], self?: { user: number; device: number }): string {
  const active = users.filter((user) => user.status === 'active');
  const present = devices.filter((device) => device.removedAt === undefined);
  if (!active.length && !present.length) return '';
  const owner = active.find((user) => user.role === 'ceo' && user.kind === 'human')?.n;
  const names = new Map(active.map((user) => [user.n, clip(user.name, 24)]));
  const more = (count: number, where: string) => (count > 0 ? ` · +${count} more (${where})` : '');
  const usersLine = `Users: ${active.slice(0, LEGEND_USERS).map(userText).join(' · ')}${more(active.length - LEGEND_USERS, 'people.list, agents.list')}`;
  const devicesLine = present.length
    ? `Devices: ${present.slice(0, LEGEND_DEVICES).map((device) => deviceText(device, self?.device, owner, names)).join(' · ')}${more(present.length - LEGEND_DEVICES, 'devices.list')}`
    : '';
  return [usersLine, devicesLine].filter(Boolean).join('\n');
}

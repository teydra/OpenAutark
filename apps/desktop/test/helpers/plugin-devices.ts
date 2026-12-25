// What the runtime says of a person's devices and of one plugin in the store, for the tests of Settings › Plugins about other
// devices (plugin-devices-page.test.ts, plugin-other-device.test.ts) and of a device's bar (plugin-device-bar.test.ts).
// Owns: these made-up devices, orders and answers. Never: draws, or asserts anything.

import type { PluginAsk, PluginDevice, PluginDeviceList, PluginStanding, PluginThere } from '../../src/shared/api/methods-plugin-devices.ts';
import type { StoreLook, StorePlugin } from '../../src/shared/api/methods-plugin-store.ts';

export const ID = 'maria-k.tides';
export const REPO = 'https://github.com/maria-k/tides/tree/abc';
const tides: StorePlugin = { id: ID, title: 'Tides', owner: 'maria-k', url: REPO, dashboard: true, program: false, internet: false, listed: '2027-01-05', since: '2027-01-05' };
export const store = () => ({ at: new Date().toISOString().slice(0, 10), total: 1, plugins: [tides] });
export const look = (more: Partial<StoreLook> = {}): StoreLook => ({
  step: 'look', id: ID, shown: 'first', title: 'Tides', owner: 'maria-k', url: REPO, dashboard: true, program: false, internet: false,
  access: [], ask: false, files: 3, bytes: 900, since: '2027-01-05', ...more,
});
/** What a plugin with a program adds to the look. */
export const code = { program: true, ask: true };

const named = (key: string): string => key[0]!.toUpperCase() + key.slice(1);
export const device = (key: string, more: Partial<PluginDevice> = {}): PluginDevice => ({
  key, id: `1.${key}`, n: 1, name: named(key), kind: 'pc', online: true, install: 'run', knows: true, plugins: [], bars: [], orders: [], ...more,
});
export const desk = device('desk', { self: true });
export const laptop = device('laptop', { online: false });
export const phone = device('phone', { kind: 'phone', install: 'no' });
export const kim = device('office', { user: 'Kim', install: 'ask' });

/** A plugin as a PC says it has it: from the store, running, with a dashboard. */
export const there = (folder: string, more: Partial<PluginThere> = {}): PluginThere => ({
  folder, store: `maria-k.${folder}`, is: 'on', hash: 'first', title: named(folder), dashboard: true, ...more,
});
/** The same from a folder of the person's own. */
export const ownFolder = (folder: string, more: Partial<PluginThere> = {}): PluginThere => {
  const { store: _, ...rest } = there(folder, more);
  return rest;
};

export const having = (devices: PluginDevice[], more: Partial<PluginDeviceList> = {}): PluginDeviceList => ({ company: false, devices, asks: [], orders: [], ...more });
export const ordered = (on: PluginDevice, stage: PluginDevice['orders'][number]['stage'], why?: PluginDevice['orders'][number]['why']): PluginDevice =>
  ({ ...on, orders: [{ plugin: ID, want: 'install', stage, ...(why ? { why } : {}) }] });
export const standing = (on: PluginStanding['on'], more: Partial<PluginStanding> = {}): PluginStanding => ({ key: 'one', plugin: ID, name: 'Tides', want: 'install', on, at: 1, ...more });
export const waiting = (more: Partial<PluginAsk> = {}): PluginAsk => ({ mark: 'm1', plugin: ID, name: 'Tides', want: 'install', shown: 'first', ask: false, by: 'Ada', on: 'company', ...more });

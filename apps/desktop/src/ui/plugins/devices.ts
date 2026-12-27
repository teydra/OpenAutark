// The devices a plugin can be set for, as this window knows them (plugins.devices): read when something shows them, again after
// a reconnect, when a device goes on or offline and when 'plugins.devices' says that an order or a report changed (a sharedLoad,
// lib/use-load.ts). Which of them Settings › Plugins is set to stands here too, and so do the calls for another device. That page
// begins with this device each time one goes there, and when a link names a plugin; a window that gets narrow draws it anew and
// stays at the chosen one.
// Owns: that list, the device chosen on the page, and those calls. Never: words (settings/device-words.ts), draws, or decides
// who may do what where (runtime/plugins/orders/rules.ts).

import { computed, effect, signal } from '@preact/signals';
import '../../shared/api/methods-plugin-devices.ts';
import '../../shared/api/methods-plugin-store.ts';
import type { PluginDevice, PluginDeviceList, PluginTargets } from '../../shared/api/methods-plugin-devices.ts';
import type { StoreLook } from '../../shared/api/methods-plugin-store.ts';
import { route } from '../lib/router.ts';
import { errorText, rpc } from '../lib/rpc.ts';
import { can, session } from '../lib/session.ts';
import { runOnOpen, sharedLoad } from '../lib/use-load.ts';
import { DISCOVER } from '../settings/plugin-entry.ts';
import { barThere, type BarSaid, type DeviceBar } from './device-bar.ts';

/** Undefined until the first answer, and where this window may not ask. */
export const deviceList = signal<PluginDeviceList | undefined>(undefined);

/** Why it could not be read, while there is none. */
export const devicesError = signal<string | undefined>(undefined);

export async function readDevices(): Promise<void> {
  if (!can('plugins.devices')) return;
  devicesError.value = undefined;
  try { deviceList.value = await rpc.call('plugins.devices', {}); } catch (error) { devicesError.value = errorText(error); }
}

export const devicesLoad = sharedLoad('plugins.devices', () => {
  const read = (): void => void readDevices();
  const offs = [rpc.on('plugins.devices', read), rpc.on('device.upserted', read), runOnOpen(read, rpc.onOpen)];
  return () => { for (const off of offs) off(); };
});

const devices = computed(() => deviceList.value?.devices ?? []);

/** The device this window runs on. `self` in the list is the PC that answers, also when a phone asks it. */
export const isHere = (device: PluginDevice): boolean => {
  const row = session.value?.device;
  return row === undefined ? device.self === true : device.id === row;
};

export const hereDevice = computed(() => devices.value.find(isHere));

/** There is more than one device to choose from. */
export const several = computed(() => devices.value.length > 1);

const chosen = signal<string | undefined>(undefined);

/** The device Settings › Plugins is set to; undefined: the one this window runs on. */
export const otherDevice = computed(() => {
  const device = devices.value.find(({ key }) => key === chosen.value);
  return device && !isHere(device) ? device : undefined;
});

export const setDevice = (key: string | undefined): void => { chosen.value = key; };

effect(() => {
  const at = route.value;
  if (at.view !== 'settings' || at.section !== 'plugins' || (at.entry !== undefined && at.entry !== DISCOVER)) chosen.value = undefined;
});

/** What the store lists now, for exactly the files that would be installed. It asks for nothing yet and changes nothing. */
export async function lookFor(id: string, key?: string): Promise<StoreLook> {
  // Preview a named PC there only: looking here would first have to restore any interrupted local update.
  // A phone may still need a PC to be chosen alongside it, so it cannot always be named alone.
  const pc = key !== undefined && devices.value.find((device) => device.key === key)?.kind === 'pc';
  const answer = await rpc.call('plugins.install', { id, on: pc ? [key] : 'mine' });
  if (answer.step !== 'look') throw new Error('The store did not say what this plugin can access. Please try again.');
  return answer;
}

export async function orderOn(id: string, want: 'pause' | 'resume' | 'remove', on: PluginTargets): Promise<void> {
  await rpc.call('plugins.order', { id, want, on });
  await readDevices();
}

export async function cancelOrder(key: string): Promise<void> {
  await rpc.call('plugins.cancel', { key });
  await readDevices();
}

let before: Promise<unknown> = Promise.resolve();

/**
 * Changes the bar of a device from here. A call sends the whole bar, so one change waits for the one before it and starts from
 * what the list says then: two quick ticks both count.
 */
export function changeBarOf(key: string, change: (bar: DeviceBar) => BarSaid | undefined): Promise<void> {
  const next = before.then(async () => {
    const device = devices.value.find((one) => one.key === key);
    const bar = device && barThere(device, devices.value);
    const said = bar && change(bar);
    if (!said) return;
    try { await rpc.call('plugins.bar', { key, off: said.off, order: said.order }); } finally { await readDevices(); }
  });
  before = next.catch(() => undefined);
  return next;
}

export async function answerAsk(mark: string, yes: boolean, agreed?: boolean): Promise<void> {
  try { await rpc.call('plugins.answer', { mark, yes, ...(agreed === undefined ? {} : { agreed }) }); } finally { await readDevices(); }
}

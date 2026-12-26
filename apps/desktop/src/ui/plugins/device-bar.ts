// The icon bar of another device of this person, as Settings › Plugins sets it from here (settings/PluginDevices.tsx): which PC
// keeps it, the dashboards it can hold in their order, and what a tick or a move makes of it. A PC keeps its own bar; a phone's
// or a browser's lies on the PC it looks through. Everything comes from the list plugins.devices answers.
// Owns: this reading of the list, and the whole bar that a change sends. Never: calls or signals (devices.ts), or draws.

import type { PluginDevice, PluginThere } from '../../shared/api/methods-plugin-devices.ts';
import { pluginKind } from '../../shared/model/plugins.ts';
import { dropNav } from '../shell/nav-order.ts';

/** As plugins.bar takes it. */
export interface BarSaid { off: string[]; order: string[] }

export interface DeviceBar extends BarSaid {
  /** All it can hold, in its order. */
  rows: { id: string; title: string; on: boolean }[];
  /** It was set here, and the PC that keeps it has not done so yet. */
  waits: boolean;
}

/** What the author calls it; the name of its folder where that was not said. */
export const titleThere = ({ title, folder }: Pick<PluginThere, 'title' | 'folder'>): string => title ?? folder;

/**
 * The PCs a device's bar is read from. A phone that looks through another PC is known here only by the bar that PC keeps for
 * it; before anybody arranged that, it can be any other PC of this person.
 */
function keepersOf(device: PluginDevice, devices: readonly PluginDevice[]): PluginDevice[] {
  if (device.user !== undefined) return [];
  if (device.kind === 'pc') return [device];
  const pcs = devices.filter(({ kind, user }) => kind === 'pc' && user === undefined);
  if (device.id !== undefined) return pcs.filter(({ self }) => self);
  const others = pcs.filter(({ self }) => !self);
  const keeps = (waits: boolean) => others.find(({ bars }) => bars.some((bar) => bar.key === device.key && (bar.waits === true) === waits));
  const one = keeps(false) ?? keeps(true);
  return one ? [one] : others;
}

/** The bar of a device; undefined where this person sets none: on somebody else's device, or where no PC of theirs keeps it. */
export function barThere(device: PluginDevice, devices: readonly PluginDevice[]): DeviceBar | undefined {
  const keepers = keepersOf(device, devices);
  if (!keepers.length) return undefined;
  const { off = [], order = [], waits = false } = keepers.flatMap(({ bars }) => bars).find(({ key }) => key === device.key) ?? {};
  const fits = ({ is, dashboard, devices: only }: PluginThere): boolean => is === 'on' && dashboard === true && (only === undefined || only === pluginKind(device.kind));
  const shown = new Map(keepers.flatMap(({ plugins }) => plugins).filter(fits).map((plugin) => [plugin.folder, titleThere(plugin)]));
  const whole = [...order, ...[...shown.keys()].filter((id) => !order.includes(id))];
  return { off, order: whole, waits, rows: whole.flatMap((id) => { const title = shown.get(id); return title === undefined ? [] : [{ id, title, on: !off.includes(id) }]; }) };
}

/** The whole bar after one dashboard was switched on or off there. */
export const ticked = ({ off, order }: BarSaid, id: string, on: boolean): BarSaid => ({ off: [...off.filter((other) => other !== id), ...(on ? [] : [id])], order });

/** The whole bar after one took the place of another; undefined: nothing changes. */
export function moved({ off, order }: BarSaid, id: string, to: string): BarSaid | undefined {
  const next = dropNav(order, id, to);
  return next ? { off, order: next } : undefined;
}

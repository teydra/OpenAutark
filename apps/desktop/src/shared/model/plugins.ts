// Which dashboards stand in a bar: the one rule the bars, the dashboards, Settings and the runtime read.
// Every dashboard shows by itself, beside the others. Each device has its own bar; it keeps what the person unticked there
// and their order, by the plugins' names, so a dashboard that was paused, away or taken out of the store comes back to its place. A plugin that was
// installed for some devices only, or that says it is not for this kind of device, is no choice on the others.
// Owns: this rule and what a removed plugin takes with it. Never: storage (runtime/settings), the folders (runtime/plugins) or views.

import type { PluginDevices, PluginInfo } from '../api/methods-plugins.ts';
import type { DeviceKind } from './devices.ts';
import type { PluginBar, Settings } from './system.ts';

export type PluginChoice = NonNullable<Settings['plugins']>;

/** The bar of this PC's own window. A phone or a browser has its row in devices.list instead (session.info `device`). */
export const OWN_BAR = 'self';

/** The dashboards that can show now, oldest first. */
export function dashboardsOf(plugins: readonly PluginInfo[]): PluginInfo[] {
  return plugins
    .filter((plugin) => plugin.dashboard !== undefined && !plugin.paused && !plugin.store?.out)
    .sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1));
}

/** The devices a plugin was installed for; undefined: every device. By own key: a folder can be called "constructor". */
export const onlyOn = (choice: PluginChoice | undefined, id: string): string[] | undefined =>
  (choice?.only && Object.hasOwn(choice.only, id) ? choice.only[id] : undefined);

/** What a device counts as for "devices" in plugin.json: a browser shows the app as a PC does. */
export const pluginKind = (kind: DeviceKind): PluginDevices => (kind === 'phone' ? 'phone' : 'pc');

/** The same where only the bar's key is known: nearly everything that looks through this PC is a phone. */
const kindOf = (device: string): PluginDevices => (device === OWN_BAR ? 'pc' : 'phone');

/** What one device can have in its bar, ticked or not: in the person's order, then what they never arranged, oldest first. */
export function barChoices(plugins: readonly PluginInfo[], choice: PluginChoice | undefined, device: string, kind = kindOf(device)): PluginInfo[] {
  const order = choice?.bars?.[device]?.order ?? [];
  const place = ({ id }: PluginInfo): number => (order.includes(id) ? order.indexOf(id) : order.length);
  return dashboardsOf(plugins)
    .filter(({ id, devices }) => (devices === undefined || devices === kind) && onlyOn(choice, id)?.includes(device) !== false)
    .sort((a, b) => place(a) - place(b));
}

/** The dashboards in one device's bar, from first to last. */
export function barDashboards(plugins: readonly PluginInfo[], choice: PluginChoice | undefined, device: string, kind = kindOf(device)): PluginInfo[] {
  const off = choice?.bars?.[device]?.off ?? [];
  return barChoices(plugins, choice, device, kind).filter(({ id }) => !off.includes(id));
}

/** A change of the choice as settings.update takes it: null takes a plugin's entry in `only` out. */
export type PluginPatch = Partial<Omit<PluginChoice, 'only'>> & { only?: Record<string, string[] | null> };

/**
 * What changes when the person chose these devices for a plugin. New here (`fresh`) it shows on those alone. One that was here
 * already gets them beside the ones it has; undefined: it shows on all of them already.
 */
export function shownAlso(choice: PluginChoice | undefined, id: string, devices: readonly string[], fresh: boolean): PluginPatch | undefined {
  if (!devices.length) return undefined;
  if (fresh) return { only: { [id]: [...devices] } };
  const now = onlyOn(choice, id);
  const more = now ? devices.filter((device) => !now.includes(device)) : [];
  return now && more.length ? { only: { [id]: [...now, ...more] } } : undefined;
}

/** One device's whole order as it is saved: also the names of dashboards that are paused or away, so they keep their place. */
export function barOrder(plugins: readonly PluginInfo[], choice: PluginChoice | undefined, device: string, kind = kindOf(device)): string[] {
  const saved = choice?.bars?.[device]?.order ?? [];
  return [...saved, ...barChoices(plugins, choice, device, kind).map(({ id }) => id).filter((id) => !saved.includes(id))];
}

/** What changes in the choice when a plugin is removed; undefined: nothing named it. */
export function withoutPlugin(choice: PluginChoice | undefined, id: string): PluginPatch | undefined {
  const rest = (names: string[]): string[] => names.filter((name) => name !== id);
  const bars: Record<string, PluginBar> = {};
  for (const [device, { off, order }] of Object.entries(choice?.bars ?? {})) {
    if (!off?.includes(id) && !order?.includes(id)) continue;
    bars[device] = { ...(off ? { off: rest(off) } : {}), ...(order ? { order: rest(order) } : {}) };
  }
  const paused = choice?.paused.includes(id);
  const limited = onlyOn(choice, id) !== undefined;
  if (!paused && !limited && !Object.keys(bars).length) return undefined;
  return { ...(paused ? { paused: rest(choice!.paused) } : {}), ...(Object.keys(bars).length ? { bars } : {}), ...(limited ? { only: { [id]: null } } : {}) };
}

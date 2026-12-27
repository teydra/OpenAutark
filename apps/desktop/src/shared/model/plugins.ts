// Which dashboards stand in a bar: the one rule the bars, the dashboards, Settings and the runtime read.
// Every dashboard shows by itself, beside the others. Each device has its own bar; it keeps what the person unticked there
// and their order, by the plugins' names, so a dashboard that was paused, away or taken out of the store comes back to its place.
// Owns: this rule and what a removed plugin takes with it. Never: storage (runtime/settings), the folders (runtime/plugins) or views.

import type { PluginInfo } from '../api/methods-plugins.ts';
import type { PluginBar, Settings } from './system.ts';

export type PluginChoice = NonNullable<Settings['plugins']>;

/** The bar of this PC's own window. A phone or a browser has its row in devices.list instead (session.info `device`). */
export const OWN_BAR = 'self';

/** The dashboards that can show now, oldest first: not paused, and not taken out of the store. */
export function dashboardsOf(plugins: readonly PluginInfo[]): PluginInfo[] {
  return plugins
    .filter((plugin) => plugin.dashboard !== undefined && !plugin.paused && !plugin.store?.out)
    .sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1));
}

/** What one device can have in its bar, ticked or not: in the person's order, then what they never arranged, oldest first. */
export function barChoices(plugins: readonly PluginInfo[], choice: PluginChoice | undefined, device: string): PluginInfo[] {
  const order = choice?.bars?.[device]?.order ?? [];
  const place = ({ id }: PluginInfo): number => (order.includes(id) ? order.indexOf(id) : order.length);
  return dashboardsOf(plugins).sort((a, b) => place(a) - place(b));
}

/** The dashboards in one device's bar, from first to last. */
export function barDashboards(plugins: readonly PluginInfo[], choice: PluginChoice | undefined, device: string): PluginInfo[] {
  const off = choice?.bars?.[device]?.off ?? [];
  return barChoices(plugins, choice, device).filter(({ id }) => !off.includes(id));
}

/** One device's whole order as it is saved: also the names of dashboards that are paused or away, so they keep their place. */
export function barOrder(plugins: readonly PluginInfo[], choice: PluginChoice | undefined, device: string): string[] {
  const saved = choice?.bars?.[device]?.order ?? [];
  return [...saved, ...barChoices(plugins, choice, device).map(({ id }) => id).filter((id) => !saved.includes(id))];
}

/** What changes in the choice when a plugin is removed; undefined: nothing named it. */
export function withoutPlugin(choice: PluginChoice | undefined, id: string): Partial<PluginChoice> | undefined {
  const rest = (names: string[]): string[] => names.filter((name) => name !== id);
  const bars: Record<string, PluginBar> = {};
  for (const [device, { off, order }] of Object.entries(choice?.bars ?? {})) {
    if (!off?.includes(id) && !order?.includes(id)) continue;
    bars[device] = { ...(off ? { off: rest(off) } : {}), ...(order ? { order: rest(order) } : {}) };
  }
  const paused = choice?.paused.includes(id);
  if (!paused && !Object.keys(bars).length) return undefined;
  return { ...(paused ? { paused: rest(choice!.paused) } : {}), ...(Object.keys(bars).length ? { bars } : {}) };
}
/** A slash cannot occur in a folder name. Escape the one name also used by a Settings page. */
export const pluginLink = (id: string): string => '#/settings/plugins/' + encodeURIComponent(id === 'discover' ? '/' + id : id);

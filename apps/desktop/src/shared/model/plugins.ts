// Which dashboard shows: the one rule the bar, the dashboard itself, Settings and the runtime read.
// Several plugins run side by side and one dashboard shows. The person's choice counts while its plugin is there, not
// paused and not taken out of the store; without one it is the oldest dashboard, so the first one somebody builds shows without a setting.
// Owns: this rule and the choice's empty value. Never: storage (runtime/settings), the folders (runtime/plugins) or views.

import type { PluginInfo } from '../api/methods-plugins.ts';
import type { Settings } from './system.ts';

export type PluginChoice = NonNullable<Settings['plugins']>;

/** The dashboards that can show now, oldest first. */
export function dashboardsOf(plugins: readonly PluginInfo[]): PluginInfo[] {
  return plugins
    .filter((plugin) => plugin.dashboard !== undefined && !plugin.paused && !plugin.store?.out)
    .sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1));
}

/** What changes in the choice when a plugin is removed; undefined: it was neither chosen nor paused. */
export function withoutPlugin(choice: PluginChoice | undefined, id: string): Partial<PluginChoice> | undefined {
  const chosen = choice?.dashboard === id;
  const paused = choice?.paused.includes(id);
  if (!chosen && !paused) return undefined;
  return { ...(chosen ? { dashboard: '' } : {}), ...(paused ? { paused: choice!.paused.filter((name) => name !== id) } : {}) };
}

/** The dashboard that shows; undefined when there is none or the person switched the dashboard off. */
export function shownDashboard(plugins: readonly PluginInfo[], choice: PluginChoice | undefined): PluginInfo | undefined {
  if (choice?.showDashboard === false) return undefined;
  const ready = dashboardsOf(plugins);
  return ready.find((plugin) => plugin.id === choice?.dashboard) ?? ready[0];
}

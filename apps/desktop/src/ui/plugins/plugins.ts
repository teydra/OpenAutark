// The plugins as the window knows them: read when something shows them, again after a reconnect, and kept current by
// 'plugins.updated' (a sharedLoad, lib/use-load.ts) – and what the person can do with them. The bar, the dashboard and
// Settings › Plugins all read this one list and the one rule of which dashboard shows (shared/model/plugins.ts).
// Owns: that list, the bar's state and those actions. Never: draws (DashboardView.tsx, settings/PluginsPage.tsx) or reads a file.

import { computed, signal } from '@preact/signals';
import '../../shared/api/methods-plugin-store.ts';
import '../../shared/api/methods-plugins.ts';
import type { PluginInfo } from '../../shared/api/methods-plugins.ts';
import type { PluginBar } from '../../shared/model/system.ts';
import { barChoices, barDashboards, dashboardsOf, OWN_BAR, pluginKind } from '../../shared/model/plugins.ts';
import { errorText, rpc } from '../lib/rpc.ts';
import { can, session } from '../lib/session.ts';
import { settings, updatePreferences, updateSettings } from '../lib/store.ts';
import { runOnOpen, sharedLoad } from '../lib/use-load.ts';
import { setUpWithAi } from '../team/set-up-with-ai.ts';

/** Undefined until the first answer. */
export const plugins = signal<PluginInfo[] | undefined>(undefined);

/** Why the list could not be read, while there is none. */
export const listError = signal<string | undefined>(undefined);

export function readPlugins(): Promise<void> {
  listError.value = undefined;
  return rpc.call('plugins.list').then((list) => { plugins.value = list; }, (error: unknown) => { listError.value = errorText(error); });
}

export const pluginsLoad = sharedLoad('plugins.list', () => {
  const off = rpc.on('plugins.updated', (update) => { plugins.value = update.plugins; });
  const end = runOnOpen(() => void readPlugins(), rpc.onOpen);
  return () => { off(); end(); };
});

/** Whose bar this window shows: its row in devices.list, or the PC's own window. */
export const barKey = computed(() => session.value?.device ?? OWN_BAR);

/** What this window counts as for a plugin that is for PCs or for phones only; undefined: as its key says. */
export const barKind = computed(() => session.value?.deviceKind && pluginKind(session.value.deviceKind));

/** The dashboards in this device's bar, from first to last. */
export const bar = computed(() => barDashboards(plugins.value ?? [], settings.value?.plugins, barKey.value, barKind.value));

/** The first of them; undefined: none, or the person unticked them all. */
export const shown = computed(() => bar.value[0]);

/** The dashboards one can pick from, oldest first. */
export const ready = computed(() => dashboardsOf(plugins.value ?? []));

/** Whether this device may change what shows (an owner's window, or a device with the right to Settings). */
export const mayChange = (): boolean => can('settings.update');

/**
 * What the bar shows before its entries: the dashboard's own icon, the plus that explains the idea once, or nothing.
 * Nothing before both answers are here, so the plus never flashes for someone who has seen it.
 */
export const barIcon = computed<'dashboard' | 'plus' | undefined>(() => {
  const now = settings.value;
  if (!plugins.value || !now) return undefined;
  if (shown.value) return 'dashboard';
  return now.preferences.pluginsIntroSeen || !mayChange() ? undefined : 'plus';
});

/** OK on the explanation: the plus leaves the bar on every device of this person, the page stays in Settings. */
export const introDone = (): Promise<void> => updatePreferences({ pluginsIntroSeen: true });

/** Only this device's entry goes out, so a change another device makes at the same moment stays. */
const changeBar = (change: PluginBar): Promise<void> => updateSettings({ plugins: { bars: { [barKey.value]: change } } });

/** Ticked here, and the first in the bar. */
export function chooseDashboard(id: string): Promise<void> {
  const choice = settings.value?.plugins;
  const others = barChoices(plugins.value ?? [], choice, barKey.value, barKind.value).map((plugin) => plugin.id).filter((other) => other !== id);
  return changeBar({ off: (choice?.bars?.[barKey.value]?.off ?? []).filter((other) => other !== id), order: [id, ...others] });
}

export const showDashboard = (on: boolean): Promise<void> => changeBar({ off: on ? [] : ready.value.map((plugin) => plugin.id) });

/** Paused: its program is stopped and its dashboard does not show. What it saved stays; what it started separately may go on. */
export function pausePlugin(id: string, paused: boolean): Promise<void> {
  const others = (settings.value?.plugins?.paused ?? []).filter((entry) => entry !== id);
  return updateSettings({ plugins: { paused: paused ? [...others, id] : others } });
}

/** The Manager's chat with the request begun in the composer: the person says what they want and sends it. */
export const buildWithAi = (): Promise<void> => setUpWithAi('Build me my own dashboard in Autark. I want it to show: ');

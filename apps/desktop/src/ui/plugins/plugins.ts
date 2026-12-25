// The plugins as the window knows them: read when something shows them, again after a reconnect, and kept current by
// 'plugins.updated' (a sharedLoad, lib/use-load.ts) – and what the person can do with them. The bar, the dashboard and
// Settings › Plugins all read this one list and the one rule of which dashboard shows (shared/model/plugins.ts).
// Owns: that list, the bar's state and those actions. Never: draws (DashboardView.tsx, settings/PluginsPage.tsx) or reads a file.

import { computed, signal } from '@preact/signals';
import '../../shared/api/methods-plugin-store.ts';
import '../../shared/api/methods-plugins.ts';
import type { PluginInfo } from '../../shared/api/methods-plugins.ts';
import { dashboardsOf, shownDashboard } from '../../shared/model/plugins.ts';
import { errorText, rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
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

/** The dashboard that shows here; undefined: none, or the person switched it off. */
export const shown = computed(() => shownDashboard(plugins.value ?? [], settings.value?.plugins));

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

export const chooseDashboard = (id: string): Promise<void> => updateSettings({ plugins: { dashboard: id, showDashboard: true } });

export const showDashboard = (on: boolean): Promise<void> => updateSettings({ plugins: { showDashboard: on } });

/** Paused: its program is stopped and its dashboard does not show. What it saved stays; what it started separately may go on. */
export function pausePlugin(id: string, paused: boolean): Promise<void> {
  const others = (settings.value?.plugins?.paused ?? []).filter((entry) => entry !== id);
  return updateSettings({ plugins: { paused: paused ? [...others, id] : others } });
}

/** The Manager's chat with the request begun in the composer: the person says what they want and sends it. */
export const buildWithAi = (): Promise<void> => setUpWithAi('Build me my own dashboard in Autark. I want it to show: ');

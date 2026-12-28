// The plugins as the window knows them: read when something shows them, again after a reconnect, and kept current by
// 'plugins.updated' (a sharedLoad, lib/use-load.ts) – and what the person can do with them. The bar, the dashboard and
// Settings › Plugins all read this one list and the one rule of which dashboards stand in a bar (shared/model/plugins.ts).
// Owns: that list, the bar's state and those actions. Never: draws (BarIcon.tsx, DashboardView.tsx, settings/PluginsPage.tsx) or reads a file.

import { computed, signal } from '@preact/signals';
import '../../shared/api/methods-plugin-store.ts';
import '../../shared/api/methods-plugins.ts';
import type { PluginDevices, PluginInfo } from '../../shared/api/methods-plugins.ts';
import type { PluginBar } from '../../shared/model/system.ts';
import { barAll, barChoices, barDashboards, barOrder, OWN_BAR, pluginKind, shownAlso } from '../../shared/model/plugins.ts';
import { errorText, rpc } from '../lib/rpc.ts';
import { can, session } from '../lib/session.ts';
import { route, settings, updatePreferences, updateSettings } from '../lib/store.ts';
import { runOnOpen, sharedLoad } from '../lib/use-load.ts';
import { dropNav } from '../shell/nav-order.ts';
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

/** What another device counts as is for the caller to say (its row in devices.list); unsaid, it is a phone. */
const kindFor = (device: string): PluginDevices | undefined => device === barKey.value ? barKind.value : undefined;

/** What a device's bar can hold, ticked or not, in its order. Without a device: this one. */
export const choicesOf = (device = barKey.value, kind = kindFor(device)): PluginInfo[] => barChoices(plugins.value ?? [], settings.value?.plugins, device, kind);

/** All that Settings can switch on for a device, also what was installed for other devices only. Without a device: this one. */
export const allFor = (device = barKey.value, kind = kindFor(device)): PluginInfo[] => barAll(plugins.value ?? [], settings.value?.plugins, device, kind);

/** The dashboards that stand in a device's bar, from first to last. Without a device: this one. */
export const barOf = (device = barKey.value, kind = kindFor(device)): PluginInfo[] => barDashboards(plugins.value ?? [], settings.value?.plugins, device, kind);

/** This device's bar. */
export const bar = computed(() => barOf());

/**
 * The dashboard that #/dashboard shows: the one its address names, else the first in the bar. One that was taken out of the
 * bar still opens by its address; one that was paused or removed while it is open makes room for the first.
 */
export const opened = computed<PluginInfo | undefined>(() => {
  const at = route.value;
  const id = at.view === 'dashboard' ? at.id : undefined;
  return (id === undefined ? undefined : choicesOf().find((plugin) => plugin.id === id)) ?? bar.value[0];
});

/** Whether this device may change what shows (an owner's window, or a device with the right to Settings). */
export const mayChange = (): boolean => can('settings.update');

/**
 * Whether the bar has the plus that explains the idea once: only while there is no dashboard. Not before both answers are
 * here, so it never flashes for someone who has seen it.
 */
export const plus = computed<boolean>(() => {
  const now = settings.value;
  return plugins.value !== undefined && now !== undefined && now !== null && !choicesOf().length && !now.preferences.pluginsIntroSeen && mayChange();
});

/** OK on the explanation: the plus leaves the bar on every device of this person, the page stays in Settings. */
export const introDone = (): Promise<void> => updatePreferences({ pluginsIntroSeen: true });

/** Only this device's entry goes out, so a change another device makes at the same moment stays. */
const changeBar = (device: string, change: PluginBar): Promise<void> => updateSettings({ plugins: { bars: { [device]: change } } });

/**
 * Puts a dashboard into a device's bar or takes it out. Its place stays, and so does all it does outside the bar. One that
 * was installed for other devices only is this device's too from then on.
 */
export function tickDashboard(id: string, on: boolean, device = barKey.value): Promise<void> {
  const choice = settings.value?.plugins;
  const others = (choice?.bars?.[device]?.off ?? []).filter((other) => other !== id);
  return updateSettings({ plugins: { bars: { [device]: { off: on ? others : [...others, id] } }, ...(on ? shownAlso(choice, id, [device], false) : {}) } });
}

/** Puts a dashboard in the place of another; what stood there moves on. Those that are paused or away keep their place too. */
export async function moveDashboard(id: string, to: string, device = barKey.value, kind = kindFor(device)): Promise<void> {
  const order = dropNav(barOrder(plugins.value ?? [], settings.value?.plugins, device, kind), id, to);
  if (order) await changeBar(device, { order });
}

/** Paused: its program is stopped and its dashboard does not show. What it saved stays; what it started separately may go on. */
export function pausePlugin(id: string, paused: boolean): Promise<void> {
  const others = (settings.value?.plugins?.paused ?? []).filter((entry) => entry !== id);
  return updateSettings({ plugins: { paused: paused ? [...others, id] : others } });
}

/** The Manager's chat with the request begun in the composer: the person says what they want and sends it. */
export const buildWithAi = (words = ''): Promise<void> => setUpWithAi(`Build me my own dashboard in Autark. I want it to show: ${words}`);

/** Whether a plugin's name, its own line about itself or its folder holds what was typed. */
export const holds = (plugin: PluginInfo, words: string): boolean => [plugin.title, plugin.about ?? '', plugin.id].some((text) => text.toLowerCase().includes(words.toLowerCase()));

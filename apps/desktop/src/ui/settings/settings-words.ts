// What each Settings page holds right now, as words for the settings search (F20, owner 15.11.2026: "direkt Passwörter
// suchen … und auch in den anderen Einstellungsbereichen … Sachen dort", also where "es richtig viele gibt bei irgendeinem
// User"): the names the lists this connection may read hold – Secrets (the names, purposes, tags and sources of the single
// secrets and logins, as the page lists them), Apps (names and addresses), Skills & memory (names and descriptions), Models
// (the accounts' names, providers and plans, from the store), Plugins (titles, folder names and what they are) and Devices
// (names, and "my id" while the page says where it stands) – one lower-case text per page for sections.ts searchSections, which the settings search (SettingsNav.tsx) and
// the palette's Settings group use.
// Einfach-Runde 2 (point 15): the words come from the lists the pages show (settings-lists.ts, lib/devices.ts – liveLists),
// held while a search holds text (wantSettingsWords for the settings search, useSettingsWords for the palette): read then,
// again on a list's own change event and after a reconnect while a search holds text; once no search does, a reconnect reads
// nothing (the next search does); never on a timer. A page that shows the same list reads the same signal.
// Owns: those words and when the search holds their lists. Never: loads a value (secrets.list and secrets.groups carry metadata only) or a list
// this session may not call.

import { computed } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import type { PluginInfo } from '../../shared/api/methods-plugins.ts';
import type { ConnectedApp } from '../../shared/model/apps.ts';
import type { SkillInfo } from '../../shared/model/knowledge.ts';
import type { Account } from '../../shared/model/providers.ts';
import type { SecretGroup, SecretInfo } from '../../shared/model/security.ts';
import { SYSTEM_ID } from '../../shared/ids.ts';
import { devices, holdDevices } from '../lib/devices.ts';
import { can } from '../lib/session.ts';
import { accounts, agents } from '../lib/store.ts';
import { plugins, pluginsLoad } from '../plugins/plugins.ts';
import { myIdHere } from '../shell/my-id/door.ts';
import { activeSpaces, ensureSpaces, teamPeople } from '../team/org-state.ts';
import { appList, secretGroupList, secretList, skillList } from './settings-lists.ts';
import type { PageWords } from './sections.ts';

const text = (parts: ReadonlyArray<string | undefined>): string => parts.filter(Boolean).join('\n').toLowerCase();

/** Secrets: what its rows show – names, purposes, tags and sources (the app's own entries stay out, as on the page). */
export function secretWords(secrets: readonly SecretInfo[], groups: readonly SecretGroup[]): string {
  const entries = [...secrets.filter((info) => !info.group && info.createdBy !== SYSTEM_ID), ...groups];
  return text(entries.flatMap((entry) => [entry.label, entry.description, ...(entry.tags ?? []), entry.source]));
}

export const appWords = (apps: readonly ConnectedApp[]): string => text(apps.flatMap((app) => [app.name, app.address]));
export const skillWords = (skills: readonly SkillInfo[]): string => text(skills.flatMap((skill) => [skill.name, skill.name.replace(/-/g, ' '), skill.description]));
export const pluginWords = (list: readonly PluginInfo[]): string => text(list.flatMap((plugin) => [plugin.title, plugin.id, plugin.about, plugin.store?.owner]));
export const accountWords = (list: readonly Account[]): string => text(list.flatMap((account) => [account.label, account.provider, account.plan]));
export const deviceWords = (devices: Iterable<string>): string => text([...devices]);

/** The words of every page this session may read (sections.ts PageWords) – from the lists the pages show. */
export const settingsWords = computed<PageWords>(() => ({
  team: text([...agents.value.filter((agent) => !agent.archivedAt).map((agent) => agent.name), ...teamPeople.value.map((person) => person.name),
    ...(can('spaces.save') ? ['Spaces', ...activeSpaces().map((space) => space.name)] : [])]),
  ...(can('secrets.list') ? { secrets: secretWords(secretList.items.value, can('secrets.groups') ? secretGroupList.items.value : []) } : {}),
  ...(can('apps.list') ? { apps: appWords(appList.items.value) } : {}),
  ...(can('skills.list') ? { skills: skillWords(skillList.items.value) } : {}),
  ...(can('plugins.list') ? { plugins: pluginWords(plugins.value ?? []) } : {}),
  // "my id" only while the way to add an own device starts on Devices (DevicesGroup.tsx); with the one My ID it is all in the menu
  devices: deviceWords([...(myIdHere() ? [] : ['my id']), ...(can('devices.list') ? devices.value.map((device) => device.name) : [])]),
  ...(can('accounts.detect') ? { models: accountWords(accounts.value) } : {}),
}));

/** Holds every list the words come from until the returned release (each list counts its holders; a list this session may not call is never read). */
export function holdSettingsWords(): () => void {
  if (can('spaces.save')) ensureSpaces(); // the space names: loaded once, then followed by team/org-state.ts itself
  const releases = [secretList.hold(), secretGroupList.hold(), appList.hold(), skillList.hold(), pluginsLoad.hold(), holdDevices()];
  return () => { for (const release of releases) release(); };
}

let searchHold: (() => void) | undefined;

/** The settings search holds text (true) or is empty again (false): its lists are read and followed only meanwhile. */
export function wantSettingsWords(wanted = true): void {
  if (wanted) searchHold ??= holdSettingsWords();
  else { searchHold?.(); searchHold = undefined; }
}

/** A view whose search holds text (the palette): the lists while `wanted`. */
export function useSettingsWords(wanted: boolean): void {
  useEffect(() => (wanted ? holdSettingsWords() : undefined), [wanted]);
}

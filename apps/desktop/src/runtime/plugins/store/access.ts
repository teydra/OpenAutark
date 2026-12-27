// What the files of a version can access, read out of the very bytes that would be installed, with the code that also shows an
// installed plugin (folder.ts). The store's list says the same about it; files that ask for more than the list says are refused.
// What the plugin asks the person to fill in is read there too; the list does not know it.
// Owns: this reading and that comparison. Never: words the access (shared/model/plugin-access.ts).

import type { PluginDevices } from '../../../shared/api/methods-plugins.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import type { PluginAsk, PluginParts } from '../../../shared/model/plugin-access.ts';
import { excerpt } from '../../../shared/text/chat-names.ts';
import { PluginFiles } from '../files.ts';
import { dashboardOf, NO_MANIFEST, parseManifest, type Manifest } from '../folder.ts';
import type { SettingsField } from '../settings-fields.ts';
import type { StoreFile } from './files-list.ts';

const PARTS = ['dashboard', 'program', 'internet'] as const;
const MAX_ASK = 80; // of the author's words, in a question of ours

/** Windows and macOS take `Plugin.JS` for the program too, so its case is no way around the question. */
export const hasProgram = (files: ReadonlyArray<Pick<StoreFile, 'path'>>): boolean => files.some((file) => /^plugin\.(?:ts|js)$/i.test(file.path));

function manifestIn(inside: PluginFiles): Manifest {
  const read = inside.bytes('plugin.json');
  const parsed = 'bytes' in read ? parseManifest(read.bytes.toString('utf8').replace(/^\ufeff/, '')) : undefined;
  return parsed && 'value' in parsed ? parsed.value : NO_MANIFEST;
}

/** Without it the plugin does not start: nobody but the person can give it. */
const waitsFor = (field: SettingsField): boolean => !field.optional && field.default === undefined;

/**
 * What the person has to fill in for the plugin in `folder`, and every key it would take. A field with a value of its author's,
 * or one it can do without, asks for nothing. `before`: the installed version; what that one asks already is left out.
 */
export function asksIn(folder: string, before?: string): PluginAsk[] {
  const known = before === undefined ? [] : manifestIn(new PluginFiles(before)).settings;
  const isNew = (field: SettingsField): boolean => !known.some((one) => one.name === field.name && one.type === field.type && (waitsFor(one) || !waitsFor(field)));
  return manifestIn(new PluginFiles(folder)).settings
    .filter((field) => (field.type === 'key' || waitsFor(field)) && isNew(field))
    .map((field) => ({ words: excerpt(field.label, MAX_ASK), ...(field.type === 'key' ? { key: true as const } : {}), ...(waitsFor(field) ? {} : { optional: true as const }) }));
}

/** The version in `folder` takes a key that the one in `before` took already, so what the person gave then is handed on. */
export function sameKey(folder: string, before: string): boolean {
  const keysOf = (one: string) => manifestIn(new PluginFiles(one)).settings.filter(({ type }) => type === 'key').map(({ name }) => name);
  const known = new Set(keysOf(before));
  return keysOf(folder).some((name) => known.has(name));
}

export function accessIn(folder: string, files: ReadonlyArray<Pick<StoreFile, 'path'>>): PluginParts {
  const inside = new PluginFiles(folder);
  const manifest = manifestIn(inside);
  return { dashboard: !('problem' in dashboardOf(manifest, inside)), program: hasProgram(files), internet: manifest.internet };
}

/** The one kind of device its dashboard is for; undefined: every kind. It limits where a dashboard shows, not what it can access. */
export const devicesIn = (folder: string): PluginDevices | undefined => manifestIn(new PluginFiles(folder)).devices;

/** What `now` has and `before` had not. */
export const grown = (now: PluginParts, before: PluginParts): Array<(typeof PARTS)[number]> => PARTS.filter((part) => now[part] && !before[part]);

export function checkAccess(read: PluginParts, listed: PluginParts): void {
  if (!grown(read, listed).length) return;
  throw new WorkforceError('conflict', 'The files of this plugin can access more than the store says about it, so nothing was installed.');
}

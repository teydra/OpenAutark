// One plugin's folder read into what the app shows of it. Nothing in it is required: plugin.json, a page and an icon each
// count when they are there, and a folder half written is the normal case while somebody builds it, so nothing in it
// makes this throw and every `problem` says in one line what to change and in which file.
// plugin.json is an open file (root/open-file.ts): broken JSON keeps its last good version in use, with a line in
// STATUS.md; a single wrong entry only loses that entry.
// The folder is walked for its newest time, up to MAX_ENTRIES files and folders, the upper ones first; node_modules, .git
// and links are passed over.
// Owns: which folders are plugins, plugin.json, the icon, the title and that walk. Never: builds the page (document.ts)
// or keeps anything between two reads (service.ts).

import { readdirSync, type Dirent } from 'node:fs';
import { lstat, readdir } from 'node:fs/promises';
import path from 'node:path';
import type { PluginDevices, PluginInfo } from '../../shared/api/methods-plugins.ts';
import { cleanText } from '../../shared/text/clean.ts';
import { ROOT_PLUGINS } from '../root/layout.ts';
import { jsonProblem, OpenFile, type Parsed } from '../root/open-file.ts';
import { dataAddress, targetOf, type PluginFiles } from './files.ts';
import { MAX_NOTES, short } from './parts.ts';
import { readSettings, type SettingsField } from './settings-fields.ts';

export const MAX_ENTRIES = 4000;
const MAX_ICON_BYTES = 64 * 1024;
const PASSED_OVER = new Set(['node_modules', '.git']);

export const passedOver = (name: string): boolean => PASSED_OVER.has(name.toLowerCase());

/** What plugin.json says, as far as it can be used. */
export interface Manifest {
  title?: string;
  about?: string;
  icon?: string;
  dashboard?: string;
  /** Absent: its dashboard shows on every kind of device. */
  devices?: PluginDevices;
  internet: boolean;
  /** What it asks the person for. */
  settings: readonly SettingsField[];
  /** Entries that are not used, one sentence each. */
  notes: string[];
}

export const NO_MANIFEST: Manifest = { internet: false, settings: [], notes: [] };

/** Whether a read failed because nothing is there. Any other reason (locked, no rights, too many open files) says nothing about that. */
export const isMissing = (error: unknown): boolean => ['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException | undefined)?.code ?? '');

const unlessMissing = (error: unknown): undefined => { if (!isMissing(error)) throw error; };

/**
 * The plugins folder's own folders, by name. A link is none: what it leads to is not in here (author: copy the folder).
 * Throws when they cannot be read: whoever took that for "no plugins" would end what runs and take connections away.
 */
export async function pluginFolders(dataDir: string): Promise<string[]> {
  const entries = await readdir(path.join(dataDir, ROOT_PLUGINS), { withFileTypes: true }).catch(unlessMissing) ?? [];
  return entries.filter(isPlugin).map((entry) => entry.name).sort();
}

const isPlugin = (entry: Dirent): boolean => entry.isDirectory() && !entry.isSymbolicLink() && !entry.name.startsWith('.') && !passedOver(entry.name);

/** The same names at this moment, for whoever cannot wait; undefined when they cannot be read, also when the whole plugins folder is away: moved or renamed, it says nothing about one plugin. */
export function pluginFoldersNow(dataDir: string): ReadonlySet<string> | undefined {
  try { return new Set(readdirSync(path.join(dataDir, ROOT_PLUGINS), { withFileTypes: true }).filter(isPlugin).map((entry) => entry.name)); } catch { return undefined; }
}

export interface FolderTimes {
  createdAt: number;
  updatedAt: number;
  /** Changes with every change in the folder that the walk sees. */
  mark: string;
}

/** The folder's times; undefined when it is gone. Throws when it cannot be read. */
export async function folderTimes(folder: string): Promise<FolderTimes | undefined> {
  const own = await lstat(folder).catch(unlessMissing);
  if (!own) return undefined;
  let newest = own.mtimeMs;
  let size = 0;
  let seen = 0;
  let level = [folder];
  while (level.length && seen < MAX_ENTRIES) {
    const below: string[] = [];
    for (const dir of level) {
      let entries;
      try { entries = await readdir(dir, { withFileTypes: true }); } catch { continue; }
      const here = entries.filter((entry) => !passedOver(entry.name) && (entry.isFile() || entry.isDirectory()) && !entry.isSymbolicLink()).slice(0, MAX_ENTRIES - seen);
      seen += here.length;
      const infos = await Promise.all(here.map((entry) => lstat(path.join(dir, entry.name)).catch(() => undefined)));
      infos.forEach((info, index) => {
        if (!info) return;
        newest = Math.max(newest, info.mtimeMs);
        if (info.isDirectory()) below.push(path.join(dir, here[index].name)); else size += info.size;
      });
      if (seen >= MAX_ENTRIES) break;
    }
    level = below;
  }
  const createdAt = own.birthtimeMs || own.ctimeMs; // some disks keep no birth time
  return { createdAt, updatedAt: newest, mark: `${createdAt}:${newest}:${size}:${seen}` };
}

/** plugin.json of a plugin as an open file; `once`: for a single look, without a line in STATUS.md. */
export function manifestFile(folder: string, id: string, once?: true): OpenFile<Manifest> {
  return new OpenFile({
    file: path.join(folder, 'plugin.json'), label: `${ROOT_PLUGINS}/${id}/plugin.json`, limits: { maxBytes: 64 * 1024 }, empty: NO_MANIFEST, parse: parseManifest,
    ...(once ? { oneOff: once } : {}),
  });
}

export function parseManifest(text: string): Parsed<Manifest> {
  if (text.trim() === '') return { value: NO_MANIFEST };
  let json: unknown;
  try { json = JSON.parse(text); } catch (error) { return { problem: jsonProblem(error) }; }
  if (typeof json !== 'object' || json === null || Array.isArray(json)) return { problem: 'it has to start with { and end with }' };
  const source = json as Record<string, unknown>;
  const notes: string[] = [];
  const words = (key: string, max: number): string | undefined => {
    const value = source[key];
    if (value === undefined || value === null) return undefined;
    if (typeof value !== 'string') { notes.push(`plugin.json: "${key}" has to be a text in quotes.`); return undefined; }
    return (key === 'title' || key === 'about' ? shown(value, max) : line(value, max)) || undefined;
  };
  const asks = readSettings(source.settings);
  const value: Manifest = { internet: source.internet === true, settings: asks.fields, notes };
  if (source.internet !== undefined && typeof source.internet !== 'boolean') notes.push('plugin.json: "internet" has to be true or false, without quotes.');
  if (source.devices === 'pc' || source.devices === 'phone') value.devices = source.devices;
  else if (source.devices !== undefined && source.devices !== null) notes.push('plugin.json: "devices" has to be "pc" or "phone". Without it the dashboard shows on both.');
  for (const [key, max] of [['title', 80], ['about', 400], ['icon', 300], ['dashboard', 500]] as const) {
    const text = words(key, max);
    if (text !== undefined) value[key] = text;
  }
  notes.push(...asks.notes);
  return { value };
}

/** On one line of at most `max` signs; a cut never leaves half of an emoji. */
export const line = (text: string, max: number): string => {
  const one = text.replace(/[\u0000-\u001f\u007f\s]+/g, ' ').trim();
  return one.length > max ? `${one.slice(0, max - 1).replace(/[\ud800-\udbff]$/, '')}…` : one;
};

/** Words of the plugin that a person reads and says yes to: without signs that hide or turn letters. */
const shown = (text: string, max: number): string => line(cleanText(text), max);

/** What it is called: plugin.json's word, else its page's, else its folder's. */
export const titleOf = (manifest: Manifest, page: string | undefined, id: string): string => manifest.title ?? (shown(page ?? '', 80) || readableName(id));

/** The page a plugin shows, by its path in the folder, or what to do so that it has one. */
export function dashboardOf(manifest: Manifest, files: PluginFiles): { page: string } | { problem: string; page?: string } {
  const named = manifest.dashboard;
  if (named === undefined) {
    const page = ['dashboard.html', 'index.html'].find((name) => 'bytes' in files.bytes(name) || why(files, name) !== 'missing');
    return page ? usable(files, page) : { problem: 'There is no page to show yet. Add a file index.html to the folder.' };
  }
  const target = targetOf(named, '', '');
  if (target.kind === 'file' && !/\.html?$/i.test(target.name)) return { problem: `plugin.json: "dashboard" has to name an HTML file, not "${short(named)}".` };
  if (target.kind !== 'file') return { problem: `plugin.json: "dashboard" has to name an HTML file in the plugin's folder, not "${short(named)}".` };
  if (why(files, target.name) === 'missing') return { problem: `plugin.json names "${short(named)}" as the dashboard, but there is no such file in the folder.`, page: target.name };
  return usable(files, target.name);
}

function why(files: PluginFiles, name: string): string | undefined {
  const read = files.bytes(name);
  return 'why' in read ? read.why : undefined;
}

function usable(files: PluginFiles, page: string): { page: string } | { problem: string; page?: string } {
  const read = files.bytes(page);
  if ('bytes' in read) return read.bytes.toString('latin1').trim() === '' ? { problem: `${page} is empty.`, page } : { page };
  if (read.why === 'outside') return { problem: `${page} is a link to a file outside the plugin's folder. Copy that file into the folder.` };
  return { problem: read.why === 'too-big' ? `${page} is larger than 8 MB. Make it smaller.` : `${page} cannot be read.`, page };
}

/** The icon: a name from the app's set, a picture named in plugin.json, or icon.svg / icon.png. */
export function iconOf(manifest: Manifest, files: PluginFiles, notes: string[]): string | undefined {
  const named = manifest.icon;
  if (named !== undefined && /^[a-z0-9-]{1,40}$/i.test(named)) return named;
  if (named !== undefined) {
    const target = targetOf(named, '', '');
    if (target.kind !== 'file' || !/\.(svg|png)$/i.test(target.name)) notes.push('plugin.json: "icon" has to be the name of an icon, or an SVG or PNG file in the folder.');
    else return picture(files, target.name, notes, true);
  }
  return picture(files, 'icon.svg', notes) ?? picture(files, 'icon.png', notes);
}

function picture(files: PluginFiles, name: string, notes: string[], named = false): string | undefined {
  const read = files.bytes(name);
  if ('why' in read) {
    if (named || read.why !== 'missing') notes.push(read.why === 'missing' ? `plugin.json names "${short(name)}" as the icon, but there is no such file in the folder.` : `The icon ${short(name)} cannot be used.`);
    return undefined;
  }
  if (read.bytes.length <= MAX_ICON_BYTES) return dataAddress(name, read.bytes);
  notes.push(`${name} is larger than 64 KB, so it is not used as the icon. Make it smaller.`);
  return undefined;
}

/** `my-day` → `My day`. */
export function readableName(id: string): string {
  const words = cleanText(id).replace(/[-_\s]+/g, ' ').trim() || id;
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Several sentences as the one line of `problem`. */
export function oneLine(notes: readonly string[]): Pick<PluginInfo, 'problem'> {
  if (!notes.length) return {};
  const more = notes.length - 3;
  return { problem: notes.slice(0, 3).join(' ') + (more > 0 ? ` And ${notes.length < MAX_NOTES ? more : 'many'} more.` : '') };
}

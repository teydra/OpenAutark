// The plugins of <data>/plugins as the app knows them: one folder each, no registration, no restart. The folders are the
// only truth: every list is read from them, and what is kept in memory only saves reading an unchanged folder again.
// A file that is being saved is seen in several states. So a problem in a folder that changed a moment ago is looked at
// once more after SETTLE_MS before anybody hears of it, and a page that is gone or empty for the moment (a build empties
// its folder first) shows its last good version while plugin.json still names it.
// The policy a page runs under is the whole limit there is, so `internetHeld` and the policy are decided in one place.
// Owns: the list, a page with its policy, the last good page, the error a page ran into, and the event 'plugins.updated'.
// Never: what a page may ask of the app (security/page-calls.ts), or the settings of the plugins (it reads `paused` and
// says when a removed one leaves them).

import { existsSync, lstatSync } from 'node:fs';
import path from 'node:path';
import type { PluginInfo } from '../../shared/api/methods-plugins.ts';
import { WorkforceError } from '../../shared/errors.ts';
import type { Bus } from '../bus.ts';
import type { Logger } from '../contracts.ts';
import { SANDBOX_CSP } from '../http/static.ts';
import { ROOT_PLUGINS } from '../root/layout.ts';
import type { OpenFile } from '../root/open-file.ts';
import type { RootWatcher } from '../root/watcher.ts';
import type { PluginRunner } from './code.ts';
import { addFolder, binFolder } from './copy.ts';
import { withLook } from './base-look.ts';
import { buildDocument } from './document.ts';
import { PluginFiles } from './files.ts';
import { dashboardOf, folderTimes, iconOf, isMissing, manifestFile, oneLine, pluginFolders, pluginFoldersNow, readableName, titleOf, type FolderTimes, type Manifest } from './folder.ts';
import { RemovalIncomplete } from './removed.ts';
import type { SettingsField } from './settings-fields.ts';
import type { PluginSettingsStore } from './settings.ts';
import type { PluginStore } from './store/service.ts';
import type { PluginTools } from './tools.ts';

/** With plugin.json "internet": true – anything from the web, still in a document of its own that is nobody's origin. */
export const PLUGIN_WEB_CSP = "default-src * data: blob: 'unsafe-inline' 'unsafe-eval'; form-action *; base-uri *; sandbox allow-scripts allow-forms";

const SETTLE_MS = 400;
/** Building a page holds up everything else here. One that ran into its time limit is left alone this long, unless its folder changes. */
const LATE_MS = 60_000;
/** Several files saved together are one change. */
const GATHER_MS = 100;
const MAX_ERROR = 400;
const CODE = ['plugin.ts', 'plugin.js'];

export interface PluginsDeps {
  dataDir: string;
  root?: Pick<RootWatcher, 'register'>;
  bus: Pick<Bus, 'emit' | 'on'>;
  /** The names in the settings' plugins.paused. */
  paused(): readonly string[];
  /** The company runs in Secure mode (or its mode cannot be read): no page loads from the web. */
  webHeld(): boolean;
  /** A removed plugin leaves the settings too: a new folder of its name starts neither paused nor chosen. */
  forgetChoice?(id: string): void;
  /** What it kept on this PC goes only after its folder has actually gone. */
  afterRemove(id: string, kept: readonly string[]): Promise<void>;
  /** Into this PC's Recycle Bin; undefined on a computer without one. */
  trash(): ((path: string) => Promise<void>) | undefined;
  /** Where a plugin came from, and whether the store took it out. */
  store?: Pick<PluginStore, 'info' | 'taken' | 'removed' | 'waiting'>;
  /** What the person gave them; undefined until the catalog of keys is there: so long no row says what is missing. */
  settings?(): Pick<PluginSettingsStore, 'needs' | 'check' | 'look' | 'remove'> | undefined;
  /** How long building one page may take (tests). */
  buildMs?: number;
  log?: Pick<Logger, 'warn'>;
}

/** The program of a folder that is not here yet. What is wrong with the folder itself says addFolder. */
function programIn(folder: string): string | undefined {
  return path.isAbsolute(folder) ? CODE.find((name) => { try { return lstatSync(path.join(folder, name)).isFile(); } catch { return false; } }) : undefined;
}

/** What one read of a folder gave, before the settings and errors of now are added. */
interface Known {
  times: FolderTimes;
  info: Pick<PluginInfo, 'title' | 'about' | 'icon' | 'dashboard' | 'internet'>;
  notes: string[];
  /** When its page last ran into the time limit. */
  late?: number;
}

export class Plugins {
  private readonly deps: PluginsDeps;
  private readonly known = new Map<string, Known>();
  private readonly manifests = new Map<string, OpenFile<Manifest>>();
  private readonly good = new Map<string, { page: string; html: string }>();
  private readonly errors = new Map<string, { error: string; mark: string }>();
  private readonly titles = new Map<string, string>();
  /** What each asks the person for, as text: another one may hold its code, or let it go. */
  private readonly asked = new Map<string, string>();
  private readonly offs: Array<() => void> = [];
  private code?: PluginRunner;
  private tools?: Pick<PluginTools, 'notes'>;
  private titled = '';
  private timer?: NodeJS.Timeout;
  private telling?: Promise<void>;
  private again = false;
  private told = '';
  private stopped = false;

  constructor(deps: PluginsDeps) {
    this.deps = deps;
  }

  /** Follows the folder and the settings; stop() ends it. */
  start(): void {
    const off = this.deps.root?.register(ROOT_PLUGINS, (change?: { parts?: readonly string[] }) => {
      const id = change?.parts?.[0];
      if (id === undefined) this.known.clear(); else this.known.delete(id);
      this.changed();
      void this.code?.touched(id, undefined, change?.parts?.slice(1));
    });
    if (off) this.offs.push(off);
    const settings = (): string => JSON.stringify([this.deps.webHeld(), this.deps.paused()]);
    let before = settings();
    this.offs.push(this.deps.bus.on('settings.updated', () => {
      const now = settings();
      if (now === before) return;
      before = now;
      this.changed();
    }));
  }

  /** The plugins' own code, once it can run: it hears each change here and joins the list. */
  follow(code: PluginRunner, tools: Pick<PluginTools, 'notes'>): void {
    this.code = code;
    this.tools = tools;
    this.changed();
  }

  /** Its title as it was read last. Its code may be up, and speak under it, before the first list: then it is read here, as look() does. */
  title(id: string): string {
    const last = this.titles.get(id);
    if (last !== undefined) return last;
    const folder = path.join(this.deps.dataDir, ROOT_PLUGINS, id);
    try {
      const files = this.files(folder);
      if (!files) return readableName(id);
      const manifest = manifestFile(folder, id, true).read().value;
      const found = dashboardOf(manifest, files);
      const title = titleOf(manifest, 'problem' in found ? undefined : buildDocument(files, found.page, { internet: manifest.internet })?.title, id);
      this.titles.set(id, title);
      return title;
    } catch { return readableName(id); } // the list says what is wrong with the folder
  }

  /** The folders that are there at this moment; undefined when they cannot be read. */
  here(): ReadonlySet<string> | undefined { return pluginFoldersNow(this.deps.dataDir); }

  /** Those, and the ones an update of the store will still put back: what the person gave such a plugin is not to go. */
  notGone(): ReadonlySet<string> | undefined {
    const here = this.here();
    return here && new Set([...here, ...(this.deps.store?.waiting() ?? [])]);
  }

  /** What a plugin that is there asks the person for, as its plugin.json says at this moment. */
  asks(id: string): { title: string; fields: readonly SettingsField[] } | undefined {
    if (!this.manifests.has(id) && !this.here()?.has(id)) return undefined;
    return { title: this.title(id), fields: this.manifest(id).read().value.settings };
  }

  /** The person gave a plugin something: the windows hear of it also when the list reads the same. */
  touched(): void {
    this.told = '';
    this.changed();
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.timer);
    for (const off of this.offs.splice(0)) off();
    for (const file of this.manifests.values()) file.close();
    this.manifests.clear();
  }

  /** Every plugin there is, by name. */
  async list(): Promise<PluginInfo[]> {
    const ids = await pluginFolders(this.deps.dataDir);
    this.forgetGone(new Set(ids));
    const infos = await Promise.all(ids.map((id) => this.info(id)));
    return infos.filter((info) => info !== undefined);
  }

  /** One plugin that is there; `id` only ever picks from the folders found. */
  async get(id: string): Promise<PluginInfo> {
    const info = (await pluginFolders(this.deps.dataDir)).includes(id) ? await this.info(id) : undefined;
    if (!info) throw new WorkforceError('not_found', 'This plugin is not there any more.');
    return info;
  }

  /** The page of a plugin as one document (without the wf helper) and the policy it runs under. */
  async open(id: string): Promise<{ html: string; policy: string }> {
    const info = await this.get(id);
    if (this.deps.store?.taken(id)) throw new WorkforceError('forbidden', 'The store took this plugin out, so it is switched off here. Settings, Plugins says why and can switch it on again.');
    const policy = info.internet && !info.internetHeld ? PLUGIN_WEB_CSP : SANDBOX_CSP;
    if (info.dashboard === undefined) throw new WorkforceError('not_found', info.problem ?? 'This plugin has no page to show.');
    const files = this.files(info.path);
    const known = this.known.get(id);
    const rests = known?.late !== undefined && Math.abs(Date.now() - known.late) < LATE_MS;
    const built = files && !rests ? buildDocument(files, info.dashboard, { internet: info.internet, limitMs: this.deps.buildMs }) : undefined;
    if (known && built) known.late = built.late && Date.now();
    if (built && built.html.trim() !== '') {
      this.good.set(id, { page: info.dashboard, html: built.html });
      return { html: withLook(built.html), policy };
    }
    const last = this.good.get(id);
    if (last?.page === info.dashboard) return { html: withLook(last.html), policy };
    throw new WorkforceError('not_found', info.problem ?? `${info.dashboard} cannot be shown.`);
  }

  /** An error the page ran into on a screen; '' = it runs without one. */
  async failed(id: string, error: string): Promise<void> {
    await this.get(id);
    const text = error.replace(/[\u0000-\u001f\u007f\s]+/g, ' ').trim().slice(0, MAX_ERROR);
    const mark = this.known.get(id)?.times.mark ?? '';
    if ((this.errors.get(id)?.error ?? '') === text) return;
    if (text) this.errors.set(id, { error: text, mark }); else this.errors.delete(id);
    this.changed();
  }

  /** Copies a folder of this PC in; its name there. One with a program waits until the person has read so (`read`): its file. */
  async add(from: string, read = false): Promise<{ id: string } | { program: string }> {
    const program = read ? undefined : programIn(from);
    if (program !== undefined) return { program };
    const id = await addFolder(from, this.deps.dataDir);
    this.changed();
    return { id };
  }

  /** The person's yes to its code in Secure mode (code.ts). */
  async allow(id: string, mark: string): Promise<void> {
    if (!this.code) throw new WorkforceError('unavailable', 'This version of Autark cannot run a plugin\'s code.');
    await this.code.allow(id, mark);
  }

  /** Its code ends first: Windows moves no folder a process works in. `still` can stop the move at the last moment.
   * `kept`: the names of its keys that stay in the catalog. Keep the store id even if the person renamed its folder. */
  async remove(id: string, still?: () => void): Promise<{ kept: string[] }> {
    const { path: folder, store } = await this.get(id);
    const held = await this.code?.release(id);
    try {
      still?.();
      await binFolder(folder, this.deps.trash());
    } catch (error) { held?.gone(false); throw error; }
    this.deps.forgetChoice?.(id);
    this.deps.store?.removed(id);
    held?.gone(true);
    this.forget(id);
    this.touched(); // it may have come and gone within one look at the list
    // A settings failure must not stop file cleanup or let an order report success. look() can retry a surviving row.
    let result: { kept: string[] } = { kept: [] };
    let formFailed = false;
    try { result = await this.deps.settings?.()?.remove(id, store?.id) ?? result; } catch { formFailed = true; }
    try { await this.deps.afterRemove(id, result.kept); } catch (error) { throw new RemovalIncomplete(error); }
    if (formFailed) throw new RemovalIncomplete(new WorkforceError('conflict', 'The plugin was removed, but Autark could not clear its settings. Check its keys in Settings › Secrets.'));
    return result;
  }

  /** Other files under the same name (an update): its code ends first and starts again, if it may, with what lies there then. */
  async replace(id: string, swap: () => Promise<void>): Promise<void> {
    await this.get(id);
    const held = await this.code?.release(id);
    this.forget(id);
    try { await swap(); } finally {
      this.forget(id);
      held?.gone(false);
      this.changed();
    }
  }

  /** Tells every window the list soon, once for all that changes together. */
  changed(): void {
    if (this.stopped) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { void this.tell(); }, GATHER_MS);
    this.timer.unref?.();
  }

  private async tell(): Promise<void> {
    if (this.telling) { this.again = true; return; }
    this.telling = this.list().then((plugins) => {
      const titled = JSON.stringify([...this.titles]);
      if (titled !== this.titled) { this.titled = titled; this.code?.tell(); } // its tools carry the title
      if (!this.stopped) this.deps.settings?.()?.look(); // a folder that is gone takes them along
      const text = JSON.stringify(plugins);
      if (this.stopped || text === this.told) return;
      this.told = text;
      this.deps.bus.emit('plugins.updated', { plugins });
    }).catch((error: unknown) => { this.deps.log?.warn('plugins could not be listed', { error: String(error) }); });
    await this.telling;
    this.telling = undefined;
    if (this.again) { this.again = false; this.changed(); }
  }

  /** One that cannot be read says so in its own row: it never takes the list from the others, and it can be removed. */
  private async info(id: string): Promise<PluginInfo | undefined> {
    const folder = path.join(this.deps.dataDir, ROOT_PLUGINS, id);
    try { return await this.read(id, folder); } catch (error) {
      this.deps.log?.warn('a plugin could not be read', { plugin: id, error: String(error) });
      const why = (error instanceof Error ? error.message : String(error)).replace(/\s+/g, ' ').slice(0, MAX_ERROR);
      const own = this.code?.info(id); // what was read before runs on
      return {
        id, title: this.title(id), internet: false, paused: this.deps.paused().includes(id), ...(own ? { code: own.code } : {}),
        problem: `This plugin cannot be read: ${why}.`, path: folder, createdAt: 0, updatedAt: 0, ...await this.origin(id),
      };
    }
  }

  private async read(id: string, folder: string): Promise<PluginInfo | undefined> {
    let known = await this.look(id, folder);
    for (let round = 0; known?.notes.length && round < 2; round++) {
      // A file clock can run ahead of Date.now(). Give even that write a chance, never more than one interval per look.
      const age = Math.max(0, Date.now() - known.times.updatedAt);
      if (age >= SETTLE_MS) break;
      await new Promise((resolve) => setTimeout(resolve, SETTLE_MS - age));
      known = await this.look(id, folder);
    }
    if (!known) return undefined;
    const failed = this.errors.get(id);
    if (failed && failed.mark !== known.times.mark) this.errors.delete(id);
    const error = this.errors.get(id)?.error;
    const held = known.info.internet && this.deps.webHeld();
    const own = this.code?.info(id);
    const now = [...(own?.problem ? [own.problem] : []), ...(error ? [`The dashboard ran into an error: ${error}`] : [])];
    const notes = [...known.notes, ...(this.tools?.notes(id) ?? [])];
    const needs = this.asked.get(id) === '[]' ? undefined : this.deps.settings?.()?.needs(id);
    return {
      id, ...known.info, ...(needs ? { needs } : {}), ...(held ? { internetHeld: true as const } : {}), paused: this.deps.paused().includes(id),
      ...(own ? { code: own.code } : {}), ...oneLine([...notes.slice(0, now.length ? 3 - now.length : undefined), ...now]),
      path: folder, createdAt: known.times.createdAt, updatedAt: known.times.updatedAt, ...await this.origin(id),
    };
  }

  private async origin(id: string): Promise<Pick<PluginInfo, 'store'>> {
    const store = await this.deps.store?.info(id).catch(() => undefined); // its folder cannot be read just now: the row says so itself
    return store ? { store } : {};
  }

  /** The folder as it is now, read anew only when something in it changed. */
  private async look(id: string, folder: string): Promise<Known | undefined> {
    const times = await folderTimes(folder);
    if (!times) return undefined;
    const before = this.known.get(id);
    if (before?.times.mark === times.mark) return before;
    const files = this.files(folder);
    if (!files) return undefined;
    const read = this.manifest(id).read();
    this.askedAnew(id, JSON.stringify(read.value.settings));
    const notes = [...(read.problem ? [`plugin.json: ${read.problem}.`] : []), ...read.value.notes];
    const found = dashboardOf(read.value, files);
    // Code alone is a whole plugin: it lacks no page.
    const pageless = read.value.dashboard === undefined && 'problem' in found && found.page === undefined && CODE.some((name) => existsSync(path.join(folder, name)));
    if ('problem' in found && !pageless) notes.push(found.problem);
    // A page that is there but cannot be used just now is still this plugin's page while a good version is at hand.
    const page = 'problem' in found && this.good.get(id)?.page !== found.page ? undefined : found.page;
    const built = page !== undefined && !('problem' in found) ? buildDocument(files, page, { internet: read.value.internet, limitMs: this.deps.buildMs }) : undefined;
    for (const note of built?.notes ?? []) notes.push(note);
    const icon = iconOf(read.value, files, notes);
    const title = titleOf(read.value, built?.title, id);
    const known: Known = {
      times, notes, ...(built?.late ? { late: Date.now() } : {}),
      info: {
        title, ...(read.value.about ? { about: read.value.about } : {}), ...(icon ? { icon } : {}),
        ...(page !== undefined ? { dashboard: page } : {}), ...(read.value.devices ? { devices: read.value.devices } : {}), internet: read.value.internet,
      },
    };
    this.known.set(id, known);
    this.titles.set(id, title);
    return known;
  }

  private manifest(id: string): OpenFile<Manifest> {
    let file = this.manifests.get(id);
    if (!file) this.manifests.set(id, (file = manifestFile(path.join(this.deps.dataDir, ROOT_PLUGINS, id), id)));
    return file;
  }

  private askedAnew(id: string, now: string): void {
    const before = this.asked.get(id);
    this.asked.set(id, now);
    if (before === undefined || before === now) return;
    void this.code?.touched(id);
    void this.deps.settings?.()?.check(id).catch(this.warn(id));
  }

  private warn(plugin: string): (error: unknown) => undefined {
    return (error) => { this.deps.log?.warn('the settings of a plugin could not be looked at', { plugin, error: String(error) }); return undefined; };
  }

  private files(folder: string): PluginFiles | undefined {
    try { return new PluginFiles(folder); } catch (error) { if (isMissing(error)) return undefined; throw error; } // gone meanwhile
  }

  private forgetGone(here: ReadonlySet<string>): void {
    for (const id of new Set([...this.known.keys(), ...this.manifests.keys(), ...this.good.keys(), ...this.errors.keys(), ...this.titles.keys(), ...this.asked.keys()])) if (!here.has(id)) this.forget(id);
  }

  private forget(id: string): void {
    this.manifests.get(id)?.close();
    for (const map of [this.known, this.manifests, this.good, this.errors, this.titles, this.asked]) map.delete(id);
  }
}

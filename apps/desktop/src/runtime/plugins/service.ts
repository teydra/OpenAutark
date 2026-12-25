// The plugins of <data>/plugins as the app knows them: one folder each, no registration, no restart. The folders are the
// only truth: every list is read from them, and what is kept in memory only saves reading an unchanged folder again.
// A file that is being saved is seen in several states. So a problem in a folder that changed a moment ago is looked at
// once more after SETTLE_MS before anybody hears of it, and a page that is gone or empty for the moment (a build empties
// its folder first) shows its last good version while plugin.json still names it.
// The policy a page runs under is the whole limit there is, so `internetHeld` and the policy are decided in one place.
// Owns: the list, a page with its policy, the last good page, the error a page ran into, and the event 'plugins.updated'.
// Never: what a page may ask of the app (security/page-calls.ts), or the settings of the plugins (it reads `paused` and
// says when a removed one leaves them).

import path from 'node:path';
import type { PluginInfo } from '../../shared/api/methods-plugins.ts';
import { WorkforceError } from '../../shared/errors.ts';
import type { Bus } from '../bus.ts';
import type { Logger } from '../contracts.ts';
import { SANDBOX_CSP } from '../http/static.ts';
import { ROOT_PLUGINS } from '../root/layout.ts';
import type { OpenFile } from '../root/open-file.ts';
import type { RootWatcher } from '../root/watcher.ts';
import { addFolder, binFolder } from './copy.ts';
import { buildDocument } from './document.ts';
import { PluginFiles } from './files.ts';
import { dashboardOf, folderTimes, iconOf, manifestFile, oneLine, pluginFolders, readableName, type FolderTimes, type Manifest } from './folder.ts';

/** With plugin.json "internet": true – anything from the web, still in a document of its own that is nobody's origin. */
export const PLUGIN_WEB_CSP = "default-src * data: blob: 'unsafe-inline' 'unsafe-eval'; form-action *; base-uri *; sandbox allow-scripts allow-forms";

const SETTLE_MS = 400;
/** Several files saved together are one change. */
const GATHER_MS = 100;
const MAX_ERROR = 400;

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
  /** Into this PC's Recycle Bin; undefined on a computer without one. */
  trash(): ((path: string) => Promise<void>) | undefined;
  log?: Pick<Logger, 'warn'>;
}

/** What one read of a folder gave, before the settings and errors of now are added. */
interface Known {
  times: FolderTimes;
  info: Pick<PluginInfo, 'title' | 'about' | 'icon' | 'dashboard' | 'internet'>;
  notes: string[];
}

export class Plugins {
  private readonly deps: PluginsDeps;
  private readonly known = new Map<string, Known>();
  private readonly manifests = new Map<string, OpenFile<Manifest>>();
  private readonly good = new Map<string, { page: string; html: string }>();
  private readonly errors = new Map<string, { error: string; mark: string }>();
  private readonly offs: Array<() => void> = [];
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
    const policy = info.internet && !info.internetHeld ? PLUGIN_WEB_CSP : SANDBOX_CSP;
    if (info.dashboard === undefined) throw new WorkforceError('not_found', info.problem ?? 'This plugin has no page to show.');
    const files = this.files(info.path);
    const built = files && buildDocument(files, info.dashboard, { internet: info.internet });
    if (built && built.html.trim() !== '') {
      this.good.set(id, { page: info.dashboard, html: built.html });
      return { html: built.html, policy };
    }
    const last = this.good.get(id);
    if (last?.page === info.dashboard) return { html: last.html, policy };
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

  /** Copies a folder of this PC in; its name there. */
  async add(from: string): Promise<string> {
    const id = await addFolder(from, this.deps.dataDir);
    this.changed();
    return id;
  }

  async remove(id: string): Promise<void> {
    const { path: folder } = await this.get(id);
    await binFolder(folder, this.deps.trash());
    this.deps.forgetChoice?.(id);
    this.forget(id);
    this.changed();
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
      return { id, title: readableName(id), internet: false, paused: this.deps.paused().includes(id), problem: `This plugin cannot be read: ${why}.`, path: folder, createdAt: 0, updatedAt: 0 };
    }
  }

  private async read(id: string, folder: string): Promise<PluginInfo | undefined> {
    let known = await this.look(id, folder);
    for (let round = 0; known?.notes.length && round < 2; round++) {
      const age = Date.now() - known.times.updatedAt;
      if (age < 0 || age >= SETTLE_MS) break;
      await new Promise((resolve) => setTimeout(resolve, SETTLE_MS - age));
      known = await this.look(id, folder);
    }
    if (!known) return undefined;
    const failed = this.errors.get(id);
    if (failed && failed.mark !== known.times.mark) this.errors.delete(id);
    const error = this.errors.get(id)?.error;
    const held = known.info.internet && this.deps.webHeld();
    return {
      id, ...known.info, ...(held ? { internetHeld: true as const } : {}), paused: this.deps.paused().includes(id),
      ...oneLine([...known.notes.slice(0, error ? 2 : undefined), ...(error ? [`The dashboard ran into an error: ${error}`] : [])]),
      path: folder, createdAt: known.times.createdAt, updatedAt: known.times.updatedAt,
    };
  }

  /** The folder as it is now, read anew only when something in it changed. */
  private async look(id: string, folder: string): Promise<Known | undefined> {
    const times = await folderTimes(folder);
    if (!times) return undefined;
    const before = this.known.get(id);
    if (before?.times.mark === times.mark) return before;
    const files = this.files(folder);
    if (!files) return undefined;
    let manifest = this.manifests.get(id);
    if (!manifest) this.manifests.set(id, (manifest = manifestFile(folder, id)));
    const read = manifest.read();
    const notes = [...(read.problem ? [`plugin.json: ${read.problem}.`] : []), ...read.value.notes];
    const found = dashboardOf(read.value, files);
    if ('problem' in found) notes.push(found.problem);
    // A page that is there but cannot be used just now is still this plugin's page while a good version is at hand.
    const page = 'problem' in found && this.good.get(id)?.page !== found.page ? undefined : found.page;
    const built = page !== undefined && !('problem' in found) ? buildDocument(files, page, { internet: read.value.internet }) : undefined;
    for (const note of built?.notes ?? []) notes.push(note);
    const icon = iconOf(read.value, files, notes);
    const title = read.value.title ?? (built?.title?.slice(0, 80) || readableName(id));
    const known: Known = {
      times, notes,
      info: {
        title, ...(read.value.about ? { about: read.value.about } : {}), ...(icon ? { icon } : {}),
        ...(page !== undefined ? { dashboard: page } : {}), internet: read.value.internet,
      },
    };
    this.known.set(id, known);
    return known;
  }

  private files(folder: string): PluginFiles | undefined {
    try { return new PluginFiles(folder); } catch { return undefined; } // gone meanwhile
  }

  private forgetGone(here: ReadonlySet<string>): void {
    for (const id of new Set([...this.known.keys(), ...this.manifests.keys(), ...this.good.keys(), ...this.errors.keys()])) if (!here.has(id)) this.forget(id);
  }

  private forget(id: string): void {
    this.manifests.get(id)?.close();
    for (const map of [this.known, this.manifests, this.good, this.errors]) map.delete(id);
  }
}

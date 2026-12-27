// The plugin store on this PC: finding a plugin, installing or updating it in two steps, and what follows when the store takes
// one out. Step one downloads exactly one version into a side folder, compares every byte with the store's list and says what
// these files can access; nothing is in the plugins folder yet and nothing of them runs. Step two reads the side folder again,
// looks once more whether the plugin was taken out, and only then gives the folder its place. It installs only a version its
// caller was shown: a person's window names it, for an agent it is remembered here for half an hour. Moved on meanwhile, step
// one comes again. Installing runs nothing by itself; what the folder may do from then on is decided where every plugin's is
// (code.ts: Trust AI runs a program at once, Secure mode waits for the person's yes to exactly these files).
// Owns: this order, who was shown what, uses and stars, and which plugins are off because the store took them out.
// Never: who may call (rpc/handlers/plugin-store.ts, tools/builtin/plugins.ts), or a promise that a plugin is safe.

import { existsSync } from 'node:fs';
import path from 'node:path';
import type { PluginStoreInfo, StoreDone, StoreLook, StorePlugin } from '../../../shared/api/methods-plugin-store.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import { accessOf, needsTick, type PluginParts } from '../../../shared/model/plugin-access.ts';
import type { Logger } from '../../contracts.ts';
import { ROOT_PLUGINS } from '../../root/layout.ts';
import type { KvRepo } from '../../store/kv.ts';
import type { PluginRunner } from '../code.ts';
import type { Plugins } from '../service.ts';
import { accessIn, checkAccess, devicesIn, grown } from './access.ts';
import { markOf, type StoreFile } from './files-list.ts';
import { isExactly } from './folder-files.ts';
import { isStoreId, nameOf, ownerOf, STORE_NS, StoreLists, type StoreEntry, type TakenOut } from './list.ts';
import { NotAsOrdered, WaitingForFolder, type ForOthers, type OrderedInstall } from './ordered.ts';
import { bringAlong, keptOf } from './own-files.ts';
import { StoreRecords, type StoreRecord } from './record.ts';
import { FilesGone, KEPT_MS, SideFolders, type Side } from './side.ts';
import { Placer, type PlacerDeps } from './swap.ts';

const DAY_MS = 24 * 60 * 60_000;
const TICK_MS = 60 * 60_000;
const FIRST_MS = 2 * 60_000;
const LOOKED = 'looked';
const MAX_FOUND = 50;

export interface PluginStoreDeps {
  dataDir: string;
  kv: Pick<KvRepo, 'get' | 'set' | 'delete' | 'list'>;
  now(): number;
  plugins(): Pick<Plugins, 'get' | 'title' | 'changed' | 'replace'>;
  /** The programs' runner, once there is one. */
  code(): Pick<PluginRunner, 'touched' | 'allow'> | undefined;
  /** Trust AI: a program runs without a yes. */
  trusts(): boolean;
  trash: PlacerDeps['trash'];
  /** A newer list of the store is here, whoever asked for it. */
  listed?(): void;
  /** A folder's name begins anew: nothing chosen for an earlier plugin of that name holds for this one. */
  forgetChoice?(name: string): void;
  /** One row that counts a use or gives stars. */
  signal?(row: { t: 'use' | 'rate'; entry: string; stars?: number }): Promise<void>;
  /** Tells the person of this PC, wherever they are: a plugin of theirs was switched off. `id` is its folder. */
  tell?(notice: { id: string; title: string; body: string }): void;
  log?: Pick<Logger, 'warn'>;
  /** Tests: see Placer. */
  step?: PlacerDeps['step'];
}

/** Who installs. A person's window says itself what it showed; anyone else is known by `key`. */
export type StoreCaller = { person: true; /** Their own click (security/rpc-guard.ts, isPersonClick). */ click: boolean } | { person: false; key: string; by: string };

interface Shown { hash: string; lost: number; at: number }

const treeUrl = (at: Pick<StoreEntry, 'repo' | 'commit' | 'path'>): string =>
  `https://github.com/${at.repo}/tree/${at.commit}${at.path ? `/${at.path.split('/').map(encodeURIComponent).join('/')}` : ''}`;

const WHY: Readonly<Record<TakenOut['why'], string>> = {
  harmful: 'because it does harm',
  broken: 'because it does not work',
  name: 'because its name belongs to somebody else',
  other: 'for a reason this version of Autark does not know',
};

export class PluginStore {
  private readonly deps: PluginStoreDeps;
  private readonly root: string;
  private readonly lists: StoreLists;
  private readonly records: StoreRecords;
  private readonly sides: SideFolders;
  private readonly placer: Placer;
  /** What each caller was shown last of each plugin. */
  private readonly shown = new Map<string, Shown>();
  private readonly busy = new Map<string, Promise<unknown>>();
  private timer?: NodeJS.Timeout;
  private stopped = false;

  constructor(deps: PluginStoreDeps) {
    const { kv } = deps;
    const now = (): number => deps.now();
    this.deps = deps;
    this.root = path.join(deps.dataDir, ROOT_PLUGINS);
    this.lists = new StoreLists(kv, now, () => { this.deps.plugins().changed(); this.deps.listed?.(); }); // a row says when there is a new version
    this.records = new StoreRecords(this.root, kv, now);
    this.sides = new SideFolders(this.root, now);
    this.placer = new Placer({ plugins: this.root, kv, records: this.records, now, trash: deps.trash, warn: (message, details) => deps.log?.warn(message, details), step: deps.step });
  }

  /** Before any plugin's program starts: ends what a crash cut off. The rest follows by itself; stop() ends it. */
  start(): void {
    try {
      this.placer.repair();
      this.records.follow();
    } catch (error) { this.deps.log?.warn('the plugins from the store could not be looked through', { error: String(error) }); }
    void this.sides.clean().then(() => this.placer.binOld());
    this.next(FIRST_MS);
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.timer);
  }

  // ---- the daily look ----

  private next(ms: number): void {
    if (this.stopped) return;
    this.timer = setTimeout(() => {
      void this.tick().catch((error: unknown) => this.deps.log?.warn('the daily look at the plugin store failed', { error: String(error) })).finally(() => this.next(TICK_MS));
    }, ms);
    this.timer.unref?.();
  }

  /** Once a day, and only while a plugin of the store is here: what was taken out, and what is new. One that failed is tried again at the next tick. */
  async tick(): Promise<void> {
    await this.sides.sweep();
    if (!this.busy.size) {
      if (this.placer.repair()) this.deps.plugins().changed();
      await this.placer.binOld();
      this.records.follow();
    }
    const last = this.deps.kv.get<number>(STORE_NS, LOOKED) ?? 0;
    const since = this.deps.now() - last;
    if (!this.records.all().length || (since >= 0 && since < DAY_MS)) return;
    if (await this.lists.daily()) this.deps.kv.set(STORE_NS, LOOKED, this.deps.now(), this.deps.now());
    this.takeOut();
    this.deps.plugins().changed();
  }

  /** Switches off what is taken out by now, and says so once for each. */
  private takeOut(): void {
    const news = this.records.takeOut((id) => this.lists.takenOut(id));
    for (const name of news) void this.deps.code()?.touched(name, 0);
    if (news.length) this.deps.plugins().changed();
    for (const name of news) this.deps.tell?.({ id: name, title: `“${this.deps.plugins().title(name)}” is switched off`, body: this.offBecause(name) });
  }

  private offBecause(name: string): string {
    const why = this.records.get(name)?.out?.why ?? 'other';
    return `The store took this plugin out ${WHY[why]}.${why === 'harmful' ? ' Autark cannot undo what it did before.' : ''}`;
  }

  // ---- what the list of plugins asks ----

  /** The store took it out, and no click has switched it on again: its program does not run and its page does not open. */
  taken(name: string): boolean { return this.records.isOff(this.records.get(name)); }

  /** What its row says about the store; undefined for a plugin that did not come from there. */
  async info(name: string): Promise<PluginStoreInfo | undefined> {
    const record = await this.records.here(name);
    if (!record) return undefined;
    const off = this.records.isOff(record);
    const entry = this.lists.entry(record.id);
    const ended = !off && !entry && this.lists.list() !== undefined; // also one that was taken out and is on again: no update comes
    return {
      id: record.id, owner: ownerOf(record.repo), url: treeUrl(record), since: record.since,
      ...(record.stars === undefined ? {} : { stars: record.stars }),
      ...(entry && !off && entry.hash !== record.hash ? { update: { since: entry.since } } : {}),
      ...(ended ? { ended: true as const } : {}), ...(off && record.out ? { out: record.out.why } : {}),
    };
  }

  /** Its folder was removed. */
  removed(name: string): void { this.records.drop(name); }

  // ---- the store ----

  async find(query = ''): Promise<{ at: string; total: number; plugins: StorePlugin[]; notYet?: true }> {
    try { await this.lists.look(); } catch (error) {
      if (this.lists.notYet()) return { at: '', total: 0, plugins: [], notYet: true };
      throw error;
    }
    this.takeOut();
    const list = this.lists.list()!; // look() throws without one
    const asked = query.toLowerCase().split(/\s+/).filter(Boolean);
    const whole = asked.join(' ');
    const found = list.plugins.flatMap((entry) => {
      const title = entry.title.toLowerCase();
      const all = `${title} ${entry.id} ${ownerOf(entry.repo).toLowerCase()} ${(entry.about ?? '').toLowerCase()}`;
      if (!asked.every((word) => all.includes(word))) return [];
      return [{ entry, rank: !whole ? 0 : entry.id === whole ? 4 : title === whole ? 3 : title.startsWith(whole) ? 2 : asked.every((word) => title.includes(word)) ? 1 : 0 }];
    }).sort((a, b) => b.rank - a.rank || (a.entry.listed < b.entry.listed ? 1 : a.entry.listed > b.entry.listed ? -1 : 0) || (a.entry.id < b.entry.id ? -1 : 1));
    const here = await this.installed();
    return { at: list.at, total: found.length, plugins: found.slice(0, MAX_FOUND).map(({ entry }) => shownEntry(entry, here.get(entry.id))) };
  }

  /** The folder of each plugin from the store that is here. */
  private async installed(): Promise<Map<string, string>> {
    this.records.follow();
    const here = new Map<string, string>();
    for (const { name } of this.records.all()) {
      const record = await this.records.here(name);
      if (record) here.set(record.id, name);
    }
    return here;
  }

  /** One step, whichever comes next for this caller. */
  async install(id: string, caller: StoreCaller, said: { shown?: string; agreed?: boolean } = {}): Promise<StoreLook | StoreDone> {
    const next = await this.inTurn(id, () => this.one(id, caller, said, 'here'));
    return next.step === 'look' ? next : { step: 'done', plugin: next.plugin! };
  }

  /**
   * The same step when other PCs are meant (plugins/orders/desk.ts); each of them downloads the plugin itself. With `here` this
   * PC gets it as well, unless it has this version already. Without, nothing changes here: the files are only looked at.
   */
  forOthers(id: string, caller: StoreCaller, said: { shown?: string; agreed?: boolean }, here: boolean): Promise<StoreLook | ForOthers> {
    return this.inTurn(id, () => this.one(id, caller, said, here ? 'both' : 'others'));
  }

  /** What another PC ordered, in one go; the folder it lies in. Without a click here its program still waits for a yes in Secure mode. */
  ordered(id: string, order: OrderedInstall): Promise<string> { return this.inTurn(id, () => this.byOrder(id, order)); }

  /** One step after the other for each plugin. */
  inTurn<T>(id: string, work: () => Promise<T>): Promise<T> {
    const before = this.busy.get(id) ?? Promise.resolve();
    const run = before.catch(() => undefined).then(work);
    this.busy.set(id, run);
    void run.catch(() => undefined).finally(() => { if (this.busy.get(id) === run) this.busy.delete(id); });
    return run;
  }

  private async one(id: string, caller: StoreCaller, said: { shown?: string; agreed?: boolean }, to: 'here' | 'both' | 'others'): Promise<StoreLook | ForOthers> {
    const key = `${caller.person ? 'person' : caller.key} ${id}`;
    const seen = this.seen(key);
    const hash = caller.person ? said.shown : seen?.hash;
    await this.lists.look();
    if (hash !== undefined) await this.lists.lookOut();
    this.takeOut();
    // An update of it broke off with the earlier folder put away. Installed as a new plugin now, that one, with one's own files in it, would go to the Recycle Bin.
    if (to !== 'others' && this.placer.held(id)) throw new WorkforceError('conflict', "An update of this plugin broke off, and another program still holds its folder from before, so nothing was installed. Close programs that use the folder and try again.");
    const at = await this.records.folderOf(id);
    const { entry, side, access } = await this.fetched(id, at?.record, to !== 'here');
    const changes = to !== 'others' && at?.record.hash !== entry.hash; // anything on this PC
    const here = changes ? at : undefined;
    const lost = here ? (await keptOf(path.join(this.root, here.name), here.record.files, side.files)).lost : 0;
    const ask = needsTick(access);
    const wasSaid = hash === entry.hash && lost <= (seen?.hash === hash ? seen.lost : 0) && (!caller.person || !ask || said.agreed === true);
    if (!wasSaid) {
      this.shown.set(key, { hash: entry.hash, lost, at: this.deps.now() });
      const only = devicesIn(side.folder);
      return {
        step: 'look', id, shown: entry.hash, title: entry.title, owner: ownerOf(entry.repo), url: treeUrl(entry), ...access, ...(only ? { devices: only } : {}), access: accessOf(access), ask,
        files: entry.files, bytes: entry.bytes, since: entry.since,
        ...(here ? { update: { grew: grown(access, here.record), changes: changesUrl(here.record, entry), changedHere: lost } } : {}),
      };
    }
    this.shown.delete(key);
    const order: ForOthers = { step: 'order', pin: { commit: entry.commit, hash: entry.hash }, access };
    if (!changes) return to === 'both' && at ? { ...order, plugin: at.name } : order;
    const record = { ...recordOf(entry, side.files, access), at: this.deps.now(), by: caller.person ? 'person' : caller.by, ...(here?.record.came ? { came: here.record.came } : {}), ...(here?.record.stars === undefined ? {} : { stars: here.record.stars }) };
    const { name, own } = here ? await this.update(here, side, record, lost) : { name: await this.first(id, side, record), own: false };
    this.sides.taken(id);
    this.deps.plugins().changed();
    if (caller.person && caller.click && said.agreed === true && access.program && !own) await this.yes(name, side.files);
    return { ...order, plugin: name };
  }

  /** The version the store lists now, in its side folder and compared, with what these files can access. `same`: also the one that is here. */
  private async fetched(id: string, here: StoreRecord | undefined, same = false): Promise<{ entry: StoreEntry; side: Side; access: PluginParts }> {
    let entry = this.entryOf(id, here, same);
    let side: Side;
    try { side = await this.sides.ready(entry); } catch (error) {
      if (!(error instanceof FilesGone)) throw error;
      await this.lists.renew(); // the list at hand may name a version nobody needs any more
      const now = this.entryOf(id, here, same);
      if (now.hash === entry.hash && now.commit === entry.commit && now.repo === entry.repo && now.path === entry.path) throw error;
      entry = now;
      side = await this.sides.ready(entry);
    }
    try {
      const access = accessIn(side.folder, side.files);
      checkAccess(access, entry);
      return { entry, side, access };
    } catch (error) { await this.sides.drop(id); throw error; }
  }

  private async byOrder(id: string, order: OrderedInstall): Promise<string> {
    // An update ahead of this order may have put away exactly the version it asks for, even if the list has moved on.
    if (this.aside(id) && !await this.records.folderOf(id)) throw new WaitingForFolder();
    await this.lists.look();
    await this.lists.lookOut();
    this.takeOut();
    const pinned = (entry: StoreEntry | undefined): boolean => entry?.hash === order.hash && entry.commit === order.commit;
    if (!this.lists.takenOut(id) && !pinned(this.lists.entry(id))) await this.lists.renew(); // the orderer may have seen a newer list
    const here = await this.records.folderOf(id);
    if (here?.record.hash === order.hash && !this.lists.takenOut(id)) {
      order.still();
      this.alsoOrdered(here.name, order.came);
      return here.name;
    }
    const other = (): NotAsOrdered => new NotAsOrdered('newer', 'The store lists another version than the one that was ordered, so nothing was installed.');
    if (!pinned(this.entryOf(id, here?.record))) throw other();
    const { entry, side, access } = await this.fetched(id, here?.record);
    if (!pinned(entry)) throw other();
    if (grown(access, order.access).length) throw new NotAsOrdered('more', 'This plugin can access more than was said when it was ordered, so nothing was installed.');
    if (here && (await keptOf(path.join(this.root, here.name), here.record.files, side.files)).lost) {
      throw new NotAsOrdered('changed', "Files in the plugin's folder were changed on this PC, so nothing was updated.");
    }
    const { stars } = here?.record ?? {};
    const record = { ...recordOf(entry, side.files, access), at: this.deps.now(), by: 'order', came: order.came(here?.record), ...(stars === undefined ? {} : { stars }) };
    const { name, own } = here ? await this.update(here, side, record, 0, order.still) : { name: await this.first(id, side, record, order.still), own: false };
    this.sides.taken(id);
    order.placed?.(name);
    this.deps.plugins().changed();
    if (order.clicked && access.program && !own) await this.yes(name, side.files);
    return name;
  }

  /** How the plugin in this folder came here, when an order brought it. */
  cameBy(name: string): StoreRecord['came'] { return this.records.get(name)?.came; }

  /** The folder of this name is the plugin `id` of the store right now, asked without a wait. */
  holds(name: string, id: string): boolean { return this.records.holds(name, id); }

  /** An order asked for the version that lies in this folder already: only what stands about how it came here can change. */
  alsoOrdered(name: string, came: OrderedInstall['came']): void {
    const record = this.records.get(name);
    if (record) this.records.put(name, { ...record, came: came(record) });
  }

  /** The folder with this plugin of the store, and its version. An update moves the folder away for a moment, so a step at work is waited for before it is said to be gone. */
  async folderOf(id: string): Promise<{ name: string; hash: string } | undefined> {
    if (!isStoreId(id)) return undefined;
    const step = this.busy.get(id);
    let here = await this.records.folderOf(id);
    if (!here && step) here = await step.catch(() => undefined).then(() => this.records.folderOf(id));
    return here && { name: here.name, hash: here.record.hash };
  }

  /** An update of it broke off and something holds the earlier folder: that one comes back to its place by itself (swap.ts, repair). */
  aside(id: string): boolean { return this.placer.aside(id); }

  /** The version the store lists, as far as this PC knows: nothing is asked for. Undefined also for one that was taken out. */
  newest(id: string): string | undefined { return isStoreId(id) ? this.lists.entry(id)?.hash : undefined; }

  /** What this caller was shown of it, as long as that holds. */
  private seen(key: string): Shown | undefined {
    for (const [one, { at }] of this.shown) if (this.deps.now() - at >= KEPT_MS) this.shown.delete(one);
    return this.shown.get(key);
  }

  private entryOf(id: string, here: StoreRecord | undefined, same = false): StoreEntry {
    const out = isStoreId(id) ? this.lists.takenOut(id) : undefined;
    if (out) throw new WorkforceError('forbidden', `The store took this plugin out ${WHY[out.why]}. It cannot be installed.`);
    const entry = isStoreId(id) ? this.lists.entry(id) : undefined;
    if (!entry) throw new WorkforceError('not_found', here ? 'This plugin is no longer in the store. It keeps working here and gets no updates.' : 'The store has no plugin with this name.');
    if (!same && here?.hash === entry.hash) throw new WorkforceError('conflict', 'This version is installed already.');
    return entry;
  }

  private async first(id: string, side: Side, record: Omit<StoreRecord, 'ino' | 'born'>, still?: () => void): Promise<string> {
    await this.mustBe(side, []);
    still?.();
    const name = await this.placer.install(side.folder, nameOf(id), record);
    for (const { name, record: old } of this.records.all()) if (old.id === id && !existsSync(path.join(this.root, name))) this.records.drop(name); // its folder was deleted by hand
    this.deps.forgetChoice?.(name);
    void this.deps.signal?.({ t: 'use', entry: id }).catch(() => undefined);
    return name;
  }

  /** Its program ends before its files are looked at for the last time: it may write into its own folder. */
  private async update(here: { name: string }, side: Side, record: Omit<StoreRecord, 'ino' | 'born'>, lost: number, still?: () => void): Promise<{ name: string; own: boolean }> {
    const { name } = here;
    let own = false;
    await this.deps.plugins().replace(name, async () => {
      const place = path.join(this.root, name);
      const now = await this.records.here(name);
      if (now?.id !== record.id) throw new WorkforceError('conflict', "The plugin's folder is not the one the store made any more, so nothing was updated.");
      const kept = await keptOf(place, now.files, side.files);
      if (kept.lost > lost) throw new WorkforceError('conflict', "Files in the plugin's folder were changed just now, so nothing was updated. Look at the update again.");
      await bringAlong(place, side.folder, kept);
      await this.mustBe(side, [...kept.files.values()]);
      still?.();
      await this.placer.replace(side.folder, name, record);
      own = kept.files.size > 0;
    });
    return { name, own };
  }

  /** The last look before the folder gets its place. */
  private async mustBe(side: Side, more: readonly string[]): Promise<void> {
    if (!await isExactly(side.folder, side.files, more).catch(() => false)) {
      throw new WorkforceError('conflict', 'The downloaded files were changed on this PC before they were installed, so nothing was installed. Try again.');
    }
  }

  /** The person's tick is the yes Secure mode asks for, to the files the list names. When the disk holds others, it stays without one. */
  private async yes(name: string, files: readonly StoreFile[]): Promise<void> {
    const code = this.deps.code();
    if (!code || this.deps.trusts()) return;
    try {
      await code.touched(name, 0);
      await code.allow(name, markOf(files));
    } catch (error) { this.deps.log?.warn('a plugin from the store waits for its yes', { plugin: name, error: String(error) }); }
  }

  // ---- the person's clicks ----

  /** Stars, only for what is installed here. */
  async rate(id: string, stars: number): Promise<void> {
    const { name, record } = await this.mine(id);
    this.records.put(name, { ...record, stars });
    this.deps.plugins().changed();
    void this.deps.signal?.({ t: 'rate', entry: id, stars }).catch(() => undefined);
  }

  /** Switches on again what the store took out, until it says something new about it. */
  async again(id: string): Promise<void> {
    const { name, record } = await this.mine(id);
    this.records.switchOn(name, record);
    this.deps.plugins().changed();
    void this.deps.code()?.touched(name, 0);
  }

  private async mine(id: string): Promise<{ name: string; record: StoreRecord }> {
    const here = isStoreId(id) ? await this.records.folderOf(id) : undefined;
    if (!here) throw new WorkforceError('not_found', 'This plugin is not installed here.');
    return here;
  }
}

function recordOf(entry: StoreEntry, files: StoreFile[], access: PluginParts): Omit<StoreRecord, 'ino' | 'born' | 'at' | 'by'> {
  const { id, repo, path: below, commit, hash, since } = entry;
  return { id, repo, path: below, commit, hash, since, ...access, files };
}

function changesUrl(before: StoreRecord, now: StoreEntry): string {
  return before.repo === now.repo ? `https://github.com/${now.repo}/compare/${before.commit}...${now.commit}` : treeUrl(now);
}

function shownEntry(entry: StoreEntry, installed: string | undefined): StorePlugin {
  const { id, title, about, icon, dashboard, program, internet, listed, since, next, installs, stars, votes } = entry;
  return {
    id, title, ...(about ? { about } : {}), ...(icon ? { icon } : {}), owner: ownerOf(entry.repo), url: treeUrl(entry), dashboard, program, internet, listed, since,
    ...(next ? { next } : {}), installs, ...(stars === undefined ? {} : { stars }), votes, ...(installed === undefined ? {} : { installed }),
  };
}

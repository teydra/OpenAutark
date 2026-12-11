// 3.4.53 Watch: keeps the watches that need something running – pages read on the scheduler's one timer (a job of the
// runtime's own, every minute: each URL is read when its own time has come, page.ts) and an fs.watch per folder watch
// (folder.ts, debounced), and – on that same minute, 3.1.216 – the notifications of every phone that has a notification watch
// (notification.ts: the PC pulls, one call per phone). It follows the schedules: a watch made, changed, ended or removed (bus schedule.*) is picked up
// or dropped at once, and a new page or folder watch takes its first look right away. Mail (mail.ts) and hook (hook.ts)
// watches need nothing running: the mail report and the HTTP request bring their change.
// A watch past its `until` ends at the next sync (each minute), also when nothing changed (Vera's review).
// Owns: those watchers and their lifecycle. Never: fires a watch itself (fire.ts does) or keeps state outside the kv table.

import { watch as fsWatch, type FSWatcher } from 'node:fs';
import type { Timers } from '../../shared/flow/timers.ts';
import { realTimers } from '../flow/timers.ts';
import { watchesHere, watchesOver, type WatchDeps } from './fire.ts';
import { DEBOUNCE_MS, seeFolder } from './folder.ts';
import { PageReader, type PageFetch } from './page.ts';
import { NoticeReader } from './notification.ts';

export interface WatchOptions {
  fetch?: PageFetch;
  timers?: Timers;
  debounceMs?: number;
  watchFolder?: (folder: string, onChange: () => void) => { close(): void };
}

const nodeWatch = (folder: string, onChange: () => void): { close(): void } => {
  const watcher: FSWatcher = fsWatch(folder, { persistent: false }, () => onChange());
  watcher.on('error', () => watcher.close());
  return watcher;
};

interface Held { folder: string; watcher?: { close(): void }; timer?: unknown }

export class Watches {
  private readonly s: WatchDeps;
  private readonly pages: PageReader;
  private readonly notices: NoticeReader;
  private readonly timers: Timers;
  private readonly o: WatchOptions;
  private readonly folders = new Map<string, Held>();
  private readonly off: Array<() => void> = [];
  private stopped = false;

  constructor(s: WatchDeps, options: WatchOptions = {}) {
    this.s = s;
    this.o = options;
    this.pages = new PageReader(s, options.fetch);
    this.notices = new NoticeReader(s);
    this.timers = options.timers ?? realTimers;
  }

  start(): void {
    const sync = () => { if (!this.stopped) this.sync(); };
    this.off.push(this.s.bus.on('schedule.upserted', (schedule) => { if (schedule?.spec?.watch) sync(); }), this.s.bus.on('schedule.removed', sync));
    this.off.push(this.s.scheduler.every(60_000, this.s.clock.now(), () => this.tick()));
    this.sync();
  }

  stop(): void {
    this.stopped = true;
    for (const off of this.off.splice(0)) off();
    for (const id of [...this.folders.keys()]) this.drop(id);
  }

  /** Each minute: the pages whose time has come; a folder whose watcher could not open is tried again. */
  async tick(): Promise<void> {
    this.sync();
    await Promise.all([this.pages.check(), this.notices.check()]);
  }

  /** Ends the watches past their `until`; holds a watcher for every folder watch that runs here, drops the rest; a new page watch is read soon. */
  sync(): void {
    for (const id of watchesOver(this.s)) this.s.scheduler.update(id, { active: false }); // over: ended, not paused (no `by`)
    const wanted = new Map(watchesHere(this.s, 'folder').map((watch) => [watch.id, watch.spec.watch.folder]));
    for (const [id, held] of this.folders) if (wanted.get(id) !== held.folder) this.drop(id);
    for (const [id, folder] of wanted) {
      const held = this.folders.get(id) ?? { folder };
      if (held.watcher) continue;
      this.folders.set(id, held);
      try { held.watcher = (this.o.watchFolder ?? nodeWatch)(folder, () => this.soon(id)); } catch { continue; } // missing: next tick
      this.soon(id, 0); // first look: a baseline, or what came while the PC was off
    }
    if (!this.stopped && watchesHere(this.s, 'page').length) void this.pages.check().catch(() => undefined);
    if (!this.stopped && watchesHere(this.s, 'notification').length) void this.notices.check().catch(() => undefined); // a new notification watch takes its baseline now
  }

  private soon(id: string, delay = this.o.debounceMs ?? DEBOUNCE_MS): void {
    const held = this.folders.get(id);
    if (!held || this.stopped) return;
    if (held.timer !== undefined) this.timers.clear(held.timer);
    held.timer = this.timers.set(() => {
      held.timer = undefined;
      void seeFolder(this.s, id, held.folder).catch((error) => this.s.log?.info('watch: folder not listed', { error: String(error).slice(0, 200) }));
    }, delay);
  }

  private drop(id: string): void {
    const held = this.folders.get(id);
    if (!held) return;
    if (held.timer !== undefined) this.timers.clear(held.timer);
    try { held.watcher?.close(); } catch { /* closed */ }
    this.folders.delete(id);
  }
}

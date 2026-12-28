// When the change list looks through what is no table (pull.ts look): once as the sync starts and once more after a PC link
// came up, for what was saved without an event. A look has two parts. The other PCs wait for the short one (`ready`), the
// sign-ins and secrets among it; what is read through many files (Kind.late) follows by itself, because on a busy PC that
// takes many minutes, and a login renewed meanwhile has to reach the other PCs before the old one ends.
// Of each part one runs at a time and at most one waits behind it: that one begins after all who asked for it, so it finds
// for each of them what a look of their own would have found.
// A part that stays at one kind for long says which one in the log while it still stands there: one that never ends would
// leave no trace. One that fails, also in its first step, says so there and is over: the next one runs, and nobody who
// waited for it is refused.
// Owns: the order of the looks and that line. Never: what a look reads or notes, who waits for it (pull.ts, serve.ts).

import { unref } from '../basics.ts';

/** So long at one kind is said in the log. */
const LONG_MS = 60_000;

/** The part of a look that goes through files. */
export type LatePart = () => Promise<void>;
/** One look: ends with its short part and gives the late one. `first`: the one the sync starts with. */
export type Look = (first: boolean) => Promise<LatePart | undefined>;

/** Files discovered together start at the same clock, not one tick per directory entry.
 * A live save can have seen earlier pages, not ones that came while its watcher was
 * waiting. Keep only clock advances, for this scan and the watcher passes it queued. */
export class FileClock {
  readonly next: number;
  private readonly pages: Array<{ at: number; next: number }> = [];

  constructor(next: number) { this.next = next; }

  saw(at: number, next: number): void {
    const last = this.pages.at(-1);
    if (next <= (last?.next ?? this.next)) return;
    if (last && last.at >= at) last.next = next;
    else this.pages.push({ at, next });
    if (this.pages.length > 4096) this.pages.splice(0, 2048); // even if the scan never ends; older saves use the baseline
  }

  /** While the first scan is unfinished, its named saves can outlive this process. */
  get advances(): ReadonlyArray<{ at: number; next: number }> { return this.pages; }

  forSave(at?: number): number {
    if (at === undefined) return this.next; // no time on disk for a removal
    return this.pages.findLast((page) => page.at < at)?.next ?? this.next;
  }
}

export class Looks {
  /** Ends with the short part of the last look asked for; it never rejects. */
  ready: Promise<void> = Promise.resolve();
  private late: Promise<void> = Promise.resolve();
  private queued = false;
  /** Keep the earliest clock for a waiting pass. It reads the disk only once it begins. */
  private next?: LatePart;
  private running = 0;
  /** Common baseline for data files, including watcher passes queued during overlapping looks. */
  fileClock?: FileClock;
  private startup?: Promise<void>;
  private readonly scans = new Map<string, Promise<void>>();
  private readonly timers = new Map<boolean, ReturnType<typeof setTimeout>>();
  private readonly look: Look;
  private readonly long: (kind: string, seconds: number, late: boolean) => void;
  private readonly failed: (error: unknown) => void;

  constructor(look: Look, long: (kind: string, seconds: number, late: boolean) => void, failed: (error: unknown) => void) {
    this.look = look;
    this.long = long;
    this.failed = failed;
  }

  /** Ends with the last look asked for, its late part too; it never rejects. */
  get whole(): Promise<void> { return this.ready.then(() => this.late); }

  /** A late part runs or waits. */
  get busy(): boolean { return this.running > 0; }

  /** The first look: what it notes at once is noted when this returns. */
  start(): void {
    this.queued = false; this.next = undefined; this.late = Promise.resolve(); this.ready = this.run(true);
    this.scans.clear();
    const startup = this.startup = this.whole;
    void startup.then(() => { if (this.startup === startup) this.startup = undefined; });
  }

  /** A link waits for its own scan, never for a later one another PC asked for. */
  pending(id: string): Promise<void> | undefined { return this.scans.get(id) ?? this.startup; }

  /** One more look after the running one; whoever asks while one waits already shares that one. */
  again(id: string): void {
    if (!this.queued) {
      this.queued = true;
      this.ready = this.ready.then(() => { this.queued = false; return this.run(false); });
    }
    const scan = this.whole;
    this.scans.set(id, scan);
    void scan.then(() => { if (this.scans.get(id) === scan) this.scans.delete(id); });
  }
  /** The running short or late part is at `kind` now. */
  at(kind: string, late: boolean): void {
    clearTimeout(this.timers.get(late));
    const timer = setTimeout(() => this.long(kind, LONG_MS / 1000, late), LONG_MS);
    unref(timer);
    this.timers.set(late, timer);
  }

  stop(): void { for (const timer of this.timers.values()) clearTimeout(timer); }

  private async run(first: boolean): Promise<void> {
    let part: LatePart | undefined;
    try { part = await this.look(first); } catch (error) { this.failed(error); } finally { clearTimeout(this.timers.get(false)); }
    if (part) this.after(part);
  }

  private after(part: LatePart): void {
    if (this.next) return;
    this.next = part;
    this.running++;
    this.late = this.late.then(async () => {
      if (this.next === part) this.next = undefined;
      try { await part(); } catch (error) { this.failed(error); } finally { if (!--this.running) this.fileClock = undefined; clearTimeout(this.timers.get(true)); }
    });
  }
}

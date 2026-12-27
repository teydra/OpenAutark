// When the change list looks through what is no table (pull.ts look): once as the sync starts and once more after a PC link
// came up, for what was saved without an event. One look runs at a time and at most one waits behind it: that one begins
// after all who asked for it, so it finds for each of them what a look of their own would have found.
// A look that stays at one kind for long says which one in the log while it still stands there – the other PCs wait for it,
// and one that never ends would leave no trace. One that fails, also in its first step, says so there and is over: the next
// one runs, and nobody who waited for it is refused.
// Owns: the order of the looks and that line. Never: what a look reads or notes (pull.ts), who waits for it (serve.ts).

import { unref } from '../basics.ts';

/** So long at one kind is said in the log. */
const LONG_MS = 60_000;

export class Looks {
  /** Ends with the last look asked for; it never rejects. */
  ready: Promise<void> = Promise.resolve();
  private queued = false;
  private timer?: ReturnType<typeof setTimeout>;
  private readonly look: () => Promise<void>;
  private readonly long: (kind: string, seconds: number) => void;
  private readonly failed: (error: unknown) => void;

  constructor(look: () => Promise<void>, long: (kind: string, seconds: number) => void, failed: (error: unknown) => void) {
    this.look = look;
    this.long = long;
    this.failed = failed;
  }

  /** The first look: what it notes at once is noted when this returns. */
  start(): void { this.queued = false; this.ready = this.run(); }

  /** One more look after the running one; whoever asks while one waits already shares that one. */
  again(): void {
    if (this.queued) return;
    this.queued = true;
    this.ready = this.ready.then(() => { this.queued = false; return this.run(); });
  }

  /** The running look is at `kind` now. */
  at(kind: string): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.long(kind, LONG_MS / 1000), LONG_MS);
    unref(this.timer);
  }

  stop(): void { clearTimeout(this.timer); }

  private async run(): Promise<void> {
    try { await this.look(); } catch (error) { this.failed(error); } finally { this.stop(); }
  }
}

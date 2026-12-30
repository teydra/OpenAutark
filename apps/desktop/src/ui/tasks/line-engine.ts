// The Tasks page's unsent line and the tasks he gave. What stands in the field belongs to this device alone and is kept on it at
// once (owner, 29.12.2026: nothing lands in Tasks before he sends it); each Give goes into this device's outbox and from there to
// the PC. While a line is being given (Line.giving) it holds still.
// The line is only what is being written now: a row no task got is an entry of its own (line-entries.ts), never glued to other
// words. Only where this device can't keep an entry do its words stand in the line.
// Owns: the rounds with the PC: first what is left there of the line both once shared (line-shared.ts), then the outbox.
// Never: routes a task, what this device keeps of the line (line-device.ts), the session wiring (line-sync.ts).

import { effect } from '@preact/signals';
import { PACE, againIn } from '../../shared/flow/again.ts';
import { UploadRefused } from '../lib/files.ts';
import { withPickedLock } from '../lib/local-file-store.ts';
import { RpcError } from '../lib/rpc.ts';
import { toastError } from '../lib/toasts.ts';
import { blank, same } from './line-base.ts';
import { deliver, source, type PendingLine } from './line-delivery.ts';
import { LineInput } from './line-input.ts';
import { claim } from './line-entries.ts';

export class LineSync extends LineInput {
  private dispose?: () => void;
  private running: Promise<void> | null = null;
  private again = false;
  private tries = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private retry: ReturnType<typeof setTimeout> | undefined;

  /** This session may have the line: what an earlier page kept is a row under the field. */
  async begin(): Promise<void> {
    await (this.started ??= this.restore());
    this.checkQueue = true;
    await this.round();
  }

  /** No observer, timer or outstanding answer can follow the shared field into another session. */
  stop(): void {
    this.stopped = true;
    this.dispose?.();
    clearTimeout(this.timer);
    clearTimeout(this.retry);
    this.storage.reset();
  }

  private async restore(): Promise<void> {
    const kept = await withPickedLock(() => this.d.box.load(this.d.legacy, () => this.stopped)).catch(() => undefined);
    if (this.stopped) return;
    if (kept) {
      if (kept.base && !this.d.localOnly) this.old = { base: kept.base, ...(kept.others ? { others: kept.others } : {}), sent: kept.sent ?? [] };
      const typed = this.field();
      if (blank(typed)) this.showKept(kept);
      else if (!blank(kept.body) && !same(kept.body, typed) && !await this.ownEntry(kept)) {
        if (this.stopped) return;
        this.underOne(kept.body);
      }
      if (this.stopped) return;
    }
    this.ready = true;
    this.dispose = effect(() => {
      void this.d.line.text.value;
      void this.d.line.choice.value;
      void this.d.line.files.value;
      void this.d.line.aside.value;
      void this.d.line.giving.value;
      this.changed();
    });
  }

  /** The link is back, or the line left on the PC changed. */
  news(): void {
    this.stale = true;
    this.next();
  }

  /** The outbox may go on. */
  next(): void {
    if (this.stopped || !this.ready) return;
    this.checkQueue = true;
    void this.round();
  }

  /** The page is looked at again: another tab may have sent or changed what this one shows. */
  seen(): void {
    if (!this.stopped && this.ready && !this.handingOff && !this.splitting) void this.follow();
  }

  private changed(): void {
    this.split();
    void this.keep();
    if (this.d.line.giving.peek()) return;
    if (blank(this.current())) this.checkQueue = true;
    if (!this.checkQueue && !this.stale) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { void this.round(); }, 0);
  }

  /** One round at a time, a call meanwhile runs one more. Never rejects. */
  protected round(): Promise<void> {
    if (this.stopped || !this.ready) return Promise.resolve();
    if (this.running) { this.again = true; return this.running; }
    clearTimeout(this.timer);
    clearTimeout(this.retry);
    this.running = (async () => {
      try {
        do { this.again = false; await this.step(); } while (this.again);
        this.tries = 0;
      } catch (error) {
        if (!this.stopped) this.failed(error);
      } finally {
        this.running = null;
        // A Give may have arrived while an upload was being refused. Do not lose its turn.
        if (this.again && this.checkQueue && !this.stopped) void this.round();
      }
    })();
    return this.running;
  }

  private async step(): Promise<void> {
    const held = () => this.stopped || this.handingOff || !!this.splitting || this.d.line.giving.peek();
    if (held()) return;
    // Before the outbox: a task taken from the PC's line goes out only once it no longer stands there, too.
    if (this.stale && this.d.open()) await this.shelf(held);
    if (held() || !this.checkQueue) return;
    this.checkQueue = false;
    await this.writing;
    if (held()) { this.checkQueue = true; return; }
    const entries = await this.d.queue.list();
    if (held()) { this.checkQueue = true; return; }
    const first = entries.find((entry) => !entry.refused && !this.writingIn.has(entry.id));
    if (!first || !this.d.open()) return;
    this.checkQueue = true;
    await this.forward(first);
    this.again = true;
  }

  private async forward(first: PendingLine): Promise<void> {
    this.d.sending?.(first.id);
    try {
      const done = await deliver(first, {
        zone: this.d.zone(), id: this.d.id, open: () => !this.stopped && this.d.open(),
        claim: async (entry) => {
          if (this.stopped || this.writingIn.has(entry.id)) return undefined;
          const now = await claim(this.d, entry);
          if (now) this.d.sending?.(now.id);
          return now;
        },
      });
      if (this.stopped || !done) return;
      await withPickedLock(async () => {
        await this.d.queue.finish(done.sent, done.left);
        await this.release(done.sent.attachments.map(source).filter((id): id is string => !!id));
        await this.d.queue.list();
      });
    } finally { if (!this.stopped) this.d.sending?.(undefined); }
  }

  private failed(error: unknown): void {
    this.checkQueue = true;
    if (error instanceof UploadRefused) { toastError(error, 'Could not upload the file'); return; }
    const code = error instanceof RpcError ? error.code : undefined;
    if (code === 'bad_request' || code === 'forbidden') return; // the same again is refused again: the next link or the next change tries
    this.retry = setTimeout(() => { void this.round(); }, againIn(++this.tries, PACE.send));
    (this.retry as { unref?: () => void }).unref?.(); // never keeps a test process alive
  }
}

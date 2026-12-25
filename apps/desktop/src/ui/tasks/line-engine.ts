// The Tasks page's unsent line is the owner's one line (T123/T124, 19.12.2026: "one shared store for text and audio", "secured
// all the time"): what stands in the field is kept on this device at once (lib/outbox.ts, taskdraft) and on the PC
// shortly after (tasks.saveDraft), where the phone's bubble has it, too. When both sides changed it, their words and
// recordings come together (shared/model/task-draft.ts mergeDraft) from the state both last agreed on; nothing is
// overwritten. While a line is being given (Line.giving) it holds still: neither read nor saved until it is gone or back.
// A person of the organisation has no PC draft: the line and outgoing tasks then stay in that person's own outbox.
// Owns: the base, unanswered saves, when to read and save, and handing Gives to their own outbox.
// Never: merges by itself or routes a task. The session wiring is in line-sync.ts.

import { batch, effect } from '@preact/signals';
import { PACE, againIn } from '../../shared/flow/again.ts';
import type { Attachment } from '../../shared/model/chat.ts';
import { DRAFT_FILES_MAX, DRAFT_TEXT_MAX, mergeDraft, type DraftBody, type DraftState, type SaveTaskDraft, type SaveTaskDraftResult, type TaskDraft } from '../../shared/model/task-draft.ts';
import { choiceAfter, choiceAfterEdit, NO_CHOICE, type PhraseChoice } from '../../shared/model/task-line.ts';
import { UploadRefused } from '../lib/files.ts';
import { withPickedLock } from '../lib/local-file-store.ts';
import { dropLocalFile, saveLocalFile } from '../lib/local-files.ts';
import type { Outbox } from '../lib/outbox.ts';
import { RpcError } from '../lib/rpc.ts';
import { pushToast, toastError } from '../lib/toasts.ts';
import { deliver, source, storable, uploaded, type PendingLine } from './line-delivery.ts';
import { DraftRetry, type KeptLine, type LineDrafts } from './line-drafts.ts';
import type { LineOutbox } from './line-outbox.ts';
import type { Line } from './page-state.ts';

type Body = DraftBody<Attachment>;
type Agreed = DraftState & { body: Body };
interface Sent { id: string; body: Body }

const EMPTY: Body = { text: '', attachments: [] };
/** Typing reaches the PC this often, not per key. */
const SAVE_MS = 600;
/** Saves without an answer that are remembered (a line that keeps losing its link). */
const SENT_MAX = 5;
const NAME_MAX = 200; // runtime/rpc/handlers/task-center.ts

const sameFiles = (a: Attachment[], b: Attachment[]): boolean => a.length === b.length && a.every((file, at) => file.fileId === b[at]!.fileId);
const same = (a: Body, b: Body): boolean => a.text === b.text && sameFiles(a.attachments, b.attachments);

export interface LineSyncDeps {
  line: Pick<Line, 'text' | 'choice' | 'files' | 'giving'>;
  read(): Promise<TaskDraft>;
  save(draft: SaveTaskDraft): Promise<SaveTaskDraftResult>;
  /** The link is there and this session has the two calls. */
  open(): boolean;
  localOnly?: boolean;
  box: LineDrafts;
  queue: LineOutbox;
  legacy?: Outbox<KeptLine>;
  id(): string;
  zone(): string | undefined;
  /** Files the PC does not have (its data was lost): they left the line. */
  gone(files: Attachment[]): void;
  /** The line is more than the PC takes: it stays on this device until it fits again (said once). */
  tooBig(what: 'words' | 'files'): void;
}

export class LineSync {
  private readonly d: LineSyncDeps;
  private base: Agreed = { store: '', rev: 0, body: EMPTY };
  private sent: Sent[] = [];
  private checkQueue = true;
  private review: PendingLine | undefined;
  private stopped = false;
  private dispose?: () => void;
  private started?: Promise<void>;
  private handingOff = false;
  private readonly copies = new Set<string>();
  /** The PC's line may be another one than `base`: read it before the next save. */
  private stale = true;
  private ready = false;
  private running: Promise<void> | null = null;
  private again = false;
  private tries = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private retry: ReturnType<typeof setTimeout> | undefined;
  private writing: Promise<void> | null = null;
  private unwritten = false;
  private readonly storage = new DraftRetry();
  /** What the PC does not take of the line as it is (tooBig was said). */
  private over: 'words' | 'files' | undefined;

  constructor(deps: LineSyncDeps) { this.d = deps; }

  /** This session may have the line: what an earlier page kept is in the field again (before anything typed since). */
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
      this.base = kept.base;
      this.sent = kept.sent;
      this.show(mergeDraft(EMPTY, this.current(), kept.body));
      if (kept.body.text === this.d.line.text.peek() && kept.dropped) {
        this.d.line.choice.value = { picked: kept.picked ?? null, dropped: new Set(kept.dropped) };
      }
    }
    this.ready = true;
    this.dispose = effect(() => {
      void this.d.line.text.value;
      void this.d.line.choice.value;
      void this.d.line.files.value;
      void this.d.line.giving.value;
      this.changed();
    });
  }

  /** The link is back, or (`event`) the PC's line changed: read it, unless this page made that change. */
  news(event?: DraftState & { save: string }): void {
    if (event && (this.sent.some((save) => save.id === event.save) || (event.store === this.base.store && event.rev <= this.base.rev))) return;
    this.stale = true;
    this.checkQueue = true;
    void this.round();
  }

  get correcting(): boolean { return !!this.review; }

  /** A direct text-only Give received a late partial answer after the next field was already in use. */
  async park(text: string, choice: PhraseChoice, failed: string[]): Promise<void> {
    const rest = failed.join('\n');
    const left = rest === text ? choice : choiceAfter(text, failed, choice, Date.now(), this.d.zone());
    try {
      await this.d.queue.put({
        id: this.d.id(), at: Date.now(), refused: true, text: rest, attachments: [], sound: { files: [] },
        picked: left.picked, dropped: [...left.dropped],
      });
      this.checkQueue = true;
    } catch {
      if (!this.stopped) pushToast({ title: 'Could not save this task', body: rest, tone: 'error' }, 0);
    }
  }

  /** Keep the bytes, then the Give, THEN clear the field. No memory-only "queued" on a full device: false says the page may
   *  give the line directly, because the link is open and the PC has its files. `id`: a direct try that got no answer had it. */
  async give(text: string, files: Attachment[], sound: PendingLine['sound'], choice = this.d.line.choice.peek(), id = this.d.id()): Promise<boolean> {
    const line = this.d.line;
    const { picked, dropped } = choice;
    if (!sound.files.length && this.review?.text === text) sound = this.review.sound;
    const entry: PendingLine = { at: Date.now(), id, text, attachments: files, picked, dropped: [...dropped], sound };
    this.handingOff = true;
    try {
      await this.started;
      await this.writing;
      const committed = await withPickedLock(async () => {
        if (this.stopped || !this.ready) return false;
        // A sibling may have removed the very same chip since staging. Recheck (and if
        // necessary restore) its bytes without letting cleanup slip in before the Give.
        const now = this.current();
        await Promise.all(now.attachments.map(source).map((key) => key && saveLocalFile(key)));
        if (this.stopped) return false;
        if (files.some((file) => !line.files.peek().includes(file))) {
          pushToast({ title: 'The files changed. Give the task again' });
          return false;
        }
        const rest = { text: now.text === text ? '' : now.text, attachments: now.attachments.filter((file) => !files.includes(file)) };
        const next = this.kept(rest, now.text === text ? NO_CHOICE : line.choice.peek());
        await this.d.queue.give(entry, this.review, this.d.box, next);
        if (this.stopped) return false;
        this.review = undefined;
        batch(() => {
          if (line.text.peek() === text) {
            line.text.value = '';
            line.choice.value = NO_CHOICE;
          }
          line.files.value = line.files.peek().filter((file) => !files.includes(file));
        });
        return true;
      });
      if (!committed || this.stopped) return true;
      await this.keep();
      if (!this.d.open()) pushToast({ title: 'Waiting for a connection' });
    } catch (error) {
      if (this.stopped) return true;
      if (this.d.open() && !files.some((file) => source(file) === file.fileId)) return false;
      toastError(error, 'Task not queued. Keep this page open and try again');
    } finally {
      this.handingOff = false;
      this.checkQueue = true;
      void this.round();
    }
    return true;
  }

  private localIds(): Set<string> {
    return new Set(this.d.line.files.peek().map(source).filter((id): id is string => !!id));
  }

  /** Before the page goes (an update): the line is on this device, or else on the PC – rejects when it is on neither. */
  async settle(): Promise<void> {
    if (!this.ready) return;
    await Promise.all([...this.localIds()].map(saveLocalFile));
    if (!this.dirty() && !this.review) return;
    await this.keep();
    if (this.storage.stored) return;
    await this.round();
    if (this.dirty() || this.review) throw new Error('The unsent task line is not saved.');
  }

  private current(): Body { return { text: this.d.line.text.peek(), attachments: this.d.line.files.peek() }; }

  private dirty(): boolean { return !same(this.current(), this.base.body); }

  private changed(): void {
    void this.keep();
    if (!this.dirty()) this.over = undefined; // as the PC has it: it fits
    if (this.d.line.giving.peek()) return;
    const empty = same(this.current(), EMPTY);
    if (empty) this.checkQueue = true;
    if (!this.checkQueue && (this.review || (!this.dirty() && !this.stale))) return;
    if (this.timer !== undefined && !this.checkQueue) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { void this.round(); }, this.checkQueue ? 0 : SAVE_MS);
  }

  /** An empty field may still owe the PC a clear, even after a crash. */
  private kept(body: Body, choice: PhraseChoice): KeptLine | undefined {
    if (same(body, EMPTY) && same(this.base.body, EMPTY) && !this.sent.length) return;
    return { key: 'line', at: Date.now(), body, base: this.base, sent: this.sent, picked: choice.picked, dropped: [...choice.dropped] };
  }

  /** Writes the line to this device: one write at a time, the newest state last. */
  private keep(): Promise<void> {
    for (const id of this.localIds()) this.copies.add(id);
    this.unwritten = true;
    this.writing ??= (async () => {
      while (this.unwritten && !this.stopped) {
        this.unwritten = false;
        await withPickedLock(async () => {
          if (this.stopped) return;
          const body = this.current();
          const choice = this.d.line.choice.peek();
          const { held, lost } = await storable(body);
          if (this.stopped || this.unwritten) return;
          if (this.review) {
            // A refused job being corrected keeps its own slot. Never merge it with an incoming PC draft.
            const next = same(body, EMPTY) ? undefined : { ...this.review, ...held, picked: choice.picked, dropped: [...choice.dropped] };
            this.review = await this.d.queue.correct(this.review, next);
          } else {
            await this.d.box.write(this.kept(held, choice));
          }
          if (lost) throw new Error('A file is only in memory.'); // told and tried again below
          this.storage.reset();
          if (!this.unwritten) await this.release(this.copies).catch(() => undefined);
        }).catch(() => { if (!this.stopped) this.storage.failed(() => void this.keep()); });
      }
      this.writing = null;
    })();
    return this.writing;
  }

  /** Releasing a queued send must not write over a shared draft typed in a different tab. */
  private async release(ids: Iterable<string>): Promise<void> {
    const current = this.localIds();
    const unused = [...ids].filter((id) => !current.has(id));
    if (!unused.length) return;
    const queued = await this.d.queue.used();
    const drafts = await this.d.box.used();
    for (const id of unused) {
      if (this.stopped || this.localIds().has(id)) continue;
      this.copies.delete(id);
      if (!queued.has(id) && !drafts.has(id)) await dropLocalFile(id);
    }
  }

  /** Reads and saves until both sides agree: one round at a time, a call meanwhile runs one more. Never rejects. */
  private round(): Promise<void> {
    if (this.stopped || !this.ready) return Promise.resolve();
    if (this.running) { this.again = true; return this.running; }
    clearTimeout(this.timer);
    clearTimeout(this.retry);
    this.timer = undefined;
    this.running = (async () => {
      try {
        do { this.again = false; await this.step(); } while (this.again);
        this.tries = 0;
      } catch (error) {
        if (!this.stopped) this.failed(error);
      } finally {
        this.running = null;
        // A Give may have arrived while a draft upload was being refused. Do not lose its turn.
        if (this.again && this.checkQueue && !this.stopped) void this.round();
      }
    })();
    return this.running;
  }

  private async step(): Promise<void> {
    const held = () => this.stopped || this.handingOff || this.d.line.giving.peek();
    if (held()) return;
    if (this.checkQueue) {
      this.checkQueue = false;
      await this.writing;
      const entries = await this.d.queue.list().catch(async (error) => {
        if (!held() && !this.review && this.d.open()) await this.draft(held);
        throw error;
      });
      if (held()) { this.checkQueue = true; return; }
      const first = entries.find((entry) => !entry.refused);
      if (first && this.d.open()) {
        this.checkQueue = true;
        const left = await deliver(first, this.d.zone(), () => !this.stopped && this.d.open());
        if (this.stopped) return;
        await withPickedLock(async () => {
          await this.d.queue.finish(first, left);
          const ids = first.attachments.map(source).filter((id): id is string => !!id);
          await this.release(ids);
        });
        this.again = true;
        return;
      }
      const refused = entries.find((entry) => entry.refused);
      if (refused && !this.review && same(this.current(), EMPTY)) {
        try {
          // Clear the last given draft on the other side first. A different incoming draft wins the field.
          if (this.d.open() && !this.d.localOnly && this.dirty()) await this.draft(held);
        } finally {
          if (!held() && same(this.current(), EMPTY)) {
            this.review = refused;
            batch(() => {
              this.d.line.text.value = refused.text;
              this.d.line.files.value = refused.attachments;
              this.d.line.choice.value = { picked: refused.picked, dropped: new Set(refused.dropped) };
            });
          }
        }
        return;
      }
    }
    if (!this.review && this.d.open()) await this.draft(held);
  }

  private async draft(held: () => boolean): Promise<void> {
    if (this.stale && !this.d.localOnly) {
      const theirs = await this.d.read();
      if (held() || !this.d.open()) return; // still stale: its end starts the next round
      this.stale = false;
      this.take(theirs);
    }
    if (!this.dirty() || !this.fits()) return;
    for (const file of this.current().attachments) {
      if (!source(file)) continue;
      const up = await uploaded(file);
      if (held() || !this.d.open()) return;
      const now = this.current().attachments;
      if (!now.includes(file)) { this.again = true; return; }
      if (up.fileId !== file.fileId) this.d.line.files.value = now.map((f) => f === file ? up : f);
    }
    if (this.d.localOnly) return;
    if (this.current().attachments.some((file) => source(file) === file.fileId)) { this.again = true; return; }
    const save: Sent = { id: this.d.id(), body: this.current() };
    this.sent = [...this.sent, save].slice(-SENT_MAX);
    await this.keep(); // the page may close before the answer
    if (this.stopped || !this.d.open()) return;
    const answer = await this.d.save({
      store: this.base.store, rev: this.base.rev, save: save.id, text: save.body.text,
      attachments: save.body.attachments.map((file) => {
        const name = (file.name ?? '').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX);
        return { fileId: file.fileId, ...(name ? { name } : {}), ...(file.durationMs === undefined ? {} : { durationMs: file.durationMs }) };
      }),
    });
    if (this.stopped) return;
    if (answer.saved) this.agreed(answer, save.body);
    else if (held()) this.stale = true;
    else this.take(answer);
    if (this.dirty()) this.again = true;
  }

  private fits(): boolean {
    const { text, attachments } = this.current();
    const over = text.length > DRAFT_TEXT_MAX ? 'words' : attachments.length > DRAFT_FILES_MAX ? 'files' : undefined;
    if (over && over !== this.over) this.d.tooBig(over);
    this.over = over;
    return !over;
  }

  private agreed(answer: DraftState & { missing?: string[] }, body: Body): void {
    const there = (file: Attachment) => !answer.missing?.includes(file.fileId);
    const lost = body.attachments.filter((file) => !there(file));
    this.base = { store: answer.store, rev: answer.rev, body: lost.length ? { ...body, attachments: body.attachments.filter(there) } : body };
    this.sent = [];
    if (lost.length) {
      const now = this.current();
      const gone = lost.filter((file) => !source(file));
      if (gone.length) {
        this.show({ ...now, attachments: now.attachments.filter((file) => there(file) || !!source(file)) });
        this.d.gone(gone);
      }
      // A new PC may lack an upload the previous one accepted. Never discard the only copy.
      if (now.attachments.some((file) => !there(file) && source(file))) {
        void this.keep();
        throw new RpcError({ code: 'unavailable', message: 'A task file has not reached this PC.' });
      }
    }
    void this.keep();
  }

  /** The PC's line as it is now, with what this side changed since both last agreed. */
  private take(theirs: TaskDraft): void {
    const own = this.sent.find((save) => save.id === theirs.save); // its answer got lost: both agreed on it after all
    const shared = own?.body ?? (theirs.store === this.base.store && theirs.rev >= this.base.rev ? this.base.body : EMPTY);
    const body: Body = { text: theirs.text, attachments: theirs.attachments };
    const merged = mergeDraft(shared, this.current(), body);
    this.base = { store: theirs.store, rev: theirs.rev, body };
    this.sent = [];
    this.show(merged);
    void this.keep();
  }

  private show(body: Body): void {
    const { text, choice, files } = this.d.line;
    const before = text.peek();
    batch(() => {
      if (body.text !== before) {
        choice.value = choiceAfterEdit(before, body.text, choice.peek(), Date.now(), this.d.zone()); // a picked time stays with its line
        text.value = body.text;
      }
      if (!sameFiles(body.attachments, files.peek())) {
        // A merge prefers the PC's chips. Keep our device-only sources on every chip still present.
        const local = new Map(files.peek().filter(source).map((file) => [file.fileId, file]));
        files.value = body.attachments.map((file) => local.get(file.fileId) ?? file);
      }
    });
  }

  private failed(error: unknown): void {
    this.checkQueue = true;
    this.stale = true; // a save may have arrived all the same
    if (error instanceof UploadRefused) { toastError(error, 'Could not upload the file'); return; }
    const code = error instanceof RpcError ? error.code : undefined;
    if (code === 'bad_request' || code === 'forbidden') return; // the same again is refused again: the next link or the next change tries
    this.retry = setTimeout(() => { void this.round(); }, againIn(++this.tries, PACE.send));
    (this.retry as { unref?: () => void }).unref?.(); // never keeps a test process alive
  }
}

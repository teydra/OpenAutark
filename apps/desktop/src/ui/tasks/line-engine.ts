// The Tasks page's unsent line is the owner's one line (T123/T124, 19.12.2026: "one shared store for text and audio", "secured
// all the time"): what stands in the field is kept on this device at once (lib/outbox.ts, taskdraft) and on the PC
// shortly after (tasks.saveDraft), where the phone's bubble has it, too. When both sides changed it, their words and
// recordings come together (shared/model/task-draft.ts mergeDraft) from the state both last agreed on; nothing is
// overwritten. While the PC is away the phone's bubble hears over the app what he deletes here, and the page what he deletes there.
// While a line is being given (Line.giving) it holds still: neither read nor saved until it is gone.
// The line is only what is being written now: a row the merge has no place for, or one no task got, is an entry of its own
// (line-entries.ts), never glued to other words. Only where this device can't keep an entry do its words stand in the line.
// A person of the organisation has no PC draft: the line and outgoing tasks then stay in that person's own outbox.
// Owns: when to read and save, the rounds with the PC, and handing Gives to their own outbox.
// Never: merges by itself or routes a task, what this device keeps of the line (line-device.ts), the session wiring (line-sync.ts).

import { batch, effect } from '@preact/signals';
import { PACE, againIn } from '../../shared/flow/again.ts';
import type { Attachment } from '../../shared/model/chat.ts';
import { DRAFT_FILES_MAX, DRAFT_TEXT_MAX, type DraftState, type TaskDraft } from '../../shared/model/task-draft.ts';
import { choiceAfterEdit, NO_CHOICE } from '../../shared/model/task-line.ts';
import { UploadRefused } from '../lib/files.ts';
import { withPickedLock } from '../lib/local-file-store.ts';
import { saveLocalFile } from '../lib/local-files.ts';
import { RpcError } from '../lib/rpc.ts';
import { pushToast, toastError } from '../lib/toasts.ts';
import { agreedId, baseFor, blank, bodyOf, carriedOver, droppedOf, EMPTY, leavingOf, mergeFrom, remember, same, sameState, toSave, uncleared, underneath, unheard, type Agreed, type Body } from './line-base.ts';
import { deliver, source, uploaded, type PendingLine } from './line-delivery.ts';
import type { Sent } from './line-drafts.ts';
import { LineOnDevice } from './line-device.ts';
import { claim, editEntry, leaveEntry, removeEntry, sendEntry, setAside } from './line-entries.ts';

/** Typing reaches the PC this often, not per key. */
const SAVE_MS = 600;
/** A field that stood empty this long is cleared, not about to be written anew (the bubble's: TodoButton.REST_MS). */
const REST_MS = 1_500;
/** Saves without an answer that are remembered (a line that keeps losing its link). */
const SENT_MAX = 5;
const NAME_MAX = 200; // runtime/rpc/handlers/task-center.ts

export class LineSync extends LineOnDevice {
  private checkQueue = true;
  /** Entries the person is writing in: they wait until he is done. */
  private readonly writingIn = new Set<string>();
  private dispose?: () => void;
  private started?: Promise<void>;
  private handingOff = false;
  /** The PC's line may be another one than `base`: read it before the next save. */
  private stale = true;
  private ready = false;
  private running: Promise<void> | null = null;
  private again = false;
  private tries = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private retry: ReturnType<typeof setTimeout> | undefined;
  /** What the PC does not take of the line as it is (tooBig was said). */
  private over: 'words' | 'files' | undefined;
  private emptied: ReturnType<typeof setTimeout> | undefined;
  private rested = false;
  /** What the bubble was last told as deleted here. */
  private passed: string | undefined;

  /** This PC knows what left its line, so a save may say that it brings words over. */
  private recalls = false;
  private splitting: Promise<void> | undefined;

  /** This session may have the line: what an earlier page kept is a row under the field. */
  async begin(): Promise<void> {
    await (this.started ??= this.restore());
    this.tell();
    this.checkQueue = true;
    await this.round();
  }

  /** No observer, timer or outstanding answer can follow the shared field into another session. */
  stop(): void {
    this.stopped = true;
    this.dispose?.();
    clearTimeout(this.timer);
    clearTimeout(this.retry);
    clearTimeout(this.emptied);
    this.storage.reset();
  }

  private async restore(): Promise<void> {
    const kept = await withPickedLock(() => this.d.box.load(this.d.legacy, () => this.stopped)).catch(() => undefined);
    if (this.stopped) return;
    if (kept) {
      this.base = kept.base;
      this.others = kept.others ?? [];
      this.sent = kept.sent;
      const typed = this.current();
      if (blank(typed)) {
        this.show(kept.body);
        const row = this.d.line.aside.peek();
        if (row && kept.dropped) this.d.line.aside.value = { ...row, at: kept.at, choice: { picked: kept.picked ?? null, dropped: new Set(kept.dropped) } };
      } else if (!blank(kept.body) && !same(kept.body, typed) && !await this.ownEntry(kept)) {
        if (this.stopped) return;
        const now = this.current();
        this.show(underneath({ ...kept.body, apart: { text: now.text, attachments: now.attachments.filter((file) => !kept.body.attachments.some((one) => one.fileId === file.fileId)) } }));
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

  /** The link is back, or (`event`) the PC's line changed: read it, unless this page made that change. */
  news(event?: DraftState & { save: string }): void {
    if (event && (this.sent.some((save) => save.id === event.save) || (event.store === this.base.store && event.rev <= this.base.rev))) return;
    this.stale = true;
    this.checkQueue = true;
    void this.round();
  }

  /** The bubble listens now, or the tasks it holds changed. */
  bubble(): void {
    if (this.stopped || !this.ready) return;
    this.tell();
    this.passed = undefined;
    this.checkQueue = true;
    void this.round();
  }

  /** He writes in the field while the row still is the line: the row becomes an entry, and the line is what he writes. */
  private split(): void {
    if (this.splitting || !this.ready || !this.d.line.aside.peek() || blank(this.field())) return;
    this.splitting = (async () => {
      await this.writing;
      try { await this.asideToEntry(); } catch {
        const row = this.d.line.aside.peek(); // this device keeps no entry: the last resort, as in join
        if (this.stopped || !row) return;
        const field = this.field();
        this.d.line.aside.value = undefined;
        this.show(underneath({ text: row.text, attachments: row.attachments, apart: field }));
      }
    })().finally(() => {
      this.splitting = undefined;
      if (this.stopped) return;
      this.tell();
      this.checkQueue = true;
      void this.keep();
      void this.round();
    });
  }

  /** He opens the page: what he left in the field stands under it now, and the field is empty. */
  opened(): void {
    if (this.stopped || !this.ready || this.handingOff || this.d.line.giving.peek()) return;
    this.putAside();
  }

  /** The person's steps on the row that still is the line. Without words and files it goes once he leaves it (doneAside). */
  editAside(text: string): void {
    const row = this.d.line.aside.peek();
    if (row) this.d.line.aside.value = { ...row, text, choice: choiceAfterEdit(row.text, text, row.choice, Date.now(), this.d.zone()) };
  }
  doneAside(): void {
    const row = this.d.line.aside.peek();
    if (row && blank(row)) this.d.line.aside.value = undefined;
  }
  removeAside(): void {
    if (!this.d.line.aside.peek()) return;
    this.d.line.aside.value = undefined;
    this.rest();
  }
  dropAsideFile(fileId: string): void {
    const row = this.d.line.aside.peek();
    if (row) this.d.line.aside.value = { ...row, attachments: row.attachments.filter((file) => file.fileId !== fileId) };
    this.doneAside();
  }
  async sendAside(sound: PendingLine['sound']): Promise<void> {
    this.handingOff = true;
    try {
      if (this.splitting) await this.splitting;
      await this.writing;
      await this.asideToEntry({ sound });
      await this.keep();
      this.tell();
    } finally {
      this.handingOff = false;
      this.checkQueue = true;
      void this.round();
    }
  }

  /** The page goes out of sight: an empty field is not about to be written anew. */
  rest(): void {
    if (this.stopped || !this.ready) return;
    this.rested = !this.current().text;
    this.passOn();
  }

  private watchEmpty(): void {
    if (!this.base.body.text || this.current().text) {
      clearTimeout(this.emptied);
      this.emptied = undefined;
      this.rested = false;
    } else if (!this.rested) this.emptied ??= setTimeout(() => { this.emptied = undefined; this.rest(); }, REST_MS);
  }

  /** While the PC is away the bubble hears from here what is deleted; otherwise the PC tells it. */
  private passOn(): void {
    if (this.stopped || !this.ready || this.handingOff || this.d.line.giving.peek()) return;
    this.watchEmpty();
    if (this.d.open()) return;
    const what = droppedOf(this.base, this.current(), this.rested);
    const now = JSON.stringify(what);
    if (!what || now === this.passed || !this.d.dropped?.(what)) return;
    this.passed = now;
    if (!what.text || this.base.cleared) return;
    this.base = { ...this.base, cleared: true };
    void this.keep();
  }

  /** The person's steps on one entry (line-entries.ts). `edit` answers the id the words have now. */
  edit(id: string, text: string): Promise<string> { return editEntry(this.d, id, text); }

  /** False: the entry is not here any more. */
  async send(id: string): Promise<boolean> {
    this.writingIn.delete(id);
    const there = await sendEntry(this.d, id);
    this.checkQueue = true;
    void this.round();
    return there;
  }

  /** A draft already under the field keeps the rest of its files and words. */
  async removeFile(id: string, fileId: string): Promise<void> {
    await withPickedLock(async () => {
      const row = await this.d.queue.get(id);
      if (!row?.refused || row.tried || this.stopped) return;
      const keep = (file: Attachment) => file.fileId !== fileId;
      const attachments = row.attachments.filter(keep);
      const files = row.sound.files.filter(keep);
      const sound = files.length === row.sound.files.length ? row.sound : { files };
      if (!row.text.trim() && !attachments.length && !files.length) await this.d.queue.change([], [id]);
      else await this.d.queue.put({ ...row, edited: true, attachments, sound });
      await this.d.queue.list();
      const gone = row.attachments.find((file) => !keep(file));
      const key = gone && source(gone);
      if (key) await this.release([key]);
    });
  }

  async remove(id: string): Promise<void> { await this.dropFiles(await removeEntry(this.d, id)); }

  /** The bubble has the same task, sent by itself: it is that one now, if `may` still says so when it goes. */
  async leave(id: string, may: () => boolean): Promise<void> {
    await this.dropFiles(await leaveEntry(this.d, id, () => !this.writingIn.has(id) && may()));
  }

  /** While he writes in an entry it does not leave; `on` false: it may. */
  hold(id: string, on: boolean): void {
    if (on) { this.writingIn.add(id); return; }
    if (!this.writingIn.delete(id) || this.stopped) return;
    this.checkQueue = true;
    void this.round();
  }

  /** Keep the bytes, then the Give, THEN clear the field. No memory-only "queued" on a full device: false says the page may
   *  give the line directly, because the link is open and the PC has its files. `id`: a direct try that got no answer had it. */
  async give(text: string, files: Attachment[], sound: PendingLine['sound'], choice = this.d.line.choice.peek(), id?: string): Promise<boolean> {
    const line = this.d.line;
    const { picked, dropped } = choice;
    this.handingOff = true;
    try {
      await this.started;
      if (this.splitting) await this.splitting;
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
        const agreed = agreedId(this.base, { text, attachments: files });
        const entry: PendingLine = { at: Date.now(), id: id ?? agreed ?? this.d.id(), text, attachments: files, picked, dropped: [...dropped], sound };
        const base: Agreed = entry.id === agreed ? { ...this.base, given: 'new' } : this.base;
        await this.d.queue.give(entry, this.d.box, this.kept(rest, now.text === text ? NO_CHOICE : line.choice.peek(), base));
        if (this.stopped) return false;
        if (sameState(this.base, base)) this.base = base; // an answer to an earlier save may have moved it on meanwhile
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
      this.tell();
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

  /** Before the page goes (an update): the line is on this device, or else on the PC – rejects when it is on neither. */
  async settle(): Promise<void> {
    if (!this.ready) return;
    if (this.splitting) await this.splitting;
    await Promise.all([...this.localIds()].map(saveLocalFile));
    if (!this.dirty()) return;
    await this.keep();
    if (this.storage.stored) return;
    await this.round();
    if (this.dirty()) throw new Error('The unsent task line is not saved.');
  }

  private changed(): void {
    this.split();
    void this.keep();
    if (!this.dirty()) this.over = undefined; // as the PC has it: it fits
    if (this.d.line.giving.peek()) return;
    this.watchEmpty();
    const empty = same(this.current(), EMPTY);
    if (empty) this.checkQueue = true;
    if (!this.checkQueue && !this.dirty() && !this.stale) return;
    if (this.timer !== undefined && !this.checkQueue) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { void this.round(); }, this.checkQueue ? 0 : SAVE_MS);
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
        this.passOn();
        // A Give may have arrived while a draft upload was being refused. Do not lose its turn.
        if (this.again && this.checkQueue && !this.stopped) void this.round();
      }
    })();
    return this.running;
  }

  private async step(): Promise<void> {
    const held = () => this.stopped || this.handingOff || !!this.splitting || this.d.line.giving.peek();
    if (held()) return;
    if (this.checkQueue) {
      this.checkQueue = false;
      await this.writing;
      if (held()) { this.checkQueue = true; return; }
      const there = this.base.given ? undefined : this.d.taken?.().find((state) => sameState(state, this.base));
      // The bubble holds the agreed line as a task: here it is as if the PC's line had been emptied.
      if (there && !await this.join(this.base, EMPTY, { ...this.base, given: 'told' }, this.sent, held)) { this.checkQueue = true; return; }
      const entries = await this.d.queue.list().catch(async (error) => {
        if (!held() && this.d.open()) await this.draft(held);
        throw error;
      });
      if (held()) { this.checkQueue = true; return; }
      const first = entries.find((entry) => !entry.refused && !this.writingIn.has(entry.id));
      if (first && this.d.open()) {
        this.checkQueue = true;
        await this.forward(first);
        this.again = true;
        return;
      }
    }
    if (this.d.open()) return this.draft(held);
    const there = this.base.given ? undefined : this.d.droppedThere?.();
    const leaving = there && sameState(there, this.base) ? leavingOf(this.base, there, this.current()) : undefined;
    // Deleted in the bubble while the PC is away: here that part goes as if the PC's line had lost it.
    if (leaving && !await this.join(leaving, EMPTY, leaving.body.text ? { ...this.base, cleared: true } : this.base, this.sent, held)) this.checkQueue = true;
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

  private async draft(held: () => boolean): Promise<void> {
    if (this.stale && !this.d.localOnly) {
      const theirs = await this.d.read();
      if (held() || !this.d.open()) return; // still stale: its end starts the next round
      this.stale = false;
      this.recalls = !!theirs.recalls;
      if (!await this.take(theirs, held)) return;
    }
    if (!this.dirty() || !this.fits()) return;
    for (const file of this.current().attachments) {
      if (!source(file)) continue;
      const up = await uploaded(file);
      if (held() || !this.d.open()) return;
      const now = this.current().attachments;
      if (!now.includes(file)) { this.again = true; return; }
      if (up.fileId !== file.fileId) this.replaceFile(file, up);
    }
    if (this.d.localOnly) return;
    if (this.current().attachments.some((file) => source(file) === file.fileId)) { this.again = true; return; }
    const save: Sent = { id: this.d.id(), body: toSave(this.base, this.current()) };
    this.sent = [...this.sent, save].slice(-SENT_MAX);
    const carried = this.recalls && carriedOver(this.base, this.others, save.body);
    await this.keep(); // the page may close before the answer
    if (this.stopped || !this.d.open()) return;
    const answer = await this.d.save({
      store: this.base.store, rev: this.base.rev, save: save.id, text: save.body.text,
      attachments: save.body.attachments.map((file) => {
        const name = (file.name ?? '').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX);
        return { fileId: file.fileId, ...(name ? { name } : {}), ...(file.durationMs === undefined ? {} : { durationMs: file.durationMs }) };
      }),
      ...(carried ? { carried } : {}),
    });
    if (this.stopped) return;
    if (answer.saved) this.agreed(answer, this.sent.find((one) => one.id === save.id) ?? save);
    else if (held()) this.stale = true;
    else if (!await this.take(answer, held)) return;
    if (this.dirty()) this.again = true;
  }

  private replaceFile(file: Attachment, up: Attachment): void {
    const { aside, files } = this.d.line;
    const row = aside.peek();
    const swap = (list: Attachment[]) => list.map((one) => one === file ? up : one);
    if (row) aside.value = { ...row, attachments: swap(row.attachments) };
    else files.value = swap(files.peek());
  }

  private fits(): boolean {
    const { text, attachments } = this.current();
    const over = text.length > DRAFT_TEXT_MAX ? 'words' : attachments.length > DRAFT_FILES_MAX ? 'files' : undefined;
    if (over && over !== this.over) this.d.tooBig(over);
    this.over = over;
    return !over;
  }

  private agreed(answer: DraftState & { missing?: string[] }, { body, said }: Sent): void {
    const there = (file: Attachment) => !answer.missing?.includes(file.fileId);
    const lost = body.attachments.filter((file) => !there(file));
    this.others = remember(this.others, this.base, answer);
    this.base = {
      store: answer.store, rev: answer.rev, body: lost.length ? { ...body, attachments: body.attachments.filter(there) } : body,
      ...(said === undefined ? {} : { said }),
    };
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

  /** The PC's line as it is now, with what this side changed since both last agreed. False: a Give came between, so it is read again. */
  private take(theirs: TaskDraft, held: () => boolean): Promise<boolean> {
    const own = this.sent.find((save) => save.id === theirs.save); // its answer got lost: both agreed on it after all
    const base: Agreed = own ? { store: theirs.store, rev: theirs.rev, body: own.body, ...(own.said === undefined ? {} : { said: own.said }) }
      : baseFor(theirs, this.base, this.others);
    const late = !own && unheard(base, theirs); // a window that did not hear the words were cleared, and may have written on to them
    const old = late && theirs.text === base.body.text; // the cleared ones themselves: they stay so until this side saved
    const next: Agreed = { ...(sameState(theirs, base) ? base : {}), ...(old ? { cleared: true } : {}), store: theirs.store, rev: theirs.rev, body: bodyOf(theirs) };
    return this.join(base, late ? uncleared(base, bodyOf(theirs)) : bodyOf(theirs), next, [], held);
  }

  /** What has no place in the merged line is kept first, then the line shown: a page that closes between the two merges again. */
  private async join(base: Agreed, theirs: Body, next: Agreed, sent: Sent[], held: () => boolean): Promise<boolean> {
    let aside: PendingLine[] = [];
    for (;;) {
      const mine = this.current();
      let merged = mergeFrom(base, mine, theirs);
      if (merged.apart || aside.length) {
        try {
          aside = await setAside(this.d, merged.apart, aside);
        } catch { merged = underneath(merged); }
        if (this.stopped) return false;
        if (held()) {
          await setAside(this.d, undefined, aside).catch(() => undefined);
          this.stale = true;
          return false;
        }
        if (!same(mine, this.current())) continue; // he wrote on meanwhile
      }
      if (next.store !== this.base.store) this.others = remember(this.others, this.base, next);
      const others = same(mine, this.base.body) && !same(merged, mine) && !blank(merged); // written on elsewhere, not here
      this.base = next;
      this.sent = sent;
      if (others) this.putAside({ text: merged.text.replace(/\r\n?/g, '\n'), attachments: merged.attachments });
      this.show(merged);
      void this.keep();
      return true;
    }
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

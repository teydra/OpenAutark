// Actions on the Tasks field and the drafts beneath it. The line of before becomes a separate entry as soon as the person
// starts a new one; giving a task keeps the bytes and the outgoing task before clearing the field.
// Owns: moving the line into the queue, and a waiting entry back into the field. Never: the rounds with the PC (line-engine.ts).

import { batch, signal } from '@preact/signals';
import type { Attachment } from '../../shared/model/chat.ts';
import { choiceAfterEdit, NO_CHOICE } from '../../shared/model/task-line.ts';
import { withPickedLock } from '../lib/local-file-store.ts';
import { saveLocalFile } from '../lib/local-files.ts';
import { pushToast, toastError } from '../lib/toasts.ts';
import { agreedId, blank, given, idOfLine } from './line-base.ts';
import { source, storable, type PendingLine } from './line-delivery.ts';
import { dropLineTakes } from './line-takes.ts';
import { LineShared } from './line-shared.ts';

export abstract class LineInput extends LineShared {
  protected checkQueue = true;
  protected started?: Promise<void>;
  protected handingOff = false;
  protected ready = false;
  protected splitting: Promise<void> | undefined;
  /** Reserve the row before preparing sound or taking the snapshot for storage. */
  readonly moving = signal(false);

  /** He writes in the field while the row still is the line: the row becomes an entry, and the line is what he writes. */
  protected split(): void {
    if (this.moving.peek() || !this.ready || !this.d.line.aside.peek() || blank(this.field())) return;
    this.moving.value = true;
    this.splitting = (async () => {
      await this.writing;
      try { await this.asideToEntry(); } catch {
        const row = this.d.line.aside.peek(); // this device keeps no entry
        if (!this.stopped && row) this.underOne({ text: row.text, attachments: row.attachments });
      }
    })().finally(() => {
      this.splitting = undefined;
      this.moving.value = false;
      if (this.stopped) return;
      this.checkQueue = true;
      void this.keep();
      void this.round();
    });
  }

  /** He opens the page: what he left in the field stands under it now, and the field is empty. What another tab did with it holds. */
  opened(): void {
    if (this.stopped || !this.ready || this.handingOff || this.d.line.giving.peek()) return;
    this.putAside();
    void this.follow();
  }

  /** The person's steps on the row that still is the line. Without words and files it goes once he leaves it (doneAside). */
  editAside(text: string): void {
    if (this.moving.peek() || this.stopped) return;
    const row = this.d.line.aside.peek();
    if (row) this.d.line.aside.value = { ...row, text, choice: choiceAfterEdit(row.text, text, row.choice, Date.now(), this.d.zone()) };
  }
  doneAside(): void {
    if (this.moving.peek() || this.stopped) return;
    const row = this.d.line.aside.peek();
    if (row && blank(row)) this.d.line.aside.value = undefined;
  }
  removeAside(): void {
    if (this.moving.peek() || this.stopped) return;
    this.d.line.aside.value = undefined;
  }
  dropAsideFile(fileId: string): void {
    if (this.moving.peek() || this.stopped) return;
    const row = this.d.line.aside.peek();
    if (row) this.d.line.aside.value = { ...row, attachments: row.attachments.filter((file) => file.fileId !== fileId) };
    this.doneAside();
  }
  async sendAside(prepare: PendingLine['sound'] | (() => Promise<PendingLine['sound']>)): Promise<boolean> {
    const row = this.d.line.aside.peek();
    if (this.stopped || !row || this.moving.peek()) return false;
    this.moving.value = true;
    let sent = false;
    const commit = async () => {
      const sound = typeof prepare === 'function' ? await prepare() : prepare;
      await this.writing;
      if (this.stopped || row !== this.d.line.aside.peek()) return;
      await this.asideToEntry({ sound });
      sent = !this.d.line.aside.peek();
      await this.keep();
    };
    try {
      const sending = commit();
      this.splitting = sending.catch(() => undefined); // a new Give or a reload waits for this row
      await sending;
      return sent;
    } finally {
      this.splitting = undefined;
      this.moving.value = false;
      this.split(); // if preparation failed while the person began a new task
      this.checkQueue = true;
      void this.round();
    }
  }

  /** A tap on a row that waits for him, or words the PC refused: they go into the field, below what is there, with their
   *  files. The PC's line becomes an entry of this device first. The entry goes only once the field is stored. */
  async recall(id: string): Promise<void> {
    if (this.stopped || !this.ready || this.moving.peek() || this.d.line.giving.peek() || !await this.take(id)) return;
    const left = this.d.line.onPc.peek();
    if (left && idOfLine(left) === id) return; // the PC has not said it is empty: the row stays, the next contact settles it
    if (this.d.line.aside.peek()) await this.asideToEntry(); // the draft below is an entry of its own now
    await this.writing;
    await withPickedLock(async () => {
      const row = await this.d.queue.get(id);
      if (!row?.refused || this.stopped || this.d.line.aside.peek()) return;
      const { text, choice, files } = this.d.line;
      const words = text.peek();
      const whole = [words, row.text].filter((part) => part.trim()).join('\n');
      const more = [...row.attachments, ...row.sound.files].filter((file, at, all) =>
        ![...files.peek(), ...all.slice(0, at)].some((one) => one.fileId === file.fileId));
      batch(() => {
        choice.value = words.trim() ? choiceAfterEdit(words, whole, choice.peek(), Date.now(), this.d.zone()) : { picked: row.picked, dropped: new Set(row.dropped) };
        text.value = whole;
        files.value = [...files.peek(), ...more];
      });
      const { held, lost } = await storable(this.field());
      await this.d.box.write(this.kept(held, this.choice()));
      if (!lost) await this.d.queue.change([], [id]); // a file only in memory: the entry stays, too
      await this.d.queue.list();
    });
  }

  /** What the PC just refused comes back into the field while that is free; else each stays a row. */
  protected async returnRows(rows: readonly PendingLine[]): Promise<void> {
    if (this.d.line.aside.peek() || !blank(this.field())) return;
    for (const { id } of rows) await this.recall(id);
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
        const agreed = agreedId(this.old, { text, attachments: files });
        const entry: PendingLine = { at: Date.now(), id: id ?? agreed ?? this.d.id(), text, attachments: files, picked, dropped: [...dropped], sound };
        const old = entry.id === agreed ? given(this.old!) : this.old;
        await this.d.queue.give(entry, this.d.box, this.kept(rest, now.text === text ? NO_CHOICE : line.choice.peek(), old));
        if (this.stopped) return false;
        this.old = old;
        batch(() => {
          if (line.text.peek() === text) {
            dropLineTakes(text); // the queue owns them now; a later delivery may find the same words in a new draft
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

  /** Before the page goes (an update): the line is on this device – rejects when it is not. */
  async settle(): Promise<void> {
    if (!this.ready) return;
    if (this.splitting) await this.splitting;
    await Promise.all([...this.localIds()].map(saveLocalFile));
    await this.keep();
    if (!this.storage.stored && (!blank(this.current()) || this.d.box.hasCopy)) throw new Error('The unsent task line is not saved.');
  }
}

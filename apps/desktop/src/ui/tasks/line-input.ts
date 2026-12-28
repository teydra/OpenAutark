// Actions on the Tasks field and the drafts beneath it. The shared line becomes a separate entry as soon as the person
// starts a new one; giving a task keeps the bytes and the outgoing task before clearing the field.
// Owns: moving the line into the queue, editing, removing and handing off entries. Never: the PC rounds (line-engine.ts).

import { batch, signal } from '@preact/signals';
import type { Attachment } from '../../shared/model/chat.ts';
import { choiceAfterEdit, NO_CHOICE } from '../../shared/model/task-line.ts';
import { withPickedLock } from '../lib/local-file-store.ts';
import { saveLocalFile } from '../lib/local-files.ts';
import { pushToast, toastError } from '../lib/toasts.ts';
import { agreedId, blank, sameState, underneath, type Agreed } from './line-base.ts';
import { source, type PendingLine } from './line-delivery.ts';
import { dropLineTakes } from './line-takes.ts';
import { LineOnDevice } from './line-device.ts';
import { editEntry, leaveEntry, removeEntry, sendEntry } from './line-entries.ts';

export abstract class LineInput extends LineOnDevice {
  protected abstract round(): Promise<void>;
  abstract rest(): void;
  protected checkQueue = true;
  /** Entries the person is writing in: they wait until he is done. */
  protected readonly writingIn = new Set<string>();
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
        const row = this.d.line.aside.peek(); // this device keeps no entry: the last resort, as in join
        if (this.stopped || !row) return;
        const field = this.field();
        this.d.line.aside.value = undefined;
        this.show(underneath({ text: row.text, attachments: row.attachments, apart: field }));
      }
    })().finally(() => {
      this.splitting = undefined;
      this.moving.value = false;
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
    if (!this.d.line.aside.peek()) return;
    this.d.line.aside.value = undefined;
    this.rest();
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
      this.tell();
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
    // Even an undo back to the PC's words must replace the older local copy before restarting.
    await this.keep();
    if (this.storage.stored) return;
    await this.round();
    if (this.dirty() || (!this.storage.stored && this.d.box.hasCopy)) throw new Error('The unsent task line is not saved.');
  }
}

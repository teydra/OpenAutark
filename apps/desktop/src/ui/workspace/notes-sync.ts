// A chat's shared notes in the pane's Notes tab, kept in step with the runtime the simple way: load
// (notes.get); save after a pause in typing and when the tab closes (notes.save replaces the whole text:
// the last write wins, also over a version someone saved meanwhile – the runtime neither refuses it nor
// keeps the older text, runtime/notes/store.ts); and when someone else changed them (the notes.updated
// event, a reconnect, the field getting focus) the newer text is loaded while nothing typed waits, so
// the line under it says "Updated by <agent>".
// Owns: that loop. Never: merges texts, sends a base version or keeps a history.

import { signal } from '@preact/signals';
import type { ChatNotes, NotesUpdated } from '../../shared/model/notes.ts';

export const SAVE_DELAY_MS = 1000;

export interface NotesState {
  loaded: boolean;
  text: string;
  version: number;
  updatedBy?: string;
  updatedAt?: number;
  /** Typed text that is not saved yet. */
  dirty: boolean;
  saving: boolean;
  error?: string;
}

export interface NotesCalls {
  get(): Promise<ChatNotes>;
  save(text: string): Promise<ChatNotes>;
  errorText(error: unknown): string;
}

/** The listener for one chat's notes.updated notices: they reach the editor with their time, other chats' do not. */
export function notesListener(sync: NotesSync, conversationId: string): (event: NotesUpdated) => void {
  return (event) => { if (event.conversationId === conversationId) sync.changed(event.version, event.updatedAt); };
}

export class NotesSync {
  readonly state = signal<NotesState>({ loaded: false, text: '', version: 0, dirty: false, saving: false });
  private timer: ReturnType<typeof setTimeout> | undefined;
  private saving: Promise<void> | undefined;
  private reads = 0; // reads started
  private landed = 0; // the newest read whose reply was applied
  private writes = 0; // local edits and finished saves: each makes a read in flight stale
  private seen: { version: number; updatedAt?: number } | undefined; // the newest notice that arrived while text waited or was saved
  private readError = false; // the shown error comes from a read, so a later read may clear it
  private readonly calls: NotesCalls;
  private readonly delay: number;

  constructor(calls: NotesCalls, delay = SAVE_DELAY_MS) {
    this.calls = calls;
    this.delay = delay;
  }

  /**
   * Loads the current notes; typed text that waits is kept (its save wins). A reply is dropped, text and
   * failure alike, when a local edit or save happened after the read started or a newer read already
   * landed – it describes a document that is gone.
   */
  async load(): Promise<void> {
    const read = ++this.reads, writes = this.writes;
    const stale = () => this.writes !== writes || read < this.landed;
    try {
      const notes = await this.calls.get();
      const now = this.state.peek();
      if (stale() || now.dirty || now.saving) return;
      this.landed = read;
      this.state.value = { loaded: true, text: notes.text, version: notes.version, updatedBy: notes.updatedBy, updatedAt: notes.updatedAt, dirty: false, saving: false, error: this.readError ? undefined : now.error };
      this.readError = false;
    } catch (error) {
      if (stale()) return;
      this.readError = true;
      this.state.value = { ...this.state.peek(), error: this.calls.errorText(error) };
    }
  }

  edit(text: string): void {
    this.writes++;
    this.state.value = { ...this.state.peek(), text, dirty: true, error: undefined };
    this.readError = false;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => { this.timer = undefined; void this.save(); }, this.delay);
  }

  /** Saves now (the tab closes, Ctrl+S, the field loses focus). */
  flush(): Promise<void> {
    if (this.timer) { clearTimeout(this.timer); this.timer = undefined; }
    return this.save();
  }

  /**
   * A write of version `version` at time `updatedAt` was announced: load it when it is not the document shown (a
   * higher version, or the same version at another time = a replaced row; without a time only the version counts).
   * While text waits or is being saved nothing changes: the newest notice is remembered and judged once the save
   * is acknowledged – the editor's own echo is then the document shown, an agent's later write is news.
   */
  changed(version: number, updatedAt?: number): void {
    const now = this.state.peek();
    if (now.dirty || now.saving) { if (!this.seen || version >= this.seen.version) this.seen = { version, updatedAt }; return; }
    if (this.isNews(version, updatedAt)) void this.load();
  }

  private isNews(version: number, updatedAt?: number): boolean {
    const shown = this.state.peek();
    return version > shown.version || (version === shown.version && updatedAt !== undefined && updatedAt !== shown.updatedAt);
  }

  private save(): Promise<void> {
    this.saving ??= this.send().finally(() => { this.saving = undefined; });
    return this.saving;
  }

  private async send(): Promise<void> {
    // One write at a time. Text typed meanwhile goes next once its typing pause is over or a flush asked
    // for it (no pending timer); with the pause still running the timer saves it. Every round sends a
    // text different from the one before, so a failing text is never tried twice by one run.
    for (;;) {
      const now = this.state.peek();
      if (!now.dirty || !now.loaded) return;
      this.state.value = { ...now, saving: true };
      let saved: ChatNotes | undefined, failure = '';
      try {
        saved = await this.calls.save(now.text);
        this.writes++;
      } catch (error) {
        failure = this.calls.errorText(error);
      }
      const after = this.state.peek(), newer = after.text !== now.text;
      this.state.value = saved
        ? { ...after, version: saved.version, updatedBy: saved.updatedBy, updatedAt: saved.updatedAt, saving: false, dirty: newer, error: undefined }
        : { ...after, saving: false, error: newer ? after.error : failure }; // a newer text is not the one that failed
      if (saved && !newer) {
        // Clean again: a notice seen meanwhile that the acknowledgement does not cover is loaded now. With newer
        // text waiting, or after a failure, it stays remembered – the next save is the last write.
        const seen = this.seen;
        this.seen = undefined;
        if (seen && this.isNews(seen.version, seen.updatedAt)) void this.load();
      }
      if (!newer || this.timer) return;
    }
  }
}

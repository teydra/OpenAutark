// One file open in the pane's file tab, in step with the disk the simple way: load (files.readPath), type, save on
// Ctrl+S (files.writePath on the stamp it was made on), and look again whether the file changed (look-again.ts: soon after
// a change, at most every 10 s while it stays the same). A change is
// followed at once while nothing typed waits; with typed text it is a notice with Reload, and a save over it is the
// person's answer. The text field folds CR LF to LF, so the file's line ends are kept here and given back on save.
// A doc with typed text outlives its tab (a tab closed or not shown keeps the draft until the app ends). B-076: a file
// of a linked PC (`device`) works the same – its calls go there, its stamps are that PC's; while that PC is offline a
// load says so in one line and the next look tries again. B-081: a path that holds nothing is the 'missing' phase with
// the similar paths (`near`, the not-found page); create() makes it an empty text a save creates, and the look goes on,
// so a file that appears there meanwhile is followed.
// 22.11.2026: readable() gives a Markdown file's read page its text – a front matter block becomes a quiet code box.
// Owns: that loop, the words under the field and readable(). Never: touches the DOM or merges texts.

import { signal } from '@preact/signals';
import type { PathEntry, PathRead, PathWritten } from '../../shared/api/methods-files.ts';

/** 'missing': nothing at the path – the not-found page (create() turns it into an empty 'text'). */
export type FilePhase = 'loading' | 'text' | 'missing' | 'binary' | 'large' | 'folder' | 'failed';

export interface FileState {
  phase: FilePhase;
  size: number;
  /** Typed text that is not saved yet. */
  dirty: boolean;
  saving: boolean;
  /** The file does not exist yet; a save creates it. */
  fresh: boolean;
  /** With phase 'missing': similar existing paths on the PC that holds the path (files.readPath `near`). */
  near?: readonly PathEntry[];
  /** The file changed on disk under typed text: the notice with Reload. */
  changed: boolean;
  /** The file changed on disk and the field followed. */
  followed: boolean;
  error?: string;
  /** Counts the texts the field must take over (a load, a followed change). */
  revision: number;
}

export interface FileCalls {
  read(path: string, since?: string): Promise<PathRead>;
  write(path: string, text: string, base?: string): Promise<PathWritten>;
  /** The runtime refused a save made on an older stamp. */
  conflict(error: unknown): boolean;
  errorText(error: unknown): string;
}

/** What a text field holds for `text`. */
const fieldText = (text: string): string => text.replace(/\r\n?/g, '\n');

/** The line ends `text` is written with: lines still as saved keep theirs (the same lines at the start and at the end; a changed line keeps its own when the count is the same), a new
 *  line takes the end of the line before it, a file with none uses LF. `ends`: the ends of `saved`, one after each line but the last. */
function lineEnds(saved: string, text: string, ends: readonly string[]): string[] {
  const old = saved.split('\n'), now = text.split('\n'), room = Math.min(old.length, now.length);
  let head = 0, tail = 0;
  while (head < room && old[head] === now[head]) head++;
  while (tail < room - head && old[old.length - 1 - tail] === now[now.length - 1 - tail]) tail++;
  const out: string[] = [];
  for (let at = 0; at < now.length - 1; at++) {
    const back = now.length - 1 - at;
    out.push((at < head || old.length === now.length ? ends[at] : back < tail ? ends[old.length - 1 - back] : undefined) ?? out[at - 1] ?? ends[0] ?? '\n');
  }
  return out;
}

export class FileDoc {
  readonly state = signal<FileState>({ phase: 'loading', size: 0, dirty: false, saving: false, fresh: false, changed: false, followed: false, revision: 0 });
  /** The text as the field holds it. Not in the signal: a keystroke redraws nothing but a changed dirty dot. */
  text = '';
  readonly path: string;
  /** The linked PC the file is on (none: this PC). */
  readonly device: string | undefined;
  private readonly calls: FileCalls;
  private saved = '';
  /** The line ends of `saved`, as the file has them. */
  private ends: string[] = [];
  /** The stamp the text was made on. */
  private base = '';
  /** The stamp last seen on disk. */
  private seen: string | undefined;
  private looking = false;
  /** The stamp last seen on disk; changes only together with the state. */
  get stamp(): string { return this.seen ?? ''; }
  /** Counts the edits: a Reload whose read crossed one keeps the newer text. */
  private typed = 0;
  /** A save was asked while one was outstanding: it follows on the stamp that one returns. */
  private again = false;
  /** Counts the saves and loads that settled: a look that started before one of them is out of date. */
  private epoch = 0;
  /** create() was asked: a missing file is an empty text, not the not-found page. */
  private making = false;

  constructor(path: string, calls: FileCalls, device?: string) {
    this.path = path;
    this.calls = calls;
    this.device = device;
  }

  private set(change: Partial<FileState>): void {
    this.state.value = { ...this.state.peek(), ...change };
  }

  private take(read: PathRead, followed: boolean): void {
    this.seen = read.stamp;
    this.epoch++;
    const revision = this.state.peek().revision + 1;
    const facts = { size: read.size, dirty: false, changed: false, followed, error: undefined, revision };
    if (read.state === 'text' || read.state === 'missing') {
      const raw = read.text ?? '';
      this.ends = raw.match(/\r\n|\r|\n/g) ?? [];
      this.text = this.saved = fieldText(raw);
      this.base = read.stamp;
      const missing = read.state === 'missing' && !this.making;
      this.set({ ...facts, phase: missing ? 'missing' : 'text', fresh: read.state === 'missing', near: missing ? read.near ?? [] : undefined });
    } else if (read.state !== 'same') {
      this.set({ ...facts, phase: read.state, fresh: false, near: undefined });
    }
  }

  /** The not-found page's Create, or an app-own file meant to be made: an empty text that Ctrl+S creates. */
  create(): void {
    this.making = true;
    const now = this.state.peek();
    if (now.phase === 'missing') this.set({ phase: 'text', near: undefined, revision: now.revision + 1 });
  }

  /** Reads the file; the draft present now is thrown away (Reload), text typed while the read is on its way is not. */
  async load(): Promise<void> {
    const typed = this.typed;
    try { const read = await this.calls.read(this.path); if (typed === this.typed) this.take(read, false); }
    catch (error) { this.set({ ...(this.state.peek().phase === 'text' ? {} : { phase: 'failed' as const }), error: this.calls.errorText(error) }); } // a Reload that fails leaves the field as it is
  }

  /** The tab shows this doc: a draft stays, anything else is read. */
  open(): Promise<void> {
    return this.state.peek().dirty ? this.poll().then(() => undefined) : this.load();
  }

  edit(text: string): void {
    this.text = text;
    this.typed++;
    const dirty = text !== this.saved;
    const now = this.state.peek();
    const dropped = !dirty && now.changed; // no draft left: the next look follows the disk again
    if (dropped) this.seen = this.base;
    if (dirty !== now.dirty || now.followed || now.error || dropped) this.set({ dirty, followed: false, error: undefined, ...(dropped ? { changed: false } : {}) });
  }

  /** Writes what was typed; a file changed meanwhile becomes the notice, and saving with the notice up overwrites. */
  async save(): Promise<void> {
    const now = this.state.peek();
    if (now.saving) { this.again = true; return; }
    if (now.phase !== 'text' || (!now.dirty && !now.fresh)) return;
    this.again = false;
    const text = this.text;
    const ends = lineEnds(this.saved, text, this.ends);
    const disk = text.split('\n').map((line, at) => line + (ends[at] ?? '')).join('');
    this.set({ saving: true, error: undefined, followed: false });
    try {
      const written = await this.calls.write(this.path, disk, now.changed ? undefined : this.base);
      this.epoch++;
      this.saved = text;
      this.ends = ends;
      this.base = this.seen = written.stamp;
      this.set({ saving: false, size: written.size, dirty: this.text !== text, fresh: false, changed: false });
      if (this.again) return this.save(); // an explicit Ctrl+S meanwhile: once more on the new stamp (nothing dirty: no write)
    } catch (error) {
      this.again = false;
      if (this.calls.conflict(error)) this.set({ saving: false, changed: true });
      else this.set({ saving: false, error: this.calls.errorText(error) });
    }
  }

  /** Looks whether the file changed on disk (one stat while it did not); true when it did (look-again.ts looks sooner then). */
  async poll(): Promise<boolean> {
    if (this.looking || this.state.peek().saving || this.state.peek().phase === 'loading') return false;
    this.looking = true;
    const epoch = this.epoch;
    try {
      const read = await this.calls.read(this.path, this.seen);
      const now = this.state.peek();
      // 'same'; or the stamp seen already and nothing else to tell (a missing path and a folder share the empty stamp; a draft and Create mode stay as they are)
      const quiet = read.stamp === this.seen && (read.state === now.phase || now.dirty || (now.fresh && now.phase === 'text'));
      if (read.state === 'same' || quiet || now.saving || epoch !== this.epoch) return false; // this look crossed a save or a newer load
      if (now.dirty) { this.seen = read.stamp; this.set({ changed: true }); }
      else this.take(read, true);
      return true;
    } catch { return false; /* the next look tries again */ } finally { this.looking = false; }
  }
}

/** The words under the field. `mod`: the save key's modifier on this system. */
export function fileStatus(state: FileState, size: string, mod = 'Ctrl+'): string {
  if (state.error) return state.error;
  if (state.saving) return 'Saving…';
  if (state.changed) return state.dirty ? `Changed on disk. ${mod}S keeps your text` : 'Changed on disk';
  if (state.dirty) return `${mod}S saves`;
  if (state.fresh) return `New file. ${mod}S creates it`;
  if (state.followed) return `Changed on disk, reloaded · ${size}`;
  return size;
}

/** A Markdown file for its read page: a leading `---` front matter block (skills, memory notes) as a yaml code box
 *  instead of a rule and a setext heading; any other text as it is. */
export function readable(text: string): string {
  const head = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
  if (!head) return text;
  const fence = '`'.repeat(Math.max(3, ...Array.from(head[1]!.matchAll(/`{3,}/g), (match) => match[0].length + 1)));
  return `${fence}yaml\n${head[1]}\n${fence}\n\n${text.slice(head[0].length)}`;
}

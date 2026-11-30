// One open file of the data folder that the app reads as a value (Einfach-Runde 2 point 10; the owner's rule: "what is
// open is checked, not trusted – every file has a last good state"). read() checks the file (TextDoc: bounded, strict
// UTF-8, one stat while it is unchanged) and then the owner's parse; a file that fails either keeps the last value that
// passed in use and names its problem once – one warn in the log and one line in STATUS.md (openFileProblems, which
// root/status.ts lists) – until it passes again. A missing file is the empty value: deleting a file is a deliberate edit.
// write() is the app's own atomic write (the data folder watcher is told, so it is no outside edit), with an optional
// guard right before the rename (the writer's compare with what it read: changedSince).
// Owns: the last good value, the list of open files' problems and these reads and writes. Never: decides what a file
// means (parse does), puts file content into a problem, polls or watches.

import type { Logger } from '../contracts.ts';
import { readText, TextDoc, type OwnWrites, type TextLimits, type TextProblem, type TextRead } from './text-doc.ts';

/** What read() gives: the value in use, the file's problem (then the value is the last good one) and the text it came from. */
export interface OpenRead<T> {
  value: T;
  problem?: string;
  /** The file's text when it passed now (absent: missing, or a problem). */
  text?: string;
}

export type Parsed<T> = { value: T } | { problem: string };

export interface OpenFileOptions<T> {
  file: string;
  /** How STATUS.md names it: its path below <data> ("connectors/mcp.json"). */
  label: string;
  limits: TextLimits;
  /** The value of a missing file, and before any read passed. */
  empty: T;
  /** Checks the text: its value, or why it is not used (one short line, no file content). */
  parse(text: string): Parsed<T>;
  /** The data folder watcher (the app's own writes are no outside edit). */
  writes?: OwnWrites;
  log?: Pick<Logger, 'warn' | 'info'>;
  /** A one-off read (a check before an edit, a test): no last good state to keep, so no log and no STATUS line. */
  oneOff?: true;
}

/** A problem of one open file, as STATUS.md lists it. */
export interface OpenProblem { label: string; problem: string; at: number }

const WORDS: Record<TextProblem, string> = { 'too-large': 'too large to read', 'not-text': 'not UTF-8 text', unreadable: 'cannot be read' };
const problems = new Map<string, OpenProblem>();
const listeners = new Set<() => void>();

/** Every open file's current problem (the one place it is held); listen() hears each change (root/status.ts rewrites). */
export const openFileProblems = {
  list: (): OpenProblem[] => [...problems.values()],
  listen(listener: () => void): () => void {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
};

/** One short line for a JSON.parse error – its position, never the snippet of the file a newer engine quotes. */
export function jsonProblem(error: unknown): string {
  const message = error instanceof Error ? error.message : '';
  const where = /line (\d+) column (\d+)/.exec(message);
  const at = /position (\d+)/.exec(message);
  const what = message.split(' in JSON')[0];
  const head = what && !what.includes('"') && what.length <= 80 ? what : 'not valid JSON';
  return `${head}${where ? ` (line ${where[1]}, column ${where[2]})` : at ? ` (at character ${at[1]})` : ''}`;
}

export class OpenFile<T> {
  readonly file: string;
  readonly label: string;
  private readonly options: OpenFileOptions<T>;
  private readonly doc: TextDoc;
  private good: T;
  private goodText?: string;
  private problem?: string;
  private seen?: TextRead;

  constructor(options: OpenFileOptions<T>) {
    this.options = options;
    this.file = options.file;
    this.label = options.label;
    this.good = options.empty;
    this.doc = new TextDoc({ file: options.file, limits: options.limits, clock: { now: () => Date.now() }, writes: options.writes });
  }

  /** The value in use now: the file's when it passes, else the last one that passed (with the problem). */
  read(): OpenRead<T> {
    const read = this.doc.safeCheck();
    if (read !== this.seen) { // TextDoc gives the same read while the file is unchanged
      this.seen = read;
      this.take(read);
    }
    if (this.problem) return { value: this.good, problem: this.problem };
    return { value: this.good, ...(this.goodText !== undefined ? { text: this.goodText } : {}) };
  }

  /** True when the file no longer holds `text` (what a writer read; undefined = missing) – read fresh, not from the cache. */
  changedSince(text: string | undefined): boolean {
    const now = readText(this.file, this.options.limits);
    return now.kind === 'missing' ? text !== undefined : now.kind !== 'ok' || now.text !== text;
  }

  /** The app's own atomic write; `guard` runs right before the rename and throws to leave the file as it is. */
  write(text: string, guard?: () => void): void {
    this.doc.write(text, guard);
    this.seen = undefined;
  }

  /** Its line in STATUS.md ends (the owner stopped); the next read looks at the file again. */
  close(): void {
    this.note(undefined, true);
    this.seen = undefined;
  }

  private take(read: TextRead): void {
    if (read.kind === 'missing') {
      this.good = this.options.empty;
      this.goodText = undefined;
      this.note(undefined);
      return;
    }
    if (read.kind === 'problem') { this.note(WORDS[read.problem]); return; }
    let parsed: Parsed<T>;
    try { parsed = this.options.parse(read.text); } catch { parsed = { problem: 'cannot be used' }; }
    if ('problem' in parsed) { this.note(parsed.problem); return; }
    this.good = parsed.value;
    this.goodText = read.text;
    this.note(undefined);
  }

  /** Sets or clears the problem; the log and STATUS.md hear it only when it comes, changes or goes. */
  private note(problem: string | undefined, quiet = false): void {
    if (problem === this.problem) return;
    this.problem = problem;
    if (this.options.oneOff) return;
    if (problem === undefined) {
      problems.delete(this.file);
      if (!quiet) this.options.log?.info('open file usable again', { file: this.label });
    } else {
      problems.set(this.file, { label: this.label, problem, at: Date.now() });
      this.options.log?.warn('open file not used, its last good state stays', { file: this.label, problem });
    }
    for (const listener of listeners) { try { listener(); } catch { /* a listener never stops a read */ } }
  }
}

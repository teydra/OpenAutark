// What went wrong so far, on disk beside the notes (My ID, joining): the counts go on after a restart, and in another process of
// this PC that takes over.
// - The new device: requests for a number that ended with a wrong proof, in a row. After the fifth, typing this number rests for
//   an hour. "In a row" is since the last completed join; one that ran out or found nobody changes nothing. Another number has a
//   count of its own.
// - The older device: requests that were declined, ran out or got wrong digits. After three it no longer rings.
// - Whether an agent's entry was wrong. From then on no agent of this PC enters, until the person has typed two digits here herself.
// - A try is written down before the proof is looked at. When that fails, nothing is tried (`wrong` says false).
// Only the process that holds the lock writes here. Owns: these counts and that mark. Never: names, digits, the number itself in plain.

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import type { Clock } from '../../contracts.ts';

export const WRONG_IN_A_ROW = 5;
export const REST_MS = 60 * 60_000;
export const MISSED = 3;
const MOST_NUMBERS = 32;

interface Row { wrong: number; rest?: number }
interface Kept { v: 1; missed: number; typed?: true; numbers: Record<string, Row> }

const nameOf = (number: string): string => createHash('sha256').update(`wf-my-id-tries|${number}`).digest('hex').slice(0, 24);
const count = (value: unknown): number => Number.isSafeInteger(value) && (value as number) > 0 ? value as number : 0;

export class Tries {
  readonly #file: string;
  readonly #clock: Clock;

  constructor(file: string, clock: Clock) {
    this.#file = file;
    this.#clock = clock;
  }

  // ---------------------------------------------------------------- the new device

  /** Until when typing this number rests; undefined: it does not. */
  rest(number: string): number | undefined {
    const name = nameOf(number);
    const rest = this.#read()?.numbers[name]?.rest;
    const now = this.#clock.now();
    if (rest === undefined || rest <= now) return undefined;
    const most = now + REST_MS;
    if (rest <= most) return rest;
    // The clock was set back: an hour from now, written down, or every look would begin a new one.
    this.#change((kept) => { const row = kept.numbers[name]; if (row) row.rest = most; });
    return most;
  }

  /** Counts one, before the proof is looked at. False: it could not be written, so it must not be looked at. */
  wrong(number: string): boolean {
    return this.#change((kept) => {
      const name = nameOf(number);
      const before = kept.numbers[name];
      const wrong = (before?.rest === undefined ? count(before?.wrong) : 0) + 1; // the hour is over: it begins again
      delete kept.numbers[name];
      const names = Object.keys(kept.numbers);
      if (names.length >= MOST_NUMBERS) delete kept.numbers[names.find((one) => kept.numbers[one]!.rest === undefined) ?? names[0]!];
      kept.numbers[name] = { wrong, ...(wrong >= WRONG_IN_A_ROW ? { rest: this.#clock.now() + REST_MS } : {}) };
    });
  }

  /** The one counted last was right. */
  right(number: string): void {
    this.#change((kept) => {
      const row = kept.numbers[nameOf(number)];
      if (row) kept.numbers[nameOf(number)] = { wrong: Math.max(0, count(row.wrong) - 1) };
    });
  }

  /** It is in: that number starts from nothing. */
  joined(number: string): void { this.#change((kept) => { delete kept.numbers[nameOf(number)]; }); }

  // ---------------------------------------------------------------- the older device

  get quiet(): boolean { return (this.#read()?.missed ?? 0) >= MISSED; }
  /** An agent's entry was wrong, or nobody can tell: the next digits are the person's own. */
  get onlyTyped(): boolean { const kept = this.#read(); return !kept || kept.typed === true; }
  /** The person typed two digits here, or what an agent entered was not wrong. */
  agentsMay(): void { this.#change((kept) => { delete kept.typed; }); }

  /** False: it could not be written down, so nothing is tried now. `agent`: it counts as wrong until `agentsMay`. */
  miss(agent = false): boolean { return this.#change((kept) => { kept.missed++; if (agent) kept.typed = true; }); }
  /** The one counted last does not count. */
  unmiss(): void { this.#change((kept) => { kept.missed = Math.max(0, kept.missed - 1); delete kept.typed; }); }
  /** Somebody came in, or the person opened the code: it rings again. */
  loud(): void { this.#change((kept) => { kept.missed = 0; }); }

  /** Undefined: there is a file and it cannot be read right now. */
  #read(): Kept | undefined {
    const kept: Kept = { v: 1, missed: 0, numbers: {} };
    let text: string;
    try { text = fs.readFileSync(this.#file, 'utf8'); } catch (error) { return (error as NodeJS.ErrnoException).code === 'ENOENT' ? kept : undefined; }
    try {
      const value = JSON.parse(text) as Partial<Kept> | null;
      kept.missed = count(value?.missed);
      if (value?.typed === true) kept.typed = true;
      for (const [name, row] of Object.entries(value?.numbers ?? {}).slice(0, MOST_NUMBERS)) kept.numbers[name] = { wrong: count(row?.wrong), ...(count(row?.rest) ? { rest: row.rest! } : {}) };
    } catch { /* not ours: it was forced to the disk before it got this name, so no power cut leaves it like that */ }
    return kept;
  }

  #change(work: (kept: Kept) => void): boolean {
    const kept = this.#read();
    if (!kept) return false;
    const before = JSON.stringify(kept);
    work(kept);
    const after = JSON.stringify(kept);
    if (after === before) return true;
    const next = `${this.#file}.${process.pid}`;
    try {
      const file = fs.openSync(next, 'w', 0o600);
      try { fs.writeSync(file, after); fs.fsyncSync(file); } finally { fs.closeSync(file); }
      fs.renameSync(next, this.#file);
      return true;
    } catch { fs.rmSync(next, { force: true }); return false; }
  }
}

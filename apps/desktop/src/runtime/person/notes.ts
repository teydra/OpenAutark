// What stands beside the signed list (My ID, 23.12.2026): how the person's devices are called, which agent pressed, who has not
// heard of a removal yet, whether the server said yes to the number, and which company's window speaks for the key. None of it
// is signed and none of it decides membership. Any process of this PC may read it; only the one that holds the lock writes.
// - A file that cannot be read or written is left alone. While this process holds the lock, what it could not write waits
//   (missed.ts), counts here as if it stood in the file, and is written later. In the other windows an unreadable file looks empty.
// - One that nobody could read for hours goes aside under one other name, and a new one begins. It is never deleted.
// It never grows past what is read again: then the agents' names go first, the oldest ones before the others, then when a device
// was heard, then names of devices. The number and who knows of a removal stay; where they alone are too much, the old file does.
// Owns: that file, and what of a stranger's words fits into it. Never: a key, a number, a decision about who is in.

import fs from 'node:fs';
import type { MyDeviceKind } from '../../shared/model/my-id.ts';
import { Missed, signedName, type Healing, type Work } from './missed.ts';

export interface Card { name: string; kind: MyDeviceKind }
export interface Kept {
  v: 1;
  /** The company whose window holds the lock; null: the first one of this PC, which has no id. */
  company?: string | null;
  /** New devices ask in that window right now, for the line in the others (notice.ts). Over at `until`, whatever became of that window. */
  asking?: { count: number; kind: MyDeviceKind | 'both'; until: number };
  /** The root whose number the server said yes to, twice. */
  number?: string;
  /** Numbers in a row that belonged to somebody else, and when the last one did. */
  taken?: { count: number; at: number };
  /** By device key. `own`: the device said it itself; another one's word never replaces that. */
  cards: Record<string, Card & { own?: true }>;
  /** By entry (line.ts entryId): the agent that did it. */
  agents: Record<string, string>;
  heard: Record<string, number>;
  /** By removal (or leaving) signed on this device: the devices that know of it. */
  knows: Record<string, string[]>;
  /** Devices that are out and have said that they heard it. */
  told: Record<string, number>;
}

const MAX_TEXT = 60;
export const MAX_ROWS = 512;
const KINDS: readonly string[] = ['pc', 'phone', 'both'];
const MAX_BYTES = 512 * 1024;
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** A name as another device wrote it: one short line of plain text, or nothing. */
export function plain(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = [...value.slice(0, 400).replace(/[\p{C}\p{Zl}\p{Zp}]/gu, ' ').replace(/\s+/g, ' ').trim()].slice(0, MAX_TEXT).join('').trim();
  return text || undefined;
}

export function cardOf(value: unknown): Card | undefined {
  if (!isRecord(value)) return undefined;
  const name = plain(value.name);
  return name && (value.kind === 'pc' || value.kind === 'phone') ? { name, kind: value.kind } : undefined;
}

const time = (at: unknown): number | undefined => typeof at === 'number' && Number.isFinite(at) ? at : undefined;
const empty = (): Kept => ({ v: 1, cards: {}, agents: {}, heard: {}, knows: {}, told: {} });
/** An object without a prototype, so no key a device names can be anything but a row. */
const rows = <T>(value: unknown, read: (row: unknown) => T | undefined): Record<string, T> => {
  const out: Record<string, T> = Object.create(null) as Record<string, T>;
  if (isRecord(value)) for (const [key, row] of Object.entries(value).slice(0, MAX_ROWS)) { const kept = read(row); if (kept !== undefined && key.length <= 100) out[key] = kept; }
  return out;
};

/** As it is written: within MAX_BYTES, or undefined. */
function fitting(kept: Kept): string | undefined {
  let text = JSON.stringify(kept);
  let over = Buffer.byteLength(text) - MAX_BYTES;
  for (const less of [kept.agents, kept.heard, kept.cards]) {
    if (over <= 0) break;
    for (const [key, row] of Object.entries(less)) {
      if (over <= 0) break;
      over -= Buffer.byteLength(JSON.stringify({ [key]: row as unknown })) - 2;
      delete less[key];
    }
    text = JSON.stringify(kept);
    over = Buffer.byteLength(text) - MAX_BYTES;
  }
  return over <= 0 ? text : undefined;
}

/** An empty row for each of these entries that has none, as far as there is room. */
export const mending = (ids: readonly string[]): Work => ({ knows }) => {
  for (const id of ids) if (!Object.hasOwn(knows, id) && Object.keys(knows).length < MAX_ROWS) knows[id] = [];
};

export class Notes {
  readonly #file: string;
  readonly #healing: Healing | undefined;
  readonly #missed: Missed;
  /** Without `healing` nothing waits: a change that cannot be written is not made. */
  constructor(file: string, healing?: Healing) {
    this.#file = file;
    this.#healing = healing;
    this.#missed = new Missed(healing, () => this.#again());
  }

  /** With what still waits to be written. */
  read(): Kept {
    const kept = this.readIfAvailable();
    if (!kept) this.#missed.blind();
    return this.#missed.on(kept ?? empty());
  }

  /** Something here does not stand in the file yet. */
  get missed(): boolean { return this.#missed.any; }

  /** This process has the lock now: from here on a change that cannot be written waits. */
  hold(): void { this.#missed.hold(); }

  /** Before the lock goes to anybody else: one last try. */
  rest(): void {
    const kept = this.#missed.held && this.#missed.any ? this.readIfAvailable() : undefined;
    if (kept) this.#put(kept);
    this.#missed.rest();
  }

  /** Looked in vain once more, without the lock. True: this file will not come back, so nobody waits for it any longer. */
  lost(): boolean { return this.#missed.failed(); }

  /** The file alone. Missing or malformed: begin again. Unreadable: keep what may still be there, including who heard a leaving. */
  readIfAvailable(): Kept | undefined {
    const kept = this.#load();
    if (kept) this.#missed.seen();
    return kept;
  }

  #load(): Kept | undefined {
    try { if (fs.statSync(this.#file).size > MAX_BYTES) return empty(); }
    catch (error) { return isRecord(error) && error.code === 'ENOENT' ? empty() : undefined; }
    let text: string;
    try { text = fs.readFileSync(this.#file, 'utf8'); } catch { return undefined; }
    try {
      const value = JSON.parse(text) as unknown;
      if (!isRecord(value) || value.v !== 1) return empty();
      const { taken, asking } = value;
      return {
        v: 1,
        ...(typeof value.company === 'string' ? { company: value.company.slice(0, 100) } : value.company === null ? { company: null } : {}),
        ...(isRecord(asking) && Number.isSafeInteger(asking.count) && (asking.count as number) > 0 && (asking.count as number) < 10 && KINDS.includes(asking.kind as string) && Number.isFinite(asking.until)
          ? { asking: { count: asking.count as number, kind: asking.kind as MyDeviceKind, until: asking.until as number } } : {}),
        ...(typeof value.number === 'string' ? { number: value.number.slice(0, 100) } : {}),
        ...(isRecord(taken) && Number.isSafeInteger(taken.count) && Number.isFinite(taken.at) ? { taken: { count: taken.count as number, at: taken.at as number } } : {}),
        cards: rows(value.cards, (row) => { const card = cardOf(row); return card && { ...card, ...(isRecord(row) && row.own === true ? { own: true as const } : {}) }; }),
        agents: rows(value.agents, plain),
        heard: rows(value.heard, time),
        told: rows(value.told, time),
        knows: rows(value.knows, (keys) => Array.isArray(keys) ? keys.filter((key): key is string => typeof key === 'string').slice(0, MAX_ROWS) : undefined),
      };
    } catch { return empty(); }
  }

  /** What stands beside an entry signed here: who has heard it, and the agent that did it. */
  signed(id: string, agent?: string): void {
    this.change((kept) => { if (!Object.hasOwn(kept.knows, id)) kept.knows[id] = []; if (agent) kept.agents[id] = agent; }, signedName(id));
  }

  /** Each of these entries has its note: where there is none it gets an empty one, nobody has heard it yet. With nothing missing nothing
   *  is written, and one more than is read again is not begun. */
  mend(ids: readonly string[]): void {
    if (ids.length) this.change(mending(ids), 'mend');
  }

  /**
   * Changes it whole or not at all. Only for the process that holds the lock. True: something is different now.
   * With a name it is not lost when the file cannot be read or written: it waits, in the place of an older one of that name. So
   * `work` can run again later, on the file as it is then, and takes along what belongs to this moment.
   */
  change(work: Work, name?: string): boolean {
    const waits = name !== undefined && this.#missed.held;
    const file = this.readIfAvailable();
    if (!file && !waits) return false;
    const as = file && JSON.stringify(file);
    const kept = this.#missed.on(file ?? empty());
    const before = JSON.stringify(kept);
    work(kept);
    const after = fitting(kept);
    if (after === undefined) return false; // no room for it, today or later
    if (file && (after === as || this.#write(after))) this.#missed.done();
    else if (waits) this.#missed.add(name, work);
    else return false;
    return after !== before;
  }

  /** What was missed, into the file as it is now. */
  #put(file: Kept): boolean {
    const as = JSON.stringify(file);
    const after = fitting(this.#missed.on(file));
    if (after !== undefined && after !== as && !this.#write(after)) return false;
    this.#missed.done();
    return true;
  }

  /** After a wait. A file that is lost by now goes aside first; where that fails too, everything stays as it is. */
  #again(): boolean {
    let file = this.readIfAvailable();
    const begins = !file && this.#missed.failed() && this.#aside();
    if (begins) file = this.readIfAvailable();
    const all = file !== undefined && this.#put(file);
    if (begins) this.#healing?.begun();
    return all;
  }

  /** One other name, so that they do not pile up. What this device knows itself comes last: a device that said before that it holds
   *  the same list did not speak of what was signed here since. */
  #aside(): boolean {
    try {
      const fresh = this.#healing!.fresh();
      fs.renameSync(this.#file, this.#file + '.unreadable');
      this.#missed.add('anew', fresh);
      return true;
    } catch { return false; }
  }

  #write(text: string): boolean {
    const next = `${this.#file}.${process.pid}`;
    try {
      fs.writeFileSync(next, text, { mode: 0o600 });
      fs.renameSync(next, this.#file);
      return true;
    } catch {
      try { fs.rmSync(next, { force: true }); } catch { /* a scanner may be holding it too */ }
      return false;
    }
  }
}

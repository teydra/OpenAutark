// The last rows of each device and the ties (also those of removed company devices). The holder of the person
// lock writes the book; every window may read it. Pictures have a folder of their own and go with their last row.
// Owns: the files beside this local profile. Never: whether somebody may hear of a company or load it.

import fs from 'node:fs';
import path from 'node:path';
import { isKey } from '../../../shared/person/index.ts';
import { writeAtomic } from '../../root/text-doc.ts';
import { digestOf, isDigest, isPicture, rowsOf, type Row } from './rows.ts';
import { finishTie, halfTie, tieOf, type Identity, type Tie } from './ties.ts';

export const MAX_TIES = 400;
const LIMIT = 32 * 1024 * 1024;

function read(file: string, limit: number): string | undefined {
  try {
    if (fs.statSync(file).size <= limit) return fs.readFileSync(file, 'utf8');
  } catch { /* missing, or try again on the next look */ }
  return undefined;
}

export class Book {
  readonly dir: string;
  readonly file: string;
  readonly rows = new Map<string, Row[]>();
  readonly ties = new Map<string, Tie>();
  readonly online = new Set<string>();
  readonly #reserved = new Set<string>();
  #me = '';
  #dirty = false;
  #seen: string | undefined;
  #made = '';

  constructor(dir: string) { this.dir = dir; this.file = dir + '.json'; }

  /** Again after another process held the lock, also from a window that only looks. */
  open(): void {
    const saved = read(this.file, LIMIT);
    if (saved === undefined && fs.existsSync(this.file)) throw new Error('Cannot read the company rows now.');
    if (this.#seen === saved) return;
    const { v, me, rows, ties, online } = JSON.parse(saved ?? '{"v":1,"me":"","rows":[],"ties":[]}') as Record<string, unknown>;
    if (v !== 1 || typeof me !== 'string' || !Array.isArray(rows) || !Array.isArray(ties)) throw new Error('Unreadable company rows.');
    this.online.clear();
    if (Array.isArray(online)) for (const key of online) if (isKey(key)) this.online.add(key);
    this.rows.clear();
    this.ties.clear();
    this.#me = me;
    for (const entry of rows) {
      if (!Array.isArray(entry) || !isKey(entry[0])) continue;
      const seen = rowsOf(entry[1]);
      if (seen) this.rows.set(entry[0], seen);
    }
    for (const raw of ties.slice(0, MAX_TIES)) {
      const tie = tieOf(raw);
      if (tie) this.ties.set(tie.byPerson, tie);
    }
    this.#seen = saved;
    this.#dirty = false;
  }

  of(me: string, from: string): Row[] { return this.#me === me ? this.rows.get(from) ?? [] : []; }

  replace(from: string, rows: Row[]): void {
    this.rows.set(from, rows);
    this.#dirty = true;
  }

  /** The writer only. Removal never drops a tie: the company may still need it to recognise an old device. */
  keep(me: string, trusted: Set<string>, online: string[] = []): void {
    // A window without lines sees the speaker's last availability, never a guess by device name.
    const active = online.filter((key) => trusted.has(key));
    if (active.length !== this.online.size || active.some((key) => !this.online.has(key))) {
      this.online.clear();
      for (const key of active) this.online.add(key);
      this.#dirty = true;
    }
    if (me !== this.#me) { this.rows.clear(); this.#me = me; this.#dirty = true; }
    for (const key of this.rows.keys()) if (!trusted.has(key)) { this.rows.delete(key); this.#dirty = true; }
    if (!this.#dirty) return;
    const saved = JSON.stringify({ v: 1, me, online: [...this.online], rows: [...this.rows], ties: [...this.ties.values()] });
    if (Buffer.byteLength(saved) > LIMIT) throw new Error('Too many company rows.');
    writeAtomic(this.file, saved);
    this.#seen = saved;
    const pictures = new Set([...this.rows.values()].flatMap((rows) => rows.map((row) => row.digest)));
    if (fs.existsSync(this.dir)) for (const name of fs.readdirSync(this.dir)) {
      if (isDigest(name) && !pictures.has(name)) fs.rmSync(path.join(this.dir, name), { force: true });
    }
    this.#dirty = false;
  }

  picture(digest: string): string | undefined {
    if (!isDigest(digest)) return undefined;
    const data = read(path.join(this.dir, digest), 48_000);
    return isPicture(data) && digestOf(data) === digest ? data : undefined;
  }

  save(digest: string, data: unknown): void {
    if (!isPicture(data) || digestOf(data) !== digest) return;
    fs.mkdirSync(this.dir, { recursive: true });
    writeAtomic(path.join(this.dir, digest), data);
  }

  /** Called only with a checked tie. No received signature can displace an earlier one. */
  add(tie: Tie): boolean {
    if (this.ties.has(tie.byPerson)) return true;
    if (!this.#room(tie)) return false;
    this.ties.set(tie.byPerson, tie);
    this.#dirty = true;
    return true;
  }

  /** Room for a tie whose place in the company is not written yet, also against ties that arrive meanwhile. The tie
   * itself comes later: without a place it would speak of a device that never got in. Undefined: the book is full. */
  reserve(tie: Tie): (() => void) | undefined {
    if (!this.#room(tie)) return undefined;
    this.#reserved.add(tie.byPerson);
    return () => { this.#reserved.delete(tie.byPerson); };
  }

  #room({ byPerson }: Tie): boolean {
    if (this.ties.has(byPerson)) return true;
    const others = [...this.#reserved].filter((one) => one !== byPerson && !this.ties.has(one));
    return this.ties.size + others.length < MAX_TIES;
  }

  /** One short signed note from each company's process to the speaker, beside the book, never in the company. */
  publish(identity: Identity & { deviceId: string }, company: string, me: string): void {
    const at = company + '.' + me + '.' + identity.deviceId;
    if (this.#made === at) return;
    const text = JSON.stringify(halfTie(identity, company, me, identity.deviceId));
    fs.mkdirSync(this.dir, { recursive: true });
    const file = path.join(this.dir, digestOf(company) + '.half');
    if (read(file, 2048) !== text) writeAtomic(file, text);
    this.#made = at;
  }

  sign(company: string, me: string, sign: (data: Uint8Array) => string): void {
    const text = read(path.join(this.dir, digestOf(company) + '.half'), 2048);
    if (!text) return;
    try {
      const half = JSON.parse(text) as Tie;
      if (half.company !== company || half.person !== me) return;
      if ([...this.ties.values()].some((tie) => tie.byDevice === half.byDevice)) return;
      const tie = finishTie(half, sign);
      if (tie) this.add(tie);
    } catch { /* the next look tries again */ }
  }
}

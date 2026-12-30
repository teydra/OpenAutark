// What the shared clipboard keeps for one person on this PC, in one file beside their My ID: the switch, and the last copies,
// encrypted with a key sealed for this Windows user or Mac. Off: the file says so and holds nothing else.
// Owns: that file. Never: a text in an error or a log.

import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import type { Seal } from '../person/seal.ts';

/** picture: `text` is a PNG or JPEG as base64. */
export interface Copy { id: string; text: string; mine: boolean; at: number; picture?: boolean }
/** deaf: the Mac's person said no to reading; it only takes what arrives until the switch is flipped. */
interface Saved { on?: false; deaf?: true; key?: string; data?: string }
interface Key { sealed: string; bytes: Buffer }

/** The newest 10, newest first; the newest 3 made here stay however many arrive from elsewhere. */
export function keepLast(list: Copy[]): Copy[] {
  const mine = new Set(list.filter((one) => one.mine).slice(0, 3));
  let room = 10 - mine.size;
  return list.filter((one) => mine.has(one) || room-- > 0);
}

export class Kept {
  readonly #file: string;
  readonly #seal: Pick<Seal, 'seal' | 'open'>;
  #key: Key | undefined;
  #last: Promise<unknown> = Promise.resolve();

  constructor(file: string, seal: Pick<Seal, 'seal' | 'open'>) { this.#file = file; this.#seal = seal; }

  /** A file that cannot be read counts as off. */
  #read(): Saved {
    try { return JSON.parse(readFileSync(this.#file, 'utf8')) as Saved; }
    catch (error) { return (error as NodeJS.ErrnoException).code === 'ENOENT' ? {} : { on: false }; }
  }

  #write(saved: Saved): void {
    const next = `${this.#file}.${process.pid}`;
    writeFileSync(next, JSON.stringify(saved), { mode: 0o600 });
    renameSync(next, this.#file);
  }

  on(): boolean { return this.#read().on !== false; }
  deaf(): boolean { return this.#read().deaf === true; }
  turn(on: boolean): void {
    if (on === this.on()) return;
    this.#key = undefined;
    this.#write(on ? {} : { on: false });
  }
  refused(): void { const saved = this.#read(); if (saved.on !== false) this.#write({ ...saved, deaf: true }); }

  async #open(sealed: string | undefined): Promise<Key> {
    if (this.#key && (!sealed || this.#key.sealed === sealed)) return this.#key;
    if (sealed) {
      try { return this.#key = { sealed, bytes: Buffer.from(await this.#seal.open(Buffer.from(sealed, 'base64')), 'base64') }; }
      catch { /* a key of another user or PC: what it held is gone */ }
    }
    const bytes = randomBytes(32);
    return this.#key = { sealed: Buffer.from(await this.#seal.seal(bytes.toString('base64'))).toString('base64'), bytes };
  }

  #entries({ data }: Saved, key: Key): Copy[] {
    if (!data) return [];
    try {
      const all = Buffer.from(data, 'base64');
      const cipher = createDecipheriv('aes-256-gcm', key.bytes, all.subarray(0, 12));
      cipher.setAuthTag(all.subarray(12, 28));
      return JSON.parse(Buffer.concat([cipher.update(all.subarray(28)), cipher.final()]).toString('utf8')) as Copy[];
    } catch { return []; }
  }

  async list(): Promise<Copy[]> {
    const saved = this.#read();
    return saved.data ? this.#entries(saved, await this.#open(saved.key)) : [];
  }

  /** One after another: two at once would each write without the other's. */
  add(copy: Copy): Promise<void> {
    const next = this.#last.then(async () => {
      if (!this.on()) return;
      const key = await this.#open(this.#read().key);
      const saved = this.#read(); // switched off meanwhile: nothing is written
      if (saved.on === false) return;
      const before = this.#entries(saved, key);
      const same = before.find((one) => one.text === copy.text);
      const all = [{ ...copy, mine: copy.mine || !!same?.mine }, ...before.filter((one) => one !== same)];
      // Only the newest picture stays: the file is rewritten at every copy and stays under 1 MB this way.
      const latest = all.find((one) => one.picture);
      const list = keepLast(all.filter((one) => !one.picture || one === latest));
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key.bytes, iv);
      const body = Buffer.concat([cipher.update(JSON.stringify(list), 'utf8'), cipher.final()]);
      this.#write({ ...saved, key: key.sealed, data: Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64') });
    });
    this.#last = next.catch(() => undefined);
    return next;
  }
}

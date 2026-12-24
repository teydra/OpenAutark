// Test PCs for the store of a person's device key: each one a root folder of its own in the temp folder, with a clock and a
// machine mark that the test sets, and a seal that hides the key without asking the system.

import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { TestContext } from 'node:test';
import type { Speaker } from '../../../src/runtime/person/index.ts';
import type { Seal } from '../../../src/runtime/person/seal.ts';
import { PersonStore } from '../../../src/runtime/person/store.ts';

const flip = (data: Uint8Array) => Buffer.from(data).map((byte) => byte ^ 0x5a);
export const seal: Seal = { id: 'test', seal: async (plain) => flip(Buffer.from(plain, 'utf8')), open: async (sealed) => Buffer.from(flip(sealed)).toString('utf8') };

export const DAY = 86_400_000;
export const BEGIN = Date.UTC(2026, 11, 24);

export class Pc {
  readonly dir: string;
  mark: string | undefined;
  seal: Seal = seal;
  day = 0;
  now = () => BEGIN + this.day * DAY;
  speaker!: Speaker;

  constructor(dir: string, mark: string | undefined) { this.dir = dir; this.mark = mark; }

  /** As Autark has it after a start: nothing is remembered but what is on the disk. */
  get store(): PersonStore {
    return new PersonStore({ dir: this.dir, person: 'legacy', seal: this.seal, clock: { now: () => this.now() }, mark: async () => this.mark });
  }
  get profiles(): string { return path.join(this.dir, '.profiles'); }
  get db(): string { return path.join(this.profiles, 'legacy.my-id.db'); }
  get me(): string { return this.store.look().me!; }
  get is(): string { return this.store.look().is; }

  async speak(options?: { anew?: boolean }): Promise<this> {
    const speaker = await this.store.speak(options);
    if (typeof speaker === 'string') throw new Error(`cannot speak: ${speaker}`);
    this.speaker = speaker;
    return this;
  }
  /** Autark ends and starts again. */
  async restart(options?: { anew?: boolean }): Promise<this> { this.speaker.release(); return this.speak(options); }
  /** Every byte this PC keeps, by file name. */
  files(): Map<string, Buffer> { return new Map(readdirSync(this.profiles).sort().map((name) => [name, readFileSync(path.join(this.profiles, name))])); }
}

/** A PC that has nothing yet and speaks. */
export async function pc(t: TestContext, name: string): Promise<Pc> {
  const dir = mkdtempSync(path.join(os.tmpdir(), `my-id-${name}-`));
  const one = new Pc(dir, `machine ${name}`);
  t.after(() => { one.speaker?.release(); rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); });
  return one.speak();
}

/** As it goes over the line. */
export const sent = <T>(value: T): T => JSON.parse(JSON.stringify(value));

/** `newer` joins through `older`, up to the list that comes back; a text: why its key gave no word. */
async function asks(newer: Pc, older: Pc): Promise<{ key: string; list: unknown } | 'removed' | 'finished'> {
  const key = await newer.speaker.newKey();
  const join = randomBytes(16).toString('base64url');
  const { root, me } = older.store.look();
  const word = newer.speaker.joinBy({ root: root!, by: me!, join });
  if (typeof word === 'string') return word;
  const entry = older.speaker.letIn({ key, join, ...word });
  assert.equal(typeof entry, 'object', `not let in: ${String(entry)}`);
  const given = older.speaker.give(key);
  assert.ok(given && 'list' in given);
  return { key, list: sent(given.list) };
}
export async function letIn(newer: Pc, older: Pc): Promise<{ key: string; list: unknown }> {
  const got = await asks(newer, older);
  assert.ok(typeof got === 'object', `no word: ${String(got)}`);
  return got;
}
export async function joins(newer: Pc, older: Pc, told?: readonly unknown[]): Promise<string> {
  const got = await asks(newer, older);
  return typeof got === 'object' ? newer.speaker.joined(got.list, told) : got;
}

/** The two connect and each says what it has for the other. */
export function meet(one: Pc, other: Pc): void {
  for (const [from, to] of [[one, other], [other, one]]) {
    const given = sent(from.speaker.give(to.me) ?? {});
    if ('list' in given) to.speaker.take(from.me, given.list);
    if ('notice' in given) to.speaker.hear(from.me, given.notice);
  }
}
/** Removes `target`; `mine` stay, and everybody it takes along was asked about. */
export function removes(by: Pc, target: string, asked: readonly string[] = [], mine: readonly string[] = []) { return by.speaker.remove(target, { asked, mine }); }

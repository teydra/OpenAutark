// What the groups of person-line.ts share: a device that speaks with a fixed key and holds a list given to it, the entries of the
// file by number, and names for keys.
// Owns: these stand-ins and the spelling of the file. Never: a case.

import { createPrivateKey, sign } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { exportPrivate, fingerprintOf, fromB64url } from '../../src/runtime/devices/keys.ts';
import type { Speaker } from '../../src/runtime/person/index.ts';
import { entryId } from '../../src/runtime/person/line.ts';
import { Notes } from '../../src/runtime/person/notes.ts';
import { PersonRecord } from '../../src/runtime/person/record.ts';
import { PersonStore } from '../../src/runtime/person/store.ts';
import type { Signer } from '../../src/shared/link/index.ts';
import type { Entries, Entry } from '../../src/shared/person/index.ts';
import { key, listOf, verify, type Key } from '../unit/person/people.ts';
import { seal } from '../unit/person/pcs.ts';

export type Guards = 'stranger' | 'locked-out' | 'cut';
/** What a phone has to get right, or a stranger comes in, a device stays outside or a line is lost. */
export interface Case { name: string; guards?: Guards }

/** The moment the cases begin: 24.12.2026, 00:00 UTC. */
export const BEGIN = Date.UTC(2026, 11, 24);
export const R = key('R');

/** The keys the file has used so far, by their public half. */
const used = new Map<string, Key>();
export function known(name: string): Key { const one = key(name); used.set(one.pub, one); return one; }
export const nameOf = (pub: string): string => used.get(pub)?.name ?? pub;
export const fpOf = (one: Key): string => fingerprintOf(fromB64url(one.pub));
export const keysOfFile = (): Record<string, { seed: string; pub: string; fp: string }> =>
  Object.fromEntries([...used.values()].map((one) => [one.name, { seed: one.seed.toString('hex'), pub: one.pub, fp: fpOf(one) }]));

/** The entries of the file, each once; a case names them by number. */
const numbers = new Map<string, number>();
const entries: Entry[] = [];
export function numberOf(entry: Entry): number {
  const id = entryId(entry);
  const have = numbers.get(id);
  if (have !== undefined) return have;
  numbers.set(id, entries.length);
  return entries.push(entry) - 1;
}
export const numbersOf = (list: Entries | readonly Entry[] | undefined): number[] => (list ?? []).map(numberOf);
export const entriesOfFile = (): Array<{ id: string; entry: Entry }> => entries.map((entry) => ({ id: entryId(entry), entry }));

const isEntry = (value: unknown): value is Entry => typeof value === 'object' && value !== null && ['open', 'add', 'remove', 'leave'].includes(String((value as { t?: unknown }).t)) && 'root' in value;
/** A message as text, with "#12" for an entry that stands in `entries` letter by letter. */
export function inShort(text: string): string {
  const short = JSON.stringify(JSON.parse(text), (_, value: unknown) => {
    if (!isEntry(value)) return value;
    let number: number | undefined;
    try { number = numbers.get(entryId(value)); } catch { /* one that is odd on purpose */ }
    return number !== undefined && JSON.stringify(entries[number]) === JSON.stringify(value) ? `#${number}` : value;
  });
  const whole = short.replace(/"#(\d+)"/g, (_, number: string) => JSON.stringify(entries[Number(number)]));
  if (whole !== text) throw new Error('a message that does not come back out of its short form');
  return short;
}

/** The entries of `whom` in a few letters, each once: who came and went is all that counts there, so no signature is needed. */
const sketches = new Map<string, number>();
export function sketchOf(entry: Entry): number {
  const names = (keys: readonly string[]): string => keys.map(nameOf).join(',');
  const said = entry.t === 'open' ? `R:${nameOf(entry.key)}`
    : entry.t === 'add' ? `${nameOf(entry.by)}+${nameOf(entry.key)}`
      : entry.t === 'leave' ? `${nameOf(entry.by)}!` : `${nameOf(entry.by)}-${names(entry.out)}/${names(entry.stay)}`;
  if (!sketches.has(said)) sketches.set(said, sketches.size);
  return sketches.get(said)!;
}
export const sketchesOfFile = (): string[] => [...sketches.keys()];

const PKCS8 = Buffer.from('302e020100300506032b657004220420', 'hex');
const secretOf = (one: Key) => createPrivateKey({ key: Buffer.concat([PKCS8, one.seed]), format: 'der', type: 'pkcs8' });
/** The other device of a line, as the handshake asks for it. */
export const selfOf = (one: Key): Signer => ({ deviceId: 'my-id', publicKey: fromB64url(one.pub), sign: (data) => sign(null, data, secretOf(one)) });

export interface Device { me: Key; store: PersonStore; speaker: Speaker; notes: Notes; end(): void }
/** A device that has been in with `list` since a day before the cases begin. */
export async function device(me: Key, list: readonly Entry[], clock: { now(): number }): Promise<Device> {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'my-id-cases-'));
  const store = new PersonStore({ dir, person: 'legacy', seal, clock });
  const root = list[0]!.root;
  const sealed = await seal.seal(exportPrivate(secretOf(me)));
  new PersonRecord(path.join(dir, '.profiles', 'legacy.my-id'), verify).change((_, write) => {
    write.key('now', { key: me.pub, sealed, seal: seal.id, root });
    write.keep(listOf(list), () => ({ seen: BEGIN - 86_400_000, before: false }));
  });
  const speaker = await store.speak();
  if (typeof speaker === 'string') throw new Error(`cannot speak: ${speaker}`);
  return { me, store, speaker, notes: new Notes(store.notes), end: () => { speaker.release(); rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } };
}

/** The file: a group in each line block and a case in each line, so a change of one case is a change of one line. */
export function lines(groups: Record<string, unknown>): string {
  const row = (value: unknown): string => JSON.stringify(value);
  const block = (value: unknown): string => {
    if (Array.isArray(value)) return value.length ? `[\n${value.map((one) => `  ${row(one)}`).join(',\n')}\n ]` : '[]';
    if (typeof value === 'object' && value !== null) return `{\n${Object.entries(value).map(([name, one]) => `  ${row(name)}: ${row(one)}`).join(',\n')}\n }`;
    return row(value);
  };
  return `{\n${Object.entries(groups).map(([name, value]) => ` ${row(name)}: ${block(value)}`).join(',\n')}\n}\n`;
}

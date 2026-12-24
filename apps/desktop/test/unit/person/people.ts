// Test helpers for a person's device list: fixed keys made from a name, the four entries signed by them, and the rule of the
// design's model (my-id/model-v5), written on its own, so the real one has something to be held against.

import { createHash, createPrivateKey, createPublicKey, sign } from 'node:crypto';
import { b64url, rawPublic, verifyEd25519 } from '../../../src/runtime/devices/keys.ts';
import {
  addText, begun, entryOk, firstText, joined, joinText, leaveText, openText, removeText, standingOf,
  type Add, type Entries, type Entry, type Leave, type Open, type Remove, type Verify,
} from '../../../src/shared/person/index.ts';

const ED_PKCS8 = Buffer.from('302e020100300506032b657004220420', 'hex');

export interface Key { name: string; seed: Buffer; pub: string; sign(text: string): string }

const made = new Map<string, Key>();
/** The test key of a name: the same one every time, and nobody's real key. */
export function key(name: string): Key {
  const have = made.get(name);
  if (have) return have;
  const seed = createHash('sha256').update(`autark person test key ${name}`).digest();
  const secret = createPrivateKey({ key: Buffer.concat([ED_PKCS8, seed]), format: 'der', type: 'pkcs8' });
  const one: Key = { name, seed, pub: b64url(rawPublic(createPublicKey(secret))), sign: (text) => b64url(sign(null, Buffer.from(text, 'utf8'), secret)) };
  made.set(name, one);
  return one;
}

export const verify: Verify = (pub, text, sig) => verifyEd25519(pub, Buffer.from(text, 'utf8'), sig);
/** A new value for each name, as every join has its own. */
export const joinOf = (name: string): string => createHash('sha256').update(`join ${name}`).digest().subarray(0, 16).toString('base64url');

export const open = (root: Key, first: Key): Open => ({ t: 'open', root: root.pub, key: first.pub, yes: root.sign(openText(root.pub, first.pub)), sig: first.sign(firstText(root.pub, first.pub)) });
export const add = (root: Key, by: Key, next: Key, join = joinOf(`${by.name} ${next.name}`)): Add => ({
  t: 'add', root: root.pub, by: by.pub, key: next.pub, join, yes: by.sign(addText(root.pub, by.pub, next.pub, join)), sig: next.sign(joinText(root.pub, by.pub, next.pub, join)),
});
export function remove(root: Key, by: Key, out: readonly Key[], stay: readonly Key[] = []): Remove {
  const outs = out.map(({ pub }) => pub).sort();
  const stays = stay.map(({ pub }) => pub).sort();
  return { t: 'remove', root: root.pub, by: by.pub, out: outs, stay: stays, sig: by.sign(removeText(root.pub, by.pub, outs, stays)) };
}
export const leave = (root: Key, by: Key): Leave => ({ t: 'leave', root: root.pub, by: by.pub, sig: by.sign(leaveText(root.pub, by.pub)) });

/**
 * One person's entries in a few letters, keys named by letters: 'R:A' (first), 'A+B' (A lets B in), 'A-B' (A removes B),
 * 'A-BC/DE' (A removes B and C while D and E stay), 'A!' (A leaves).
 */
export function said(text: string, root = key('R')): Entry[] {
  const keys = (names: string) => [...names].map(key);
  return text.trim().split(/\s+/).map((word) => {
    if (word.startsWith('R:')) return open(root, key(word[2]));
    const by = key(word[0]);
    if (word[1] === '!') return leave(root, by);
    if (word[1] === '+') return add(root, by, key(word[2]));
    const [out, stay = ''] = word.slice(2).split('/');
    return remove(root, by, keys(out), keys(stay));
  });
}

const checked = new WeakSet<Entry>();
/** Checks every entry as a device does (each one once), then joins them in the order given. */
export function listOf(entries: readonly Entry[]): Entries {
  const good = entries.map((entry) => {
    if (checked.has(entry)) return entry;
    const ok = entryOk(entry, verify);
    if (!ok) throw new Error(`a test entry does not hold: ${entry.t}`);
    checked.add(entry);
    return ok;
  });
  const first = good.find((entry): entry is Open => entry.t === 'open')!;
  return joined(begun(first), good);
}

const named = (keys: Iterable<string>): string => {
  const names = new Map([...made.values()].map(({ pub, name }) => [pub, name]));
  return [...keys].map((pub) => names.get(pub) ?? '?').sort().join('');
};
/** The names of the devices that are in. */
export const names = (list: Entries): string => named(standingOf(list).in);
export const namesOf = named;
/** Who was ever in and who is in, by name, as the committed test cases write it. */
export function standingNames(list: Entries): { ever: string[]; in: string[] } {
  const { ever, in: now } = standingOf(list);
  const each = (keys: Iterable<string>) => [...keys].map((pub) => named([pub])).sort();
  return { ever: each(ever), in: each(now) };
}

/** The model's rule, over entries that are checked: who is in. */
export function model(entries: readonly Entry[]): Set<string> {
  const adds = entries.filter((entry): entry is Add => entry.t === 'add');
  const ever = new Set(entries.filter((entry): entry is Open => entry.t === 'open').map((entry) => entry.key));
  for (let grew = true; grew;) { grew = false; for (const one of adds) if (ever.has(one.by) && !ever.has(one.key)) { ever.add(one.key); grew = true; } }
  const gone = new Set<string>();
  for (const one of entries) {
    if (one.t !== 'remove' || !ever.has(one.by)) continue;
    const walk = [...one.out];
    const seen = new Set(walk);
    while (walk.length) {
      const now = walk.pop()!;
      gone.add(now);
      for (const next of adds) if (next.by === now && !seen.has(next.key) && next.key !== one.by && !one.stay.includes(next.key)) { seen.add(next.key); walk.push(next.key); }
    }
  }
  for (const one of entries) if (one.t === 'leave') gone.add(one.by);
  return new Set([...ever].filter((pub) => !gone.has(pub)));
}

/** Every order of `items`, or `most` orders chosen by `random` when there are more. */
export function orders<T>(items: readonly T[], most: number, random: () => number): T[][] {
  const all = (rest: readonly T[]): T[][] => (rest.length < 2 ? [[...rest]] : rest.flatMap((one, i) => all([...rest.slice(0, i), ...rest.slice(i + 1)]).map((tail) => [one, ...tail])));
  if (items.length <= 5) return all(items);
  return Array.from({ length: most }, () => shuffled(items, random));
}
export function shuffled<T>(items: readonly T[], random: () => number): T[] {
  const list = [...items];
  for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; }
  return list;
}
/** Numbers from 0 to 1 that come the same way for the same seed (the model's own). */
export function randomFrom(seed: number): () => number {
  let state = seed >>> 0;
  return () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 2 ** 32; };
}

// The four entries of a person's device list (My ID, 23.12.2026), what each one signs, and the check that lets one in:
// - open:   the person R has a first device. R signs it once; its private half is gone after that;
// - add:    the device `by` lets the device `key` in. Both sign, over the person, both keys and the value of this one join,
//           so a yes from another join, another person or another device fits nowhere else;
// - remove: the device `by` says who is out and, of the devices those let in, who stays;
// - leave:  a device says that it goes itself.
// An entry holds these fields and no other. A date above all has no place in it: whoever writes the entry would choose it.
// The texts of open and of the first signature of add are the meeting server's too (services/remote-relay/src/numbers.ts);
// the phone apps have the same rules in their own language, and test/link-vectors/person-v1.json holds all of them to one result.
// Owns: these shapes, their signed texts and their check. Never: who is in (list.ts), signing, storage.

import { isKey, isSig, signedBy, type Verify } from './keys.ts';

/** `yes` is signed by R, `sig` by the first device. */
export interface Open { t: 'open'; root: string; key: string; yes: string; sig: string }
/** `yes` is signed by the device that lets in, `sig` by the one that comes in. */
export interface Add { t: 'add'; root: string; by: string; key: string; join: string; yes: string; sig: string }
/** `out` and `stay` are sorted, each key once, no key in both. */
export interface Remove { t: 'remove'; root: string; by: string; out: string[]; stay: string[]; sig: string }
export interface Leave { t: 'leave'; root: string; by: string; sig: string }
export type Entry = Open | Add | Remove | Leave;

/** `add` entries a list may have; the one that reaches it finishes this My ID (list.ts). */
export const MAX_ADDS = 200;
/** Every device a list can name. */
export const MAX_DEVICES = MAX_ADDS + 1;

/** What R signs for the first device. */
export const openText = (root: string, first: string): string => `wf-person-open-v1|${root}|${first}`;
/** What the first device signs. */
export const firstText = (root: string, first: string): string => `wf-person-first-v1|${root}|${first}`;
/** What a device signs to let the next one in. */
export const addText = (root: string, by: string, key: string, join: string): string => `wf-person-add-v1|${root}|${by}|${key}|${join}`;
/** What the device that comes in signs. */
export const joinText = (root: string, by: string, key: string, join: string): string => `wf-person-join-v1|${root}|${by}|${key}|${join}`;
export const removeText = (root: string, by: string, out: readonly string[], stay: readonly string[]): string => `wf-person-remove-v1|${root}|${by}|${out.join(',')}|${stay.join(',')}`;
export const leaveText = (root: string, by: string): string => `wf-person-leave-v1|${root}|${by}`;

/**
 * What makes an entry this entry: its content, not its signature. A signer can make any number of signatures for one text,
 * and they are all the same word.
 */
export function idOf(entry: Entry): string {
  switch (entry.t) {
    case 'open': return openText(entry.root, entry.key);
    case 'add': return addText(entry.root, entry.by, entry.key, entry.join);
    case 'remove': return removeText(entry.root, entry.by, entry.out, entry.stay);
    case 'leave': return leaveText(entry.root, entry.by);
  }
}

/** The value of a join: 16 random bytes at least (22 characters), or it could come twice. The server takes shorter ones too. */
const JOIN = /^[A-Za-z0-9_-]{22,64}$/;
export const isJoin = (value: unknown): value is string => typeof value === 'string' && JOIN.test(value);

/** Whether `value` has exactly these fields. */
const only = (value: object, names: readonly string[]): boolean => Object.keys(value).length === names.length && names.every((name) => Object.hasOwn(value, name));

/** Sorted by character code, each key once: one removal has one text. */
function isKeys(value: unknown): value is string[] {
  return Array.isArray(value) && value.length <= MAX_DEVICES && value.every((key, i) => isKey(key) && (i === 0 || value[i - 1] < key));
}

const FIELDS = {
  open: ['t', 'root', 'key', 'yes', 'sig'],
  add: ['t', 'root', 'by', 'key', 'join', 'yes', 'sig'],
  remove: ['t', 'root', 'by', 'out', 'stay', 'sig'],
  leave: ['t', 'root', 'by', 'sig'],
} as const;

/** The entry in `value` by its shape alone, as a clean copy; its signatures are not checked yet. */
export function entryIn(value: unknown): Entry | undefined {
  const e = value as Record<string, unknown> | null;
  if (!e || typeof e !== 'object' || Array.isArray(e) || typeof e.t !== 'string' || !Object.hasOwn(FIELDS, e.t)) return undefined;
  const t = e.t as Entry['t'];
  const { root, key, by, yes, sig, join, out, stay } = e;
  if (!only(e, FIELDS[t]) || !isKey(root) || !isSig(sig)) return undefined;
  if (t === 'open') return isKey(key) && key !== root && isSig(yes) ? { t, root, key, yes, sig } : undefined;
  if (!isKey(by) || by === root) return undefined; // R is no device
  if (t === 'leave') return { t, root, by, sig };
  if (t === 'add') return isKey(key) && key !== root && key !== by && isJoin(join) && isSig(yes) ? { t, root, by, key, join, yes, sig } : undefined;
  if (!isKeys(out) || !isKeys(stay) || !out.length || out.length + stay.length > MAX_DEVICES) return undefined;
  const named = new Set([...out, ...stay]);
  if (named.size !== out.length + stay.length || named.has(by)) return undefined; // to go oneself is `leave`
  return { t, root, by, out: [...out], stay: [...stay], sig };
}

/** Whether everybody who has to sign `entry` did. */
export function signaturesOk(entry: Entry, verify: Verify): boolean {
  const { root } = entry;
  switch (entry.t) {
    case 'open': return signedBy(verify, root, openText(root, entry.key), entry.yes) && signedBy(verify, entry.key, firstText(root, entry.key), entry.sig);
    case 'add': return signedBy(verify, entry.by, addText(root, entry.by, entry.key, entry.join), entry.yes)
      && signedBy(verify, entry.key, joinText(root, entry.by, entry.key, entry.join), entry.sig);
    case 'remove': return signedBy(verify, entry.by, removeText(root, entry.by, entry.out, entry.stay), entry.sig);
    case 'leave': return signedBy(verify, entry.by, leaveText(root, entry.by), entry.sig);
  }
}

/** The entry when it is well-formed and signed by all who must; else undefined. Whether its signer was ever in is list.ts's. */
export function entryOk(value: unknown, verify: Verify): Entry | undefined {
  const entry = entryIn(value);
  return entry && signaturesOk(entry, verify) ? entry : undefined;
}

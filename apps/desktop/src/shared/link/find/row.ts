// Whether a device that knocked with `meet` may be taken from the `rows` it shows (28.12.2026): never more than admitByRow
// (runtime/company/trust.ts) and the rules of the My ID list allow. The first of the rows says which of three it is:
//   { device … }   rows of a company list, each signed by the device before it, the first by one the reader has
//   { t … }        `add` entries of the reader's own My ID list
//   { me … }       a friend: the note a device of the reader signed, then the friend's chain from `open` to the sender
// A sender can't know which of its signers the reader has already, so it may send more than needed: company rows count from the
// last one that a live device of the reader's list signed; those before it must be well formed and signed, nothing more.
// All or nothing: one wrong row, and nothing is taken. The reason is for people and tests; only yes or no must be alike everywhere.
// Bytes: test/link-vectors/row-v1.json.
// Owns: the rule over a list given to it. Never: storing, the time in which rows are read, or a list from a link (runtime/company).

import { rowOk, type SignedRow } from '../../company/index.ts';
import { entryOk, type Entry } from '../../person/entries.ts';
import type { Verify } from '../../person/keys.ts';
import { joined, standingOf, type Entries } from '../../person/list.ts';
import { noteHolds, personChainHolds } from '../typed/proof.ts';
import { isObject, type FriendNote } from './messages.ts';

export const MAX_ROWS = 20;

export interface ListUser { n: number; ref: string; kind: 'human' | 'ai'; role: 'ceo' | 'member'; status: 'active' | 'archived' | 'removed' }
export interface ListDevice { user: number; key: string; ref: string; removed?: true }
/** A company list as its reader holds it. `me`: the reader's own user; `out`: keys taken out by a signed removal. */
export interface CompanyList { me: number; users: ListUser[]; devices: ListDevice[]; out: string[] }

export type RowNo =
  | 'rows' // none, more than 20, one badly formed or not signed by its `by`
  | 'signer' // signed by nobody who is live in the list
  | 'self' // signed by the device it is about
  | 'kind' // neither a PC nor a phone
  | 'out' // its key was taken out
  | 'known' // its key or id is in the list already, also as removed
  | 'role' // names a CEO, but no CEO's device signed
  | 'person' // the signer may not bring a device of this person
  | 'key' // the last one is about another device than the one that knocked
  | 'note' // the note is not between these two, or not signed by a live device of the reader
  | 'list'; // the My ID entries do not lead to the device, or the list is finished

export type CompanyRead = { rows: SignedRow[] } | { no: RowNo };

/** Company rows shown by the device with `key`: the ones to store, in this order, or why not. */
export async function readCompanyRows(rows: readonly unknown[], key: string, list: CompanyList): Promise<CompanyRead> {
  if (!rows.length || rows.length > MAX_ROWS) return { no: 'rows' };
  const read = await Promise.all(rows.map((row) => rowOk(row)));
  if (!read.every((row) => row !== undefined)) return { no: 'rows' };
  const signed = read as SignedRow[];
  const users = [...list.users];
  const devices = [...list.devices];
  const signerOf = (by: string) => (list.out.includes(by) ? undefined : devices.find((device) => device.key === by && !device.removed));
  const from = signed.findLastIndex((row) => signerOf(row.by) !== undefined);
  if (from < 0) return { no: 'signer' };
  for (const { device, user, by } of signed.slice(from)) {
    if (by === device.key) return { no: 'self' };
    const signer = users.find((one) => one.n === signerOf(by)?.user);
    if (!signer) return { no: 'signer' };
    if (device.kind !== 'pc' && device.kind !== 'phone') return { no: 'kind' };
    if (list.out.includes(device.key)) return { no: 'out' };
    if (devices.some((one) => one.key === device.key || one.ref === device.ref)) return { no: 'known' };
    if (user?.role === 'ceo' && !isCeo(signer)) return { no: 'role' };
    // A person goes by its record; by the number alone only when the row names no person.
    const held = users.find((one) => (user ? one.ref === user.ref : one.n === device.user));
    const person: ListUser | undefined = held ?? (user && { n: Math.max(...users.map((one) => one.n)) + 1, ref: user.ref, kind: user.kind, role: user.role, status: 'active' });
    if (!person || !mayBring(signer, person, list.me, devices)) return { no: 'person' };
    if (!held) users.push(person);
    devices.push({ user: person.n, key: device.key, ref: device.ref });
  }
  return signed.at(-1)!.device.key === key ? { rows: signed.slice(from) } : { no: 'key' };
}

const isCeo = (user: ListUser): boolean => user.role === 'ceo' && user.status !== 'removed';
/** runtime/company/rules.ts mayPlace: one's own; a CEO everybody's but the reader's own when that is a CEO too; a member the first device of a new person. */
function mayBring(signer: ListUser, person: ListUser, me: number, devices: readonly ListDevice[]): boolean {
  if (person.n === signer.n) return true;
  if (isCeo(signer)) return !(isCeo(person) && person.n === me);
  return person.kind === 'human' && person.status === 'active' && !isCeo(person) && !devices.some((device) => device.user === person.n);
}

/** `add` entries of the reader's own list `held`, shown by the device with `key`: the longer list to store, or why not. */
export function readOwnRows(rows: readonly unknown[], key: string, held: Entries, verify: Verify): { list: Entries } | { no: RowNo } {
  const given = rows.map((row) => entryOk(row, verify));
  if (!given.length || given.length > MAX_ROWS || !given.every((entry) => entry?.t === 'add')) return { no: 'rows' };
  if (standingOf(held).ever.has(key)) return { no: 'known' };
  const list = joined(held, given as Entry[]);
  const standing = standingOf(list);
  if (!given.every((entry) => entry!.root === standing.root && standing.ever.has(entry!.by))) return { no: 'list' };
  return !standing.finished && standing.in.has(key) ? { list } : { no: 'list' };
}

/** A friend's note and chain, shown by the device with `key` to the person whose own list is `held`: the friend's R, or why not. */
export function readFriendRows(rows: readonly unknown[], key: string, held: Entries, verify: Verify): { friend: string } | { no: RowNo } {
  const [note, ...chain] = rows;
  if (rows.length < 2 || rows.length > MAX_ROWS || !isObject(note) || !isObject(chain[0])) return { no: 'rows' };
  const mine = standingOf(held);
  const { them, by } = note as unknown as FriendNote;
  if (mine.finished || !mine.in.has(by) || !noteHolds(note as unknown as FriendNote, mine.root, them, by, verify)) return { no: 'note' };
  return personChainHolds(chain, them, key, verify) ? { friend: them } : { no: 'list' };
}

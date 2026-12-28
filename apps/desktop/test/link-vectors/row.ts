// Rows a device shows with its first knock, and whether the reader takes it (28.12.2026). `node test/link-vectors/row.ts` writes
// row-v1.json, read by test/unit/link/row.test.ts and by the apps for Android and iPhone.
// - keys     the Ed25519 keys by name: seed (hex) and public key (base64url)
// - company  `list` the reader's list (`me`: the reader's own user, `out`: keys taken out); then the cases: `key` that of the device
//            that knocked, `rows` what it shows, and either `takes`, the keys that are stored, in this order, or `no`, the reason
// - own      My ID: `held` the reader's list, the cases with `in`, the devices that are in afterwards
// - friend   `held` as in `own`; `friend` is the R that is taken
// Only yes or no has to be alike everywhere; the reasons help to find a mistake.
// Owns: the inputs and how they are run. Never: changes the code it runs.

import { hex } from '../../src/shared/bytes.ts';
import { rowText, type RowBody, type SignedRow } from '../../src/shared/company/index.ts';
import type { FriendNote } from '../../src/shared/link/find/messages.ts';
import { readCompanyRows, readFriendRows, readOwnRows, type CompanyList, type RowNo } from '../../src/shared/link/find/row.ts';
import { friendText } from '../../src/shared/link/typed/proof.ts';
import type { Entry } from '../../src/shared/person/entries.ts';
import { standingOf } from '../../src/shared/person/list.ts';
import { add, key, listOf, open, remove, verify, type Key } from '../unit/person/people.ts';
import { bytes, vectorFile } from './fixed.ts';

const must = (holds: boolean, what: string): void => { if (!holds) throw new Error(`the case is not what it says: ${what}`); };
const AT = 1_798_500_000_000;
type Case = [why: string, knocks: string, rows: unknown[], no?: RowNo];

// ------------------------------------------------------------------ company

/** Users 1 and 2 lead, 3 and 4 are members, 4 has no device yet; 5 is not in the list. */
const USERS = { boss: 1, second: 2, member: 3, waiting: 4, fresh: 5 } as const;
type Who = keyof typeof USERS;
const isLead = (who: Who): boolean => who === 'boss' || who === 'second';
const refOf = (name: string): string => `dev_${hex(bytes(`row ${name}`, 8))}`;

export const signRow = (by: Key, body: RowBody): SignedRow => ({ ...body, by: by.pub, sig: by.sign(rowText(body, by.pub)) });
/** The row of the device `name` for the person `who`, signed by the device `by`. */
function row(by: string, name: string, who: Who, change: { kind?: 'web'; ref?: string; role?: 'ceo'; noUser?: true } = {}): SignedRow {
  const device = { n: 40, user: USERS[who], kind: change.kind ?? 'phone' as const, name, key: key(name).pub, ref: change.ref ?? refOf(name), addedAt: AT };
  const user = { n: USERS[who], kind: 'human' as const, name: who, role: change.role ?? (isLead(who) ? 'ceo' as const : 'member' as const), ref: `person_${who}` };
  return signRow(key(by), { device, ...(change.noUser ? {} : { user }) });
}

const held = (name: string, who: Who, removed?: true) => ({ user: USERS[who], key: key(name).pub, ref: refOf(name), ...(removed ? { removed } : {}) });
const LIST: CompanyList = {
  me: USERS.boss,
  users: (['boss', 'second', 'member', 'waiting'] as const).map((who) => ({ n: USERS[who], ref: `person_${who}`, kind: 'human', role: isLead(who) ? 'ceo' : 'member', status: 'active' })),
  devices: [held('boss pc', 'boss'), held('boss laptop', 'boss'), held('second pc', 'second'), held('member pc', 'member'), held('old phone', 'boss', true), held('lost phone', 'boss')],
  out: [key('lost phone').pub, key('stolen').pub],
};
const spoiled = (one: SignedRow): SignedRow => ({ ...one, device: { ...one.device, name: 'another name' } });

const COMPANY: Case[] = [
  ['one row, signed by a device of the same person', 'new phone', [row('boss laptop', 'new phone', 'boss')]],
  ['the row names no person: the number in it counts', 'new phone', [row('boss pc', 'new phone', 'boss', { noUser: true })]],
  ['a member brings a device of their own', 'new phone', [row('member pc', 'new phone', 'member')]],
  ['a member brings the first device of a new person', 'new phone', [row('member pc', 'new phone', 'fresh')]],
  ['a member brings the first device of a person who is listed and has none', 'new phone', [row('member pc', 'new phone', 'waiting')]],
  ['a leader brings a second device of a member', 'new phone', [row('second pc', 'new phone', 'member')]],
  ['a leader brings a new leader', 'new phone', [row('boss pc', 'new phone', 'fresh', { role: 'ceo' })]],
  ['three rows, each signed by the device before it', 'third', [row('boss pc', 'new phone', 'boss'), row('new phone', 'tablet', 'boss'), row('tablet', 'third', 'boss')]],
  ['the first row is about a device the reader has: only what comes after it is stored', 'new phone', [row('boss pc', 'boss laptop', 'boss'), row('boss laptop', 'new phone', 'boss')]],
  ['the first signer is unknown, a later one is known', 'new phone', [row('stranger', 'boss laptop', 'boss'), row('boss laptop', 'new phone', 'boss')]],
  ['two rows signed by devices of the list: only the last is looked at', 'tablet', [row('member pc', 'new phone', 'fresh'), row('member pc', 'tablet', 'fresh')]],
  ['no row', 'new phone', [], 'rows'],
  ['21 rows', 'new phone', Array.from({ length: 21 }, () => row('boss pc', 'new phone', 'boss')), 'rows'],
  ['changed after it was signed', 'new phone', [spoiled(row('boss pc', 'new phone', 'boss'))], 'rows'],
  ['a wrong row before the ones that count', 'new phone', [spoiled(row('boss pc', 'boss laptop', 'boss')), row('boss laptop', 'new phone', 'boss')], 'rows'],
  ['signed by a device nobody knows', 'new phone', [row('stranger', 'new phone', 'boss')], 'signer'],
  ['signed by a removed device', 'new phone', [row('old phone', 'new phone', 'boss')], 'signer'],
  ['signed by a device that was taken out', 'new phone', [row('lost phone', 'new phone', 'boss')], 'signer'],
  ['a row in the middle is missing', 'third', [row('boss pc', 'new phone', 'boss'), row('tablet', 'third', 'boss')], 'signer'],
  ['signed by the device itself', 'new phone', [row('boss pc', 'tablet', 'boss'), row('new phone', 'new phone', 'boss')], 'self'],
  ['a browser', 'new phone', [row('boss pc', 'new phone', 'boss', { kind: 'web' })], 'kind'],
  ['the device was taken out', 'stolen', [row('boss pc', 'stolen', 'boss')], 'out'],
  ['the device is in the list', 'boss laptop', [row('boss pc', 'boss laptop', 'boss')], 'known'],
  ['the device is in the list as removed', 'old phone', [row('boss pc', 'old phone', 'boss')], 'known'],
  ['a new key with the id of a device in the list', 'new phone', [row('boss pc', 'new phone', 'boss', { ref: refOf('member pc') })], 'known'],
  ['a member brings a new leader', 'new phone', [row('member pc', 'new phone', 'fresh', { role: 'ceo' })], 'role'],
  ['a member brings a device of a leader', 'new phone', [row('member pc', 'new phone', 'boss', { noUser: true })], 'person'],
  ['a leader brings a device of the reader, who leads too', 'new phone', [row('second pc', 'new phone', 'boss')], 'person'],
  ['the new device of a new person brings a device of somebody who has one', 'tablet', [row('member pc', 'new phone', 'fresh'), row('new phone', 'tablet', 'member')], 'person'],
  ['a number nobody has, and no person in the row', 'new phone', [row('boss pc', 'new phone', 'fresh', { noUser: true })], 'person'],
  ['the rows are about another device than the one that knocked', 'stranger', [row('boss pc', 'new phone', 'boss')], 'key'],
];

// ------------------------------------------------------------------ My ID and friends

const [root, pc, phone, tablet, third] = ['root', 'pc', 'phone', 'tablet', 'third'].map(key) as [Key, Key, Key, Key, Key];
const [theirRoot, theirPc, theirPhone, stranger] = ['friend root', 'friend', 'friend phone', 'stranger'].map(key) as [Key, Key, Key, Key];
const HELD: Entry[] = [open(root, pc), add(root, pc, phone), add(root, pc, third), remove(root, pc, [third])];

const OWN: Case[] = [
  ['one entry', 'tablet', [add(root, phone, tablet)]],
  ['two entries, one after the other', 'laptop', [add(root, phone, tablet), add(root, tablet, key('laptop'))]],
  ['the first entry is in the list already', 'tablet', [add(root, pc, phone), add(root, phone, tablet)]],
  ['no entry', 'tablet', [], 'rows'],
  ['a removal among them', 'tablet', [add(root, phone, tablet), remove(root, pc, [phone])], 'rows'],
  ['changed after it was signed', 'tablet', [{ ...add(root, phone, tablet), join: 'AAAAAAAAAAAAAAAAAAAAAA' }], 'rows'],
  ['the device is in the list', 'phone', [add(root, pc, phone)], 'known'],
  ['the device is in the list as removed', 'third', [add(root, phone, third)], 'known'],
  ['signed by a device nobody knows', 'tablet', [add(root, stranger, tablet)], 'list'],
  ['signed by a removed device', 'tablet', [add(root, third, tablet)], 'list'],
  ['an entry of another person', 'tablet', [add(theirRoot, phone, tablet)], 'list'],
  ['the entries are about another device than the one that knocked', 'stranger', [add(root, phone, tablet)], 'list'],
];

const note = (by: Key, me = root, them = theirRoot): FriendNote => ({ me: me.pub, them: them.pub, by: by.pub, signed: by.sign(friendText(me.pub, them.pub, by.pub)) });
const [opens, adds] = [open(theirRoot, theirPc), add(theirRoot, theirPc, theirPhone)];
const FRIEND: Case[] = [
  ['the friend\u2019s first device', 'friend', [note(pc), opens]],
  ['the friend\u2019s second device, the note from another device of the reader', 'friend phone', [note(phone), opens, adds]],
  ['a note and no chain', 'friend', [note(pc)], 'rows'],
  ['the note is signed by a removed device', 'friend', [note(third), opens], 'note'],
  ['the note is signed by a device of the friend', 'friend', [note(theirPc), opens], 'note'],
  ['the note is about somebody else', 'friend', [note(pc, theirRoot, root), opens], 'note'],
  ['the note is changed after it was signed', 'friend', [{ ...note(pc), them: stranger.pub }, opens], 'note'],
  ['the chain ends at another device', 'friend phone', [note(pc), opens], 'list'],
  ['the chain does not begin with `open`', 'friend phone', [note(pc), adds], 'list'],
  ['the chain belongs to somebody else', 'phone', [note(pc), open(root, pc), add(root, pc, phone)], 'list'],
];

/** Runs every case and shows it; `result` gives what is taken, or the reason. */
const shown = async (cases: Case[], result: (rows: unknown[], key: string) => Promise<object> | object) => Promise.all(cases.map(async ([why, knocks, rows, no]) => {
  const said = await result(rows, key(knocks).pub);
  must((said as { no?: RowNo }).no === no, `${why}: ${JSON.stringify(said)}`);
  return { why, key: key(knocks).pub, rows, ...said };
}));

export const ROW_VECTORS = await vectorFile(import.meta.url, 'row-v1.json', async () => {
  const mine = listOf(HELD);
  const names = ['boss pc', 'boss laptop', 'second pc', 'member pc', 'old phone', 'lost phone', 'stolen', 'new phone', 'tablet', 'third', 'stranger', 'root', 'pc', 'phone', 'laptop', 'friend root', 'friend', 'friend phone'];
  return {
    about: 'Written by test/link-vectors/row.ts, which says what each part is.',
    keys: names.map(key).map(({ name, seed, pub }) => ({ name, seed: hex(seed), pub })),
    company: {
      list: LIST,
      cases: await shown(COMPANY, async (rows, knocks) => { const read = await readCompanyRows(rows, knocks, LIST); return 'no' in read ? read : { takes: read.rows.map(({ device }) => device.key) }; }),
    },
    own: { held: HELD, cases: await shown(OWN, (rows, knocks) => { const read = readOwnRows(rows, knocks, mine, verify); return 'no' in read ? read : { in: [...standingOf(read.list).in].sort() }; }) },
    friend: { held: HELD, cases: await shown(FRIEND, (rows, knocks) => readFriendRows(rows, knocks, mine, verify)) },
  };
});

// The test cases of a person's device list (My ID, 23.12.2026): fixed test keys and signed entries in, the exact list out. The
// PC runs shared/person; the apps for Android and iPhone will have the same rule in their own language, because on a phone the
// key lives in the app, and with this file they prove that they agree with the PC. `node test/link-vectors/person.ts` writes
// person-v1.json, read by test/unit/person/vectors.test.ts.
// - keys      seed (hex) and public key of every test key; a name in the file stands for its public key
// - entries   each entry once, with the text each signature is over (all signatures here are the ones Ed25519 gives for the seed)
// - lists     the numbers of the entries given to an empty device, in every order the same: ever, in, finished
// - refused   entries that no device takes, each with the reason
// - spelling  what is a key, a signature, a join value, and what is not
// - library   signatures on which libraries do not agree. Keys and signatures here pass `spelling`, and still only the ordinary one
//             holds: the app refuses the others by itself, also with a library that says yes to all of them. `exact`: what a
//             library says that compares both sides as they are (the PC's does)
// - takes     what a device makes of a list from another one (`list`: the numbers it holds then; null: it takes nothing)
// - joins     what a device makes of the first list it gets (`held`: its own from before, `told`: what others answered): the numbers
//             it holds then, or "refused" (no list for it), or "removed" (it or the one that let it in is out)
// - gives     what `me` says to `to` when they meet: a list, a notice, or null for nothing
// - hears     what a device that is told it is out makes of it (the numbers it holds then; null: nothing changes)
// - asks      the question before a removal, and the removal for the ticks
// - proofs    the proof for the meeting server, the long form and the nine digits
// Owns: the inputs and how they are run. Never: changes the code it runs.

import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { fingerprintOf, fromB64url } from '../../src/runtime/devices/keys.ts';
import {
  entryOk, fallsWith, firstList, firstText, give, hear, idOf, isJoin, isKey, isSig, joinList, joinText, longOf, noticeFor, personNumberOf, proofOf, removalOf,
  standingOf, take,
  type Entries, type Entry,
} from '../../src/shared/person/index.ts';
import { add, joinOf, key, leave, listOf, open, remove, said, verify } from '../unit/person/people.ts';
import { besideThePoint, fromPointOne, mixedKey, withOrder } from './odd-signatures.ts';

export const PERSON_VECTORS_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'person-v1.json');

const R = key('R');
const ORDERS = [2, 4, 8] as const;
const NAMES = ['R', 'R2', 'A', 'B', 'C', 'D', 'E', 'N', 'P', 'T', 'U', 'X'];
const nameOf = (pub: string): string => NAMES.find((name) => key(name).pub === pub) ?? pub;
const sorted = (pubs: Iterable<string>): string[] => [...pubs].map(nameOf).sort();

const LISTS: Array<[string, string]> = [
  ['one device', 'R:A'],
  ['three devices in a row', 'R:A A+B B+C'],
  ['the first PC is sold, the rest stays', 'R:A A+B A+C A+D B-A/CD'],
  ['the laptop that removed one is removed itself: its removal still counts', 'R:A A+B A+C A+D B-C A-B'],
  ['a ring of three removals', 'R:A A+B A+C A+D B-C C-D D-B'],
  ['two remove each other', 'R:A A+B A+C A+D A-B B-A/CD'],
  ['a back door made by a thief falls with him, though he says it stays', 'R:A A+B A+C A+D B+T B-D/T A-B/CD'],
  ['a back door that removes its maker', 'R:A A+B A+C A+D B+T T-B A-B/CD'],
  ['a ticked device stays', 'R:A A+B B+C A-B/C'],
  ['a device that is not ticked goes', 'R:A A+B B+C A-B'],
  ['below a device that stays, all stays', 'R:A A+B B+C C+E A-B/C'],
  ['two remove the same one with different ticks', 'R:P P+A P+C P+B A-P/BC C-P/A'],
  ['an add signed after the removal of its signer', 'R:A A+B A+C A-B B+T'],
  ['a removal walks past its own signer', 'R:A A+B B+C C+D D-A'],
  ['a key that is out stays out, a new one comes in', 'R:A A+B A-B A+N'],
  ['a device leaves, what it let in stays', 'R:A A+B B+C B!'],
  ['all thrown out', 'R:A A+B A+C C-AB C!'],
];

export async function personVectors(): Promise<Record<string, unknown>> {
  const entries: Entry[] = [];
  const numbers = new Map<string, number>();
  const numberOf = (entry: Entry): number => {
    const id = JSON.stringify(entry);
    if (!numbers.has(id)) { numbers.set(id, entries.length); entries.push(entry); }
    return numbers.get(id)!;
  };
  const result = (list: Entries) => { const { ever, in: now, finished } = standingOf(list); return { ever: sorted(ever), in: sorted(now), finished: finished ?? null }; };

  const twice = [...said('R:A A+B A+C'), add(R, key('B'), key('T')), add(R, key('C'), key('T')), ...said('A-B')];
  const lists: Array<Record<string, unknown>> = [
    ...LISTS.map(([why, text]) => ({ why, given: said(text) })),
    { why: 'a key that is out, let in again with another join value', given: [...said('R:A A+B A-B'), add(R, key('A'), key('B'), joinOf('again'))] },
    { why: 'a key with two adds falls when one way to it falls', given: twice },
    { why: 'signed by a device that was never in', given: [...said('R:A A+B'), ...said('X-A X+T X!')] },
    { why: 'the first device let in by another one', given: [...said('R:A A+B'), add(R, key('B'), key('A'))] },
    { why: 'entries of another person', given: [...said('R:A A+B'), ...said('A+C B-A', key('R2'))] },
  ].map(({ why, given }) => ({ why, entries: given.map(numberOf), kept: listOf(given).length, ...result(listOf(given)) }));

  const [, plain] = said('R:A A+B');
  const refused = [
    { why: 'a date', entry: { ...plain, at: 1_790_000_000_000 } },
    { why: 'a field with a date in words', entry: { ...leave(R, key('A')), date: '2026-12-23' } },
    { why: 'a field missing', entry: { t: 'leave', root: R.pub, by: key('A').pub } },
    { why: 'an unknown kind', entry: { ...leave(R, key('A')), t: 'rename' } },
    { why: 'old yes: another device uses it', entry: { ...plain, key: key('X').pub, sig: key('X').sign(joinText(R.pub, key('A').pub, key('X').pub, joinOf('A B'))) } },
    { why: 'old yes: another join', entry: { ...plain, join: joinOf('later'), sig: key('B').sign(joinText(R.pub, key('A').pub, key('B').pub, joinOf('later'))) } },
    { why: 'old yes: another person', entry: { ...plain, root: key('R2').pub, sig: key('B').sign(joinText(key('R2').pub, key('A').pub, key('B').pub, joinOf('A B'))) } },
    { why: 'the device that comes in did not sign', entry: { ...plain, sig: key('X').sign(joinText(R.pub, key('A').pub, key('B').pub, joinOf('A B'))) } },
    { why: 'a first device that lets itself in', entry: { ...open(R, key('X')), yes: key('X').sign(idOf(open(R, key('X')))) } },
    { why: 'a removal signed by somebody else', entry: { ...remove(R, key('A'), [key('B')]), by: key('B').pub, out: [key('A').pub] } },
    { why: 'a removal that names its own signer', entry: remove(R, key('A'), [key('A')]) },
    { why: 'out and stay name the same key', entry: remove(R, key('A'), [key('B')], [key('B')]) },
    { why: 'out is not sorted', entry: (() => { const real = remove(R, key('A'), [key('B'), key('C')]); return { ...real, out: [...real.out].reverse(), sig: key('A').sign(idOf({ ...real, out: [...real.out].reverse() })) }; })() },
    { why: 'nobody is out', entry: remove(R, key('A'), [], [key('B')]) },
    { why: 'R lets a device in after the first', entry: add(R, R, key('X')) },
    { why: 'a join value that is too short', entry: add(R, key('A'), key('B'), 'A'.repeat(21)) },
    { why: 'a key of small order: this signature fits every text', entry: { t: 'leave', root: R.pub, by: 'AQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', sig: 'WGZmZmZmZmZmZmZmZmZmZmZmZmZmZmZmZmZmZmZmZmYBAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' } },
    { why: 'a signature that begins with a point of small order: the owner of the key can make it, and libraries do not agree on it', entry: { ...leave(R, key('A')), sig: fromPointOne(key('A'), idOf(leave(R, key('A')))) } },
    { why: 'a key that is spelled well but is no point of the curve: a library may throw here, and that is a no', entry: { ...leave(R, key('A')), by: `Ag${'A'.repeat(41)}` } },
    { why: 'the group order added to the second half of the signature', entry: { ...leave(R, key('A')), sig: withOrder(leave(R, key('A')).sig) } },
  ];

  const A = key('A').pub;
  const { sig } = leave(R, key('A'));
  const spelling = {
    keys: Object.fromEntries([
      A, `${A}=`, `${A}\n`, ` ${A}`, `${A.slice(0, -1)}${next(A)}`, `${A.slice(0, -1)}+`, A.slice(1), '',
      ...['00', '01', '05', '7a', '7f', '80', '81', '85', 'fa', 'ff'].flatMap((end) => ends(end)),
    ].map((text) => [text, isKey(text)])),
    signatures: Object.fromEntries([sig, `${sig}==`, `${sig.slice(0, -1)}${next(sig)}`, sig.slice(1), `${sig}\n`,
      ...['00', '05', '7a', '7f', '80', 'ff'].flatMap((end) => ends(end)).map((point) => startsWith(sig, point))].map((text) => [text, isSig(text)])),
    joins: Object.fromEntries(['A'.repeat(21), 'A'.repeat(22), 'a_-9'.repeat(16), 'A'.repeat(65), `${'A'.repeat(22)}\n`, `${'A'.repeat(22)}=`].map((text) => [text, isJoin(text)])),
  };

  const text = idOf(leave(R, key('A')));
  const leaveOf = (pub: string): string => idOf({ ...leave(R, key('A')), by: pub });
  const library = [
    { why: 'an ordinary one', key: A, text, sig, exact: true, holds: true },
    { why: 'the group order added to the second half', key: A, text, sig: withOrder(sig), exact: false, holds: false },
    { why: 'it begins with bytes that are no point of the curve', key: A, text, sig: startsWith(sig, `Ag${'A'.repeat(41)}`), exact: false, holds: false },
    ...ORDERS.flatMap((order) => [
      { why: `a point of order ${order} added to the point it begins with: only a library that multiplies by 8 takes it`, key: A, text, sig: besideThePoint(key('A'), text, order), exact: false, holds: false },
      { why: `a key with a point of order ${order} added, where that point falls out: every library takes it`, ...mixedKey(key('A'), leaveOf, true, order), exact: true, holds: false },
      { why: 'the same key, where it does not: only a library that multiplies by 8 takes it', ...mixedKey(key('A'), leaveOf, false, order), exact: false, holds: false },
    ]),
  ];

  const start = said('R:A A+B A+C');
  const lying = said('T-A')[0];
  const takes = [
    { why: 'from one that is in', me: 'A', from: 'B', holds: start, given: said('B+D') },
    { why: 'from one that was never in', me: 'A', from: 'X', holds: start, given: said('B+D') },
    { why: 'from one that is out', me: 'A', from: 'T', holds: said('R:A A+B A+T A-T'), given: [...said('R:A A+B A+T'), lying] },
    { why: 'by one that is out', me: 'T', from: 'A', holds: said('R:A A+B A+T A-T'), given: said('B+D') },
    { why: 'the thief is faster: C says it removed B', me: 'A', from: 'C', holds: start, given: said('C-B') },
    { why: 'so nothing more is taken from B', me: 'A', from: 'B', holds: [...start, ...said('C-B')], given: said('B-C') },
    { why: 'bad ones are left out, good ones taken', me: 'A', from: 'B', holds: start, given: [{ ...said('B+D')[0], yes: key('X').sign('x') } as Entry, ...said('B+E')] },
    { why: 'one that left says so itself', me: 'A', from: 'C', holds: start, given: said('C!') },
    { why: 'a second beginning is left out with all that hangs on it', me: 'A', from: 'B', holds: start, given: [open(R, key('T')), ...said('T-A T+U')] },
  ].map(({ why, me, from, holds, given }) => {
    const got = take(listOf(holds), { me: key(me).pub, from: key(from).pub }, given, verify)?.entries;
    return { why, me, from, holds: holds.map(numberOf), given: given.map(numberOf), list: got ? got.map(numberOf) : null, in: got ? sorted(standingOf(got).in) : null };
  });

  const joins = [
    { why: 'a new device', me: 'N', by: 'B', given: [...start, ...said('B+N')] },
    { why: 'let in by another device than the one it proved itself to', me: 'N', by: 'A', given: [...start, ...said('B+N')] },
    { why: 'it is not in the list', me: 'N', by: 'B', given: start },
    { why: 'the one that let it in is out by that list', me: 'N', by: 'B', given: [...start, ...said('B+N A-B/N')] },
    { why: 'the list of another person than it asked for', me: 'N', by: 'B', given: said('R:A A+B B+N', key('R2')) },
    { why: 'a list with two beginnings', me: 'N', by: 'B', given: [...start, open(R, key('T')), ...said('B+N')] },
    { why: 'B comes back as N: what it held is in its list again', me: 'N', by: 'A', given: [...start, ...said('A+N')], held: [...start, ...said('B-C B!')] },
    { why: 'B comes back as N through the one it had removed', me: 'N', by: 'C', given: [...start, ...said('C+N')], held: [...start, ...said('B-C B!')] },
    { why: 'another device tells that the one that let it in is out', me: 'N', by: 'B', given: [...start, ...said('B+N')], told: [said('B+D'), said('A-B')] },
    { why: 'what others tell is not kept', me: 'N', by: 'A', given: [...start, ...said('A+N')], told: [said('B-C B+D')] },
    { why: 'a stranger tells of a removal', me: 'N', by: 'B', given: [...start, ...said('B+N')], told: [said('X-B')] },
  ].map(({ why, me, by, given, held = [], told = [] }: { why: string; me: string; by: string; given: Entry[]; held?: Entry[]; told?: Entry[][] }) => {
    const who = { me: key(me).pub, by: key(by).pub };
    const first = firstList(given, { root: R.pub, ...who }, verify);
    const got = first ? joinList(first, who, { held: held.length ? listOf(held) : undefined, told }, verify) : 'refused';
    return { why, root: 'R', me, by, given: given.map(numberOf), held: held.map(numberOf), told: told.map((one) => one.map(numberOf)), list: typeof got === 'string' ? got : got.map(numberOf) };
  });

  const gives = [
    { why: 'both are in', me: 'B', to: 'C', holds: start },
    { why: 'to a device this one never heard of', me: 'B', to: 'X', holds: start },
    { why: 'to one that is out', me: 'B', to: 'C', holds: [...start, ...said('A-C')] },
    { why: 'to one that is out by two: the removal of the one that is still there', me: 'A', to: 'C', holds: [...start, ...said('A+D B-C D-C A-B')] },
    { why: 'to one that fell with the one that let it in', me: 'A', to: 'D', holds: [...start, ...said('B+D A-B')] },
    { why: 'to one that left', me: 'A', to: 'C', holds: [...start, ...said('C!')] },
    { why: 'by one that left: this word and nothing else', me: 'C', to: 'A', holds: [...start, ...said('C!')] },
    { why: 'by one that left, to one that is out', me: 'C', to: 'B', holds: [...start, ...said('C! A-B')] },
    { why: 'by one that was put out', me: 'C', to: 'A', holds: [...start, ...said('A-C')] },
  ].map(({ why, me, to, holds }) => {
    const got = give(listOf(holds), { me: key(me).pub, to: key(to).pub });
    const says = !got ? null : 'list' in got ? { list: got.list.map(numberOf) } : { chain: got.notice.chain.map(numberOf), removal: numberOf(got.notice.removal) };
    return { why, me, to, holds: holds.map(numberOf), says };
  });

  const known = listOf([...start, ...said('B+D D-C')]);
  const told = noticeFor(known, key('C').pub)!;
  const hears = [
    { why: 'with the way to a signer it did not know', me: 'C', from: 'B', holds: start, notice: told },
    { why: 'told by that signer itself', me: 'C', from: 'D', holds: start, notice: told },
    { why: 'told by a stranger', me: 'C', from: 'X', holds: start, notice: told },
    { why: 'without the way to the signer', me: 'C', from: 'B', holds: start, notice: { ...told, chain: told.chain.slice(0, 2) } },
    { why: 'a removal of somebody else', me: 'C', from: 'B', holds: start, notice: { chain: told.chain, removal: said('D-B')[0] } },
    { why: 'told by one that is out, with a new key it made', me: 'A', from: 'U', holds: said('R:A A+T A-T'), notice: { chain: said('R:A A+T T+U'), removal: said('U-A')[0] } },
  ].map(({ why, me, from, holds, notice }) => {
    const got = hear(listOf(holds), { me: key(me).pub, from: key(from).pub }, notice, verify);
    return { why, me, from, holds: holds.map(numberOf), chain: notice.chain.map(numberOf), removal: numberOf(notice.removal), list: got ? got.map(numberOf) : null };
  });

  const asked = listOf(said('R:A A+B B+C C+D B+E'));
  const asks = [[], ['C'], ['D'], ['C', 'D', 'E']].map((stay) => {
    const signs = removalOf(asked, A, key('B').pub, stay.map((name) => key(name).pub));
    if (typeof signs !== 'object') throw new Error('This removal has to be possible.');
    const { out, stay: stays } = signs;
    return { holds: asked.map(numberOf), me: 'A', target: 'B', falls: fallsWith(asked, A, key('B').pub).map(({ key: one, by }) => ({ key: nameOf(one), by: nameOf(by) })), ticked: stay, out: out.map(nameOf), stay: stays.map(nameOf) };
  });

  const proofs = [];
  for (const name of ['A', 'B', 'D']) proofs.push({ holds: asked.map(numberOf), key: name, proof: proofOf(asked, key(name).pub) });
  const people = [];
  for (const name of ['R', 'R2']) { const long = await longOf(key(name).pub); people.push({ root: name, long, sameAs: fingerprintOf(fromB64url(key(name).pub)) === long, number: await personNumberOf(long) }); }

  // The numbers only: lists that long would make this file huge. Each app tests its own limits with entries it signs itself.
  const limits = { adds: 200, removalsBySigner: 50, removalsInAll: 400, linksInARow: 32, joinCharacters: [22, 64] };

  return {
    keys: Object.fromEntries(NAMES.map((name) => [name, { seed: key(name).seed.toString('hex'), pub: key(name).pub }])),
    limits,
    entries: entries.map((entry) => ({ entry, texts: textsOf(entry), holds: Boolean(entryOk(entry, verify)) })),
    lists, refused, spelling, library, takes, joins, gives, hears, asks, proofs, people,
  };
}

/** What is signed: `yes` first where there is one. */
const textsOf = (entry: Entry): string[] => (entry.t === 'open' ? [idOf(entry), firstText(entry.root, entry.key)] : entry.t === 'add' ? [idOf(entry), joinText(entry.root, entry.by, entry.key, entry.join)] : [idOf(entry)]);

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
/** The last letter of another spelling of the same bytes. */
const next = (text: string): string => LETTERS[LETTERS.indexOf(text.at(-1)!) + 1];
/** Keys that end in the byte `end`: the points of small order and the numbers from 2^255-19 on, where there are such, and an ordinary one. */
function ends(end: string): string[] {
  const low = (Number.parseInt(end, 16) & 0x7f).toString(16).padStart(2, '0');
  const starts: Record<string, string[]> = {
    '00': ['00'.repeat(31), `01${'00'.repeat(30)}`, `02${'00'.repeat(30)}`],
    '05': ['26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc', '27e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc'],
    '7a': ['c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac03', 'c8176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac03'],
    '7f': ['eb', 'ec', 'ed', 'ee', 'ff'].map((first) => first + 'ff'.repeat(30)),
  };
  return (starts[low] ?? ['11'.repeat(31)]).map((start) => Buffer.from(start + end, 'hex').toString('base64url'));
}
/** The same signature with another point (as the text of a key) as its first half. */
const startsWith = (sig: string, point: string): string => Buffer.concat([Buffer.from(point, 'base64url'), Buffer.from(sig, 'base64url').subarray(32)]).toString('base64url');

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  writeFileSync(PERSON_VECTORS_FILE, `${JSON.stringify(await personVectors(), null, 1)}\n`);
}

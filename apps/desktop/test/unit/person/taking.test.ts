// From whom a device takes entries, what one that is out hears, and what the person is asked before a removal (My ID,
// 23.12.2026), by the names of design 1.10. Each device here holds a list of its own and only ever gets something over `take` or
// `hear`, as it will over the line.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  cannotJoin, cannotLetIn, fallsWith, finishOf, firstList, give, hear, joined, joinList, MAX_ADDS, MAX_ENTRIES, MAX_LINKS, MAX_REMOVALS, MAX_REMOVALS_ALL, noticeFor, removalOf, standingOf, take,
  type Entries, type Entry, type Remove,
} from '../../../src/shared/person/index.ts';
import { add, key, leave, listOf, names, namesOf, open, remove, said, verify } from './people.ts';

const R = key('R');
const pub = (name: string): string => key(name).pub;
/** `me` takes the list `given` from `from`; the list it has then, or undefined. */
const takes = (held: Entries, me: string, from: string, given: unknown) => take(held, { me: pub(me), from: pub(from) }, given, verify)?.entries;
const hears = (held: Entries, me: string, from: string, notice: unknown) => hear(held, { me: pub(me), from: pub(from) }, notice, verify);
const flood = (by: string, n: number, sort = ''): Entry[] => Array.from({ length: n }, (_, i) => add(R, key(by), key(`made up ${sort}${i}`)));

test('a device takes a list only from one that is in by its own list', () => {
  const held = listOf(said('R:A A+B A+C A+T A-T'));
  const news = [...held, ...said('B+D')];
  assert.equal(names(takes(held, 'A', 'B', news)!), 'ABCD');
  assert.equal(takes(held, 'A', 'T', news), undefined, 'one that is out');
  assert.equal(takes(held, 'A', 'X', news), undefined, 'one that was never in');
  assert.equal(takes(held, 'A', 'D', news), undefined, 'one that is in only by the list it brings');
  assert.equal(takes(held, 'A', 'A', news), undefined, 'itself');
  assert.equal(takes(held, 'T', 'B', news), undefined, 'and a device that is out asks for nothing');
});

test('a kicked-out device throws nobody out: its removals reach nobody who knows that it is out', () => {
  const held = listOf(said('R:A A+B A+C A+T A-T'));
  const revenge = [...held, ...said('T-ABC')];
  assert.equal(takes(held, 'A', 'T', revenge), undefined);
  assert.equal(hears(held, 'A', 'T', { chain: said('R:A A+T'), removal: said('T-ABC')[0] }), undefined, 'nor by telling them that they are out');
  assert.equal(hears(held, 'A', 'U', { chain: said('R:A A+T T+U'), removal: said('T-ABC')[0] }), undefined, 'nor by a new key it made for itself');
  assert.equal(hears(held, 'A', 'U', { chain: said('R:A A+T T+U'), removal: said('U-A')[0] }), undefined);
});

test('Thief is faster: the device he reached first still lists him, Remove there ends it, the good one joins again', () => {
  const start = listOf(said('R:A A+B A+C'));
  const [forB, forC] = [said('B-C'), said('C-B')];
  const b = joined(start, forB);
  const c = joined(start, forC);
  let a = takes(start, 'A', 'C', c)!;
  assert.equal(names(a), 'AC', 'the thief was here first');
  assert.equal(takes(a, 'A', 'B', b), undefined, 'so A does not take B\'s removal');
  assert.equal(names(a), 'AC', 'and still lists the thief');
  const gone = removalOf(a, pub('A'), pub('C'), []) as Pick<Remove, 'out' | 'stay'>;
  a = joined(a, [remove(R, key('A'), gone.out.map((one) => key(namesOf([one]))))]);
  assert.equal(names(a), 'A');
  assert.equal(takes(a, 'A', 'C', c), undefined, 'now he is out here as well');
  a = joined(a, [add(R, key('A'), key('N'))]);
  assert.equal(names(a), 'AN', 'B is back with a new key');
});

test('bad entries in a list are left out, the good ones are taken, and what is known is not checked again', () => {
  const held = listOf(said('R:A A+B'));
  const forged = { ...add(R, key('A'), key('X')), yes: key('X').sign('forged') };
  const got = take(held, { me: pub('A'), from: pub('B') }, [...held, forged, null, 'x', { t: 'add' }, ...said('B+C')], verify)!;
  assert.deepEqual([names(got.entries), got.refused, got.newer], ['ABC', 4, false]);
  let checks = 0;
  const same = take(got.entries, { me: pub('A'), from: pub('B') }, JSON.parse(JSON.stringify(got.entries)), (...given) => { checks++; return verify(...given); })!;
  assert.equal(same.entries, got.entries, 'nothing new: the same list');
  assert.equal(checks, 0);
  const lie = { ...held[1], sig: key('X').sign('x') } as Entry;
  assert.equal(take(held, { me: pub('A'), from: pub('B') }, [lie], verify)!.entries, held, 'a known entry with a bad signature changes nothing');
});

test('an entry of a kind that a later version made is left out and said, so the app can ask for an update', () => {
  const held = listOf(said('R:A A+B'));
  const got = take(held, { me: pub('A'), from: pub('B') }, [...held, { t: 'rename', root: R.pub, by: pub('B') }, ...said('B+C')], verify)!;
  assert.deepEqual([names(got.entries), got.refused, got.newer], ['ABC', 1, true]);
});

test('a list that is no list, or longer than one can be, is refused before anything is checked', () => {
  const held = listOf(said('R:A A+B'));
  let checks = 0;
  const count = (): boolean => { checks++; return false; };
  for (const given of [undefined, null, 5, 'list', {}, { length: 1 }, new Array(MAX_ENTRIES + 1).fill(said('B+C')[0])]) {
    assert.equal(take(held, { me: pub('A'), from: pub('B') }, given, count), undefined);
    assert.equal(firstList(given, { root: R.pub, me: pub('A'), by: pub('B') }, count), undefined);
  }
  assert.equal(checks, 0);
  const good = said('R:A A+B');
  const filled = [...good, ...new Array(MAX_ENTRIES - good.length).fill(good[1])];
  const mine = { root: R.pub, me: pub('B'), by: pub('A') };
  assert.equal(names(firstList(filled, mine, verify)!), 'AB', 'as long as a list can be');
  assert.equal(firstList([...filled, good[1]], mine, verify), undefined, 'one more, though all of it is right');
});

test('Too many: a finished list takes nothing, gives nothing, and lets nobody in', () => {
  const held = listOf(said('R:A A+B A+T'));
  const full = takes(held, 'A', 'T', [...held, ...flood('T', MAX_ADDS)])!;
  assert.equal(finishOf(full), 'devices');
  assert.equal(takes(full, 'A', 'B', [...held, ...said('B-T')]), undefined, 'not even from a good one');
  assert.equal(cannotLetIn(full, pub('A'), pub('N')), 'out');
  assert.equal(removalOf(full, pub('A'), pub('T'), []), undefined);
  assert.equal(firstList(full, { root: R.pub, me: pub('B'), by: pub('A') }, verify), undefined, 'and nobody joins by it');
  assert.equal(hears(full, 'A', 'B', noticeFor(listOf(said('R:A A+B B-A')), pub('A'))), undefined);
  const more = Array.from({ length: MAX_REMOVALS }, (_, i) => remove(R, key('T'), [key(`nobody ${i}`)]));
  assert.equal(finishOf(takes(held, 'A', 'T', [...held, ...more])!), 'removals');
});

test('a device that joins takes the list of the one that let it in: this person, whole, both in', () => {
  const list = listOf(said('R:A A+B A+C B-C'));
  const mine = { root: R.pub, me: pub('B'), by: pub('A') };
  assert.equal(names(firstList(list, mine, verify)!), 'AB');
  assert.equal(names(firstList([...list].reverse(), mine, verify)!), 'AB', 'in any order');
  assert.equal(firstList(list, { ...mine, root: pub('A') }, verify), undefined, 'another person than the digits said');
  assert.equal(firstList(list, { ...mine, me: pub('C') }, verify), undefined, 'it is out already');
  assert.equal(firstList(list, { ...mine, me: pub('N') }, verify), undefined, 'it is not in it');
  assert.equal(firstList(list, { root: R.pub, me: pub('A'), by: pub('B') }, verify), undefined, 'the one it speaks with did not let it in');
  assert.equal(firstList(list.slice(1), mine, verify), undefined, 'no beginning');
  assert.equal(firstList([...list, open(R, key('T'))], mine, verify), undefined, 'two beginnings');
  assert.equal(firstList([...list, open(R, key('T')), ...said('A+N')].map((entry) => (entry.t === 'open' ? { ...entry, yes: key('X').sign('x') } : entry)), mine, verify), undefined);
  assert.equal(firstList(listOf(said('R:A A+D D+B A-D/B')), { ...mine, by: pub('D') }, verify), undefined, 'the one that let it in is out');
});

test('Out and back: a device that joins again brings the removals it holds, and is not let in by one that is out by them', () => {
  const given = listOf(said('R:A A+B A+C A+N'));
  const [byA, byC] = [{ me: pub('N'), by: pub('A') }, { me: pub('N'), by: pub('C') }];
  const joins = (list: Entries, who: { me: string; by: string }, more: { held?: Entries; told?: readonly unknown[] } = {}) => {
    const got = joinList(list, who, more, verify);
    return typeof got === 'string' ? got : names(got);
  };
  assert.equal(joins(given, byA), 'ABCN');
  assert.equal(joins(given, byA, { held: listOf(said('R:A A+B A+C A-C B!')) }), 'AN', 'what it held counts on');
  const viaC = listOf(said('R:A A+B A+C C+N'));
  assert.equal(joins(viaC, byC, { held: listOf(said('R:A A+B A+C B-C')) }), 'removed', 'C is out by what N holds itself');
  // What others say counts for this one question, and only with the way from the first device to its signer.
  const says = (text: string) => ({ told: [said(text)] });
  assert.equal(joins(viaC, byC, says('R:A A+B B-C')), 'removed');
  assert.equal(joins(viaC, byC, { told: [[], said('A-B'), said('A-C')] }), 'removed', 'one of several is enough');
  assert.equal(joins(viaC, byC, says('A-N')), 'removed', 'the joining one itself');
  assert.equal(joins(viaC, byC, says('A-B')), 'ABCN', 'one that has no part in this; it is not kept');
  assert.equal(joins(viaC, byC, says('X-C')), 'ABCN', 'a removal by one that was never in');
  assert.equal(joins(viaC, byC, { told: [[{ ...said('A-C')[0], sig: key('A').sign('x') }]] }), 'ABCN', 'nor a forged one');
  for (const told of [null, 'A-C', { 0: said('A-C')[0], length: 1 }, [null], new Array(MAX_ENTRIES + 1).fill(said('A-C')[0])]) assert.equal(joins(viaC, byC, { told: [told] }), 'ABCN');
  const full = Array.from({ length: MAX_REMOVALS }, (_, i) => remove(R, key('B'), [key(`gone ${i}`)]));
  assert.equal(joins(given, byA, { held: joined(listOf(said('R:A A+B')), full) }), 'finished');
});

// ------------------------------------------------------------------ a device that is out

test('a device that is out hears one thing, can check it, and takes nothing else', () => {
  const start = listOf(said('R:A A+B A+C'));
  const other = joined(start, said('B+D D-C B+E'));
  const notice = noticeFor(other, pub('C'))!;
  assert.deepEqual(notice, { chain: said('R:A A+B B+D'), removal: said('D-C')[0] }, 'the removal and the way to its signer, not a word more');
  const heard = hears(start, 'C', 'B', notice)!;
  assert.equal(names(heard), 'ABD', 'D was not known to C: the way to it shows that it is one of its own');
  assert.equal(namesOf(standingOf(heard).ever).includes('E'), false);
  assert.equal(takes(heard, 'C', 'B', other), undefined, 'now it takes nothing more');
  assert.equal(names(hears(start, 'C', 'D', notice)!), 'ABD', 'D may say it itself, though C did not know it');
  assert.equal(names(hears(start, 'C', 'A', JSON.parse(JSON.stringify(notice)))!), 'ABD', 'and so may any other one');
});

test('a removal that puts out what let a device in puts that one out too, and it hears of it', () => {
  const start = listOf(said('R:A A+B B+C'));
  const other = joined(start, said('A-B'));
  assert.equal(names(hears(start, 'C', 'A', noticeFor(other, pub('C'))!)!), 'A');
});

test('a device does not believe that it is out without a signature of one of its own', () => {
  const start = listOf(said('R:A A+B A+C'));
  const { chain, removal } = noticeFor(joined(start, said('B-C')), pub('C'))!;
  const lies: Array<[string, unknown]> = [
    ['nothing', undefined], ['null', null], ['no chain', { removal }], ['no removal', { chain }], ['an add as removal', { chain, removal: said('A+D')[0] }],
    ['a leave', { chain, removal: leave(R, key('B')) }],
    ['a removal of somebody else that says C stays', { chain, removal: said('B-A/C')[0] }],
    ['a removal by a stranger', { chain, removal: said('X-C')[0] }],
    ['a removal by a stranger with a way that ends before it', { chain: said('R:A A+B X+Y'), removal: said('Y-C')[0] }],
    ['a forged signature', { chain, removal: { ...removal, sig: key('X').sign('x') } }],
    ['a forged step', { chain: [...said('R:A'), { ...said('A+X')[0], yes: key('X').sign('x') }], removal: said('X-C')[0] }],
    ['a true one with a forged step beside it', { chain: [...chain, { ...said('A+X')[0], yes: key('X').sign('x') }], removal }],
    ['a true one that brings something else along', { chain: [...chain, leave(R, key('A'))], removal }],
    ['another beginning', { chain: [open(R, key('T'))], removal: said('T-C')[0] }],
    ['another person', { chain: said('R:A A+B', key('Other')), removal: remove(key('Other'), key('B'), [key('C')]) }],
    ['too long', { chain: new Array(5000).fill(chain[0]), removal }],
  ];
  for (const [why, notice] of lies) assert.equal(hears(start, 'C', 'B', notice), undefined, why);
  assert.equal(hears(start, 'C', 'X', { chain, removal }), undefined, 'and hears nothing from a stranger, even the truth');
});

test('nobody is told that it is out when it is not, when it went itself, or when nobody knew it', () => {
  const list = listOf(said('R:A A+B A+C B!'));
  for (const name of ['A', 'B', 'C', 'X']) assert.equal(noticeFor(list, pub(name)), undefined, name);
  assert.equal(noticeFor(listOf(said('R:A A+B A-X')), pub('X')), undefined, 'a stranger, though a removal names it');
});

test('what a device gives: its whole list to one that is in, the notice to one that is out, nothing when it is out itself', () => {
  const list = listOf(said('R:A A+B A+C A+D A-C D!'));
  const gives = (me: string, to: string, held = list) => give(held, { me: pub(me), to: pub(to) });
  assert.deepEqual(gives('A', 'B'), { list });
  assert.deepEqual(gives('A', 'C'), { notice: noticeFor(list, pub('C')) });
  for (const [me, to] of ['CA', 'CB', 'AD', 'CD', 'DC', 'AX', 'XA', 'AA', 'CC', 'DD']) assert.equal(gives(me, to), undefined, `${me} to ${to}`);
  assert.equal(gives('B', 'C', listOf(said('R:A A+B A+C A-B A-C'))), undefined, 'two that are out have nothing to say to each other');
  const full = joined(list, flood('B', MAX_ADDS));
  assert.deepEqual(['AB', 'AC', 'DA'].map(([me, to]) => gives(me, to, full)), [undefined, undefined, undefined], 'Too many: a finished list goes no further');
});

test('a device that left says that and nothing else, else nobody would ever hear of it', () => {
  const start = listOf(said('R:A A+B A+D'));
  const left = joined(start, said('D+N D!'));
  const told = give(left, { me: pub('D'), to: pub('A') });
  assert.deepEqual(told, { list: said('D!') }, 'not whom it let in meanwhile');
  const a = takes(start, 'A', 'D', (told as { list: Entries }).list)!;
  assert.equal(names(a), 'AB');
  assert.equal(takes(a, 'A', 'D', said('D+U')), undefined, 'and after it nothing is taken from that one');
  assert.deepEqual(give(joined(left, said('A-D/N')), { me: pub('D'), to: pub('B') }), { list: said('D!') }, 'also when it was removed as well');
});

test('of several removals the one is told whose signer is still there and that names the device', () => {
  const list = listOf(said('R:A A+B A+C A+D C-D A-C B-D'));
  assert.deepEqual(noticeFor(list, pub('D'))!.removal, said('B-D')[0]);
  assert.deepEqual(noticeFor(listOf(said('R:A A+C A+D C-D A-C')), pub('D'))!.removal, said('C-D')[0], 'else the one there is');
});

// ------------------------------------------------------------------ what the person presses

test('the question before a removal: what it had let in, further down, with who let it in', () => {
  const list = listOf(said('R:A A+B B+C C+D B+E A+F B!'));
  const falls = (target: string, held = list) => fallsWith(held, pub('A'), pub(target)).map(({ key: one, by }) => `${namesOf([by])}>${namesOf([one])}`);
  assert.deepEqual(falls('B'), ['B>C', 'B>E', 'C>D'], 'B is out already, and what it let in is still in');
  assert.deepEqual(falls('C'), ['C>D']);
  assert.deepEqual(falls('F'), []);
  assert.deepEqual(falls('B', joined(list, said('A-C'))), ['B>E'], 'who is out is not asked about');
  assert.deepEqual(falls('B', joined(list, said('A-C/D'))), ['B>E', 'C>D'], 'but who stayed below it is');
});

test('nothing ticked: all of it goes; ticked: it stays, and what it had let in is its own question', () => {
  const list = listOf(said('R:A A+B B+C C+D B+E'));
  const after = (...mine: string[]): string => { const { out, stay } = removalOf(list, pub('A'), pub('B'), mine.map(pub)) as Pick<Remove, 'out' | 'stay'>; const by = (keys: string[]) => [...namesOf(keys)].map(key); return names(joined(list, [remove(R, key('A'), by(out), by(stay))])); };
  assert.equal(after(), 'A');
  assert.equal(after('C'), 'AC', 'D was asked about and not ticked');
  assert.equal(after('D'), 'AD');
  assert.equal(after('C', 'D', 'E'), 'ACDE');
  const all = removalOf(list, pub('A'), pub('B'), []) as Pick<Remove, 'out' | 'stay'>;
  assert.deepEqual([namesOf(all.out), namesOf(all.stay)], ['BCDE', ''], 'the button counts these: Remove 4 devices');
  assert.deepEqual(all.out, [...all.out].sort());
});

test('a removal that makes no sense is not signed', () => {
  const list = listOf(said('R:A A+B B+C A+D'));
  assert.equal(removalOf(list, pub('A'), pub('A'), []), undefined, 'oneself');
  assert.equal(removalOf(list, pub('A'), pub('X'), []), undefined, 'a stranger');
  assert.equal(removalOf(list, pub('X'), pub('A'), []), undefined, 'by a stranger');
  assert.equal(removalOf(list, pub('A'), pub('B'), [pub('B')]), undefined, 'out and stay');
  assert.equal(removalOf(list, pub('A'), pub('B'), [pub('A')]), undefined);
  assert.equal(removalOf(list, pub('A'), pub('B'), [pub('X')]), undefined, 'a tick for nobody');
  const done = joined(list, said('A-BC'));
  assert.equal(removalOf(done, pub('A'), pub('B'), []), undefined, 'nothing is left to do');
  assert.equal(removalOf(done, pub('B'), pub('A'), []), undefined, 'a device that is out signs nothing');
  assert.ok(removalOf(joined(list, said('B!')), pub('A'), pub('B'), []), 'one that went itself can still be removed, with what it let in');
});

test('Too many: the removal that would finish the list is not signed, for no other device would hear of it', () => {
  const held = listOf(said('R:A A+B A+C'));
  const gone = (by: string, n: number) => Array.from({ length: n }, (_, i) => remove(R, key(by), [key(`gone ${i}`)]));
  const signs = (list: Entries, by: string) => removalOf(list, pub(by), pub('C'), []);
  const last = joined(held, gone('A', MAX_REMOVALS - 2));
  assert.equal(typeof signs(last, 'A'), 'object', 'one more fits');
  const own = joined(held, gone('A', MAX_REMOVALS - 1));
  assert.equal(finishOf(own), undefined);
  assert.equal(signs(own, 'A'), 'full');
  assert.equal(typeof signs(own, 'B'), 'object', 'another device can still do it');
  assert.ok(finishOf(joined(own, said('A-C'))), 'what would come of it');
  const signers = Array.from({ length: 10 }, (_, i) => `made up ${i}`);
  const all = (n: number) => joined(joined(held, flood('B', 10)), signers.flatMap((name) => gone(name, 40)).slice(0, n));
  assert.equal(typeof signs(all(MAX_REMOVALS_ALL - 2), 'A'), 'object');
  assert.equal(finishOf(all(MAX_REMOVALS_ALL - 1)), undefined);
  for (const by of ['A', 'B']) assert.equal(signs(all(MAX_REMOVALS_ALL - 1), by), 'full', 'in all, whoever signs');
});

test('what a device knows by itself about a join, before its new key gives its word', () => {
  const list = listOf(said('R:A A+B A+C A+D B-C D!'));
  assert.equal(cannotJoin(list, pub('A')), undefined);
  assert.equal(cannotJoin(list, pub('N')), undefined, 'one it never heard of: the list will tell');
  assert.equal(cannotJoin(list, pub('C')), 'removed');
  assert.equal(cannotJoin(list, pub('D')), 'removed', 'one that left lets nobody in');
  assert.equal(cannotJoin(joined(list, flood('B', MAX_ADDS)), pub('A')), 'finished');
});

test('whom a device may let in', () => {
  const list = listOf(said('R:A A+B A+C A-C'));
  assert.equal(cannotLetIn(list, pub('A'), pub('N')), undefined);
  assert.equal(cannotLetIn(list, pub('A'), pub('B')), 'known', 'it is in');
  assert.equal(cannotLetIn(list, pub('A'), pub('C')), 'known', 'Out and back: it is out, and comes with a new key');
  assert.equal(cannotLetIn(list, pub('A'), R.pub), 'known');
  assert.equal(cannotLetIn(list, pub('C'), pub('N')), 'out');
  assert.equal(cannotLetIn(list, pub('X'), pub('N')), 'out');
  assert.equal(cannotLetIn(joined(list, flood('B', MAX_ADDS - 3)), pub('A'), pub('N')), 'full');
  assert.equal(cannotLetIn(joined(list, flood('B', MAX_ADDS - 4)), pub('A'), pub('N')), undefined, 'one more fits');
  const row = ['A', ...Array.from({ length: MAX_LINKS - 1 }, (_, i) => `row ${i}`)];
  const deep = listOf([open(R, key('A')), ...row.slice(1).map((name, i) => add(R, key(row[i]), key(name)))]);
  assert.equal(cannotLetIn(deep, pub(row.at(-1)!), pub('N')), 'deep', 'the server takes 32 in a row');
  assert.equal(cannotLetIn(deep, pub(row.at(-2)!), pub('N')), undefined);
});

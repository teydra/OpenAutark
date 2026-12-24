// The committed test cases of a person's device list (test/link-vectors/person-v1.json) are what the PC's rule gives today, and
// they are right by something other than that rule: the design's model says who is in, the meeting server takes the proofs.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fingerprintOf, fromB64url } from '../../../src/runtime/devices/keys.ts';
import { entryOk, isKey, isSig, proofOk, type Entry } from '../../../src/shared/person/index.ts';
import { signedBy } from '../../../src/shared/person/keys.ts';
import * as server from '../../../../../services/remote-relay/src/numbers.ts';
import { PERSON_VECTORS_FILE, personVectors, textsOf } from '../../link-vectors/person.ts';
import { key, listOf, model, shuffled, randomFrom, standingNames, verify } from './people.ts';

const file = JSON.parse(readFileSync(PERSON_VECTORS_FILE, 'utf8'));
const entry = (n: number): Entry => file.entries[n].entry;
/** Who signs an entry, each with the signature: the one whose text comes first stands first. */
const signers = (one: Entry): Array<[pub: string, sig: string]> => (one.t === 'open' ? [[one.root, one.yes], [one.key, one.sig]] : one.t === 'add' ? [[one.by, one.yes], [one.key, one.sig]] : [[one.by, one.sig]]);

test('the committed test cases are what the shared code gives today', async () => {
  assert.deepEqual(JSON.parse(JSON.stringify(await personVectors())), file);
});

test('every entry holds as the file says, over the texts it names; every refused one is refused', () => {
  for (const { entry: one, texts, holds } of file.entries) {
    assert.equal(Boolean(entryOk(one, verify)), holds);
    if (!holds) continue;
    assert.deepEqual(textsOf(one), texts);
    for (const [i, [pub, sig]] of signers(one).entries()) assert.equal(verify(fromB64url(pub), texts[i], fromB64url(sig)), true);
  }
  assert.ok(file.refused.length >= 42);
  for (const { why, entry: one } of file.refused) assert.equal(entryOk(one, verify), undefined, why);
  const shapes = file.refused.slice(file.refused.findIndex(({ why }: { why: string }) => why === 'R in a second spelling'));
  assert.ok(shapes.length >= 21);
  for (const { why, entry: one } of shapes) for (const [i, [pub, sig]] of signers(one).entries()) assert.equal(verify(fromB64url(pub), textsOf(one)[i], fromB64url(sig)), true, `${why}: refused for its shape alone`);
});

test('the key of small order and the signature that begins with one are refused by the rule itself: libraries do not agree on them', () => {
  const [weak, begins] = ['a key of small order', 'a signature that begins with'].map((start) => file.refused.find(({ why }: { why: string }) => why.startsWith(start)).entry);
  assert.deepEqual([isKey(weak.by), isSig(weak.sig)], [false, true]);
  assert.deepEqual([isKey(begins.by), isSig(begins.sig)], [true, false]);
  for (const one of [weak, begins]) assert.equal(entryOk(one, () => true), undefined);
});

test('Same list everywhere: of the signatures on which libraries do not agree only the ordinary one holds, whatever the library says', () => {
  assert.deepEqual(file.library.map(({ holds }: { holds: boolean }) => holds), [true, ...Array(11).fill(false)]);
  for (const { why, key: pub, text, sig, exact, holds } of file.library) {
    assert.deepEqual([isKey(pub), isSig(sig)], [true, true], why);
    assert.equal(verify(fromB64url(pub), text, fromB64url(sig)), exact, why); // what the library here says to it
    for (const library of [verify, () => true]) assert.equal(signedBy(library, pub, text, sig), holds, why);
    assert.equal(signedBy(() => false, pub, text, sig), false, 'and never against the library');
  }
});

test('the meeting server and the app agree on what is a key and what is a signature', () => {
  for (const [text, is] of Object.entries(file.spelling.keys)) assert.deepEqual([isKey(text), server.isPersonKey(text)], [is, is], text);
  for (const [text, is] of Object.entries(file.spelling.signatures)) assert.deepEqual([isSig(text), server.isPersonSig(text)], [is, is], text);
  for (const text of [undefined, null, 5, {}, ['A']]) assert.deepEqual([server.isPersonKey(text), server.isPersonSig(text)], [false, false]);
});

test('the lists are the model\'s, in any order', () => {
  const random = randomFrom(5);
  for (const { why, entries, kept, ever, in: now } of file.lists) {
    const given: Entry[] = entries.map(entry);
    for (let i = 0; i < 5; i++) {
      const list = listOf(shuffled(given, random));
      assert.equal(list.length, kept, why);
      assert.deepEqual(standingNames(list), { ever, in: now }, why);
      assert.deepEqual([...model(list)].sort(), now.map((name: string) => key(name).pub).sort(), why);
    }
  }
});

// Written here by hand, from the design: the file itself comes out of the code it checks.
test('who joins, who does not, and what a device says to another one', () => {
  assert.deepEqual(file.joins.map(({ list }: { list: unknown }) => (Array.isArray(list) ? 'in' : list)),
    ['in', 'refused', 'refused', 'refused', 'refused', 'refused', 'in', 'removed', 'removed', 'in', 'in', 'refused']);
  const names = (n: number) => standingNames(file.joins[n].list.map(entry)).in;
  assert.deepEqual([names(0), names(6), names(9)], [['A', 'B', 'C', 'N'], ['A', 'N'], ['A', 'B', 'C', 'N']]);
  const signs = ({ says }: { says: { list?: number[]; removal?: number } | null }) => (!says ? undefined : says.list ? says.list.length : key('A').pub === (entry(says.removal!) as { by: string }).by ? 'A' : 'D');
  assert.deepEqual(file.gives.map(signs), [3, undefined, 'A', 'D', 'A', undefined, 1, undefined, undefined, 'A']);
  assert.deepEqual(file.takes.map(({ in: now, refused }: { in: string[] | null; refused: number | null }) => (now ? `${now.join('')} ${refused}` : now)),
    ['ABCD 0', null, null, null, 'AC 0', null, 'ABCE 1', 'AB 0', 'ABC 0', 'AC 0', 'ABC 0', 'AB 0']);
  assert.deepEqual(file.asks.map(({ falls, out, stay }: { falls: Array<{ key: string; by: string }>; out: string[]; stay: string[] }) => [falls.map(({ key: one, by }) => by + one).join(' '), [...out].sort().join(''), [...stay].sort().join('')]), [
    ['BC BE CD', 'BCDE', ''], ['BC BE CD', 'BDE', 'C'], ['BC BE CD', 'BCE', 'D'], ['BC BE CD', 'B', 'CDE'], ['', 'A', ''], ['BC BD', 'BCD', ''],
  ]);
});

test('the meeting server takes the proofs and gives the same person', () => {
  for (const { key: name, proof } of file.proofs) {
    const { pub } = key(name);
    assert.ok(proofOk(proof, pub, verify));
    const person = server.personOf(proof, fingerprintOf(fromB64url(pub)));
    assert.ok(person);
    assert.equal(person.long, file.people[0].long);
    assert.equal(person.number, file.people[0].number);
  }
});

test('a proof is judged signature by signature, and the meeting server takes every one the app takes', () => {
  assert.deepEqual(file.shown.map(({ holds }: { holds: boolean }) => holds), [true, true, true, true, ...Array(13).fill(false)]);
  for (const { why, key: pub, proof, holds } of file.shown) {
    assert.equal(Boolean(proofOk(proof, pub, verify)), holds, why);
    if (holds) assert.equal(server.personOf(proof, fingerprintOf(fromB64url(pub)))?.long, file.people[0].long, why);
  }
});

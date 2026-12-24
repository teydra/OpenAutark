// The proof a device shows the meeting server (My ID, 23.12.2026). The server has its own check (services/remote-relay), so the
// two are held against each other here: what one takes the other takes, and what one refuses the other refuses.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fingerprintOf, fromB64url } from '../../../src/runtime/devices/keys.ts';
import { validRemoteId } from '../../../src/shared/model/remote.ts';
import { addText, isPersonNumber, longOf, MAX_LINKS, openText, personNumberOf, proofOf, proofOk, type PersonProof } from '../../../src/shared/person/index.ts';
import * as server from '../../../../../services/remote-relay/src/numbers.ts';
import { fromPointOne } from '../../link-vectors/odd-signatures.ts';
import { add, key, listOf, open, said, verify, type Key } from './people.ts';

const R = key('R');
/** Both answers for one proof; they must be the same one. */
async function both(value: unknown, device: string): Promise<PersonProof | undefined> {
  const mine = proofOk(value, device, verify);
  const theirs = server.personOf(value, fingerprintOf(fromB64url(device)));
  assert.deepEqual(mine, theirs && { root: theirs.root, links: theirs.links }, `not the same answer: ${JSON.stringify(value)?.slice(0, 300)}`);
  if (theirs) {
    assert.equal(await longOf(mine!.root), theirs.long);
    assert.equal(await personNumberOf(theirs.long), theirs.number);
  }
  return mine;
}
const row = (n: number): Key[] => ['A', ...Array.from({ length: n - 1 }, (_, i) => `row ${i}`)].map(key);
const chain = (keys: Key[]) => listOf([open(R, keys[0]), ...keys.slice(1).map((next, i) => add(R, keys[i], next))]);

test('the proof out of the list is one the server takes, for every device in it', async () => {
  const list = listOf(said('R:A A+B A+C B+D D+E'));
  for (const name of 'ABCDE') {
    const proof = proofOf(list, key(name).pub);
    assert.ok(proof, name);
    assert.ok(await both(proof, key(name).pub), name);
    assert.ok(await both(JSON.parse(JSON.stringify(proof)), key(name).pub));
  }
  assert.equal(proofOf(list, key('X').pub), undefined);
  assert.equal(proofOf(list, key('E').pub)!.links.length, 4);
});

test('32 devices in a row are taken, 33 are not', async () => {
  const keys = row(MAX_LINKS + 1);
  const list = chain(keys);
  assert.equal(MAX_LINKS, server.MAX_PERSON_LINKS);
  assert.ok(await both(proofOf(list, keys[MAX_LINKS - 1].pub), keys[MAX_LINKS - 1].pub));
  assert.equal(proofOf(list, keys[MAX_LINKS].pub), undefined);
  const long: PersonProof = { root: R.pub, links: list.map((entry) => ({ pub: (entry as { key: string }).key, sig: (entry as { yes: string }).yes, ...(entry.t === 'add' ? { join: entry.join } : {}) })) };
  assert.equal(await both(long, keys[MAX_LINKS].pub), undefined);
});

test('a proof that is changed in any place is refused by both', async () => {
  const [A, B, C, X] = ['A', 'B', 'C', 'X'].map(key);
  const proof = proofOf(chain([A, B, C]), C.pub)!;
  const bad: Array<[string, unknown]> = [
    ['another device\'s', { ...proof, links: proof.links.slice(0, 2) }],
    ['a step left out', { ...proof, links: [proof.links[0], proof.links[2]] }],
    ['the first step left out', { ...proof, links: proof.links.slice(1) }],
    ['steps the other way round', { ...proof, links: [proof.links[1], proof.links[0], proof.links[2]] }],
    ['another root', { ...proof, root: X.pub }],
    ['no steps', { ...proof, links: [] }],
    ['a step that is nothing', { ...proof, links: [null, ...proof.links] }],
    ['the last one is nothing', { ...proof, links: [...proof.links, null] }],
    ['links is no list', { ...proof, links: { length: 1, 0: proof.links[0] } }],
    ['no root', { links: proof.links }],
    ['a signature by the device itself', { root: R.pub, links: [{ pub: C.pub, sig: C.sign(openText(R.pub, C.pub)) }] }],
    ['a signature by a stranger', { root: R.pub, links: [...proof.links.slice(0, 2), { ...proof.links[2], sig: X.sign(addText(R.pub, B.pub, C.pub, proof.links[2].join!)) }] }],
  ];
  for (const [step, link] of proof.links.entries()) for (const [name, value] of Object.entries(link)) {
    const text = value as string;
    for (const other of [undefined, null, 5, '', text.slice(0, -1), `${text}A`, `${text}=`, (text[0] === 'A' ? 'B' : 'A') + text.slice(1), 'A'.repeat(500), [text], ' ']) {
      bad.push([`links[${step}].${name} is ${String(other).slice(0, 20)}`, { ...proof, links: proof.links.map((one, i) => (i === step ? { ...one, [name]: other } : one)) }]);
    }
  }
  for (const [why, value] of bad) assert.equal(await both(value, C.pub), undefined, why);
  for (const value of [undefined, null, 0, '', 'proof', [], [proof], {}]) assert.equal(await both(value, C.pub), undefined);
});

test('Same answer everywhere: a proof is judged by its keys and signatures, never by what a library makes of them', async () => {
  const [A, B] = ['A', 'B'].map(key);
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const loose = (text: string): string => text.slice(0, -1) + letters[letters.indexOf(text.at(-1)!) + 1];
  const proof = proofOf(chain([A, B]), B.pub)!;
  const bad: Array<[string, unknown]> = [
    ['another spelling of the root', { ...proof, root: loose(R.pub) }],
    ['another spelling of a key', { ...proof, links: [{ ...proof.links[0], pub: loose(A.pub) }, proof.links[1]] }],
    ['another spelling of a signature', { ...proof, links: [proof.links[0], { ...proof.links[1], sig: loose(proof.links[1].sig) }] }],
    ['a root of small order', { ...proof, root: `AQ${'A'.repeat(41)}` }],
    ['a signature that begins with a point of small order', { ...proof, links: [proof.links[0], { ...proof.links[1], sig: fromPointOne(A, addText(R.pub, A.pub, B.pub, proof.links[1].join!)) }] }],
  ];
  for (const [why, value] of bad) {
    assert.equal(await both(value, B.pub), undefined, why);
    assert.equal(proofOk(value, B.pub, () => true), undefined, `${why}, whatever the library says`);
  }
  assert.equal(proofOk(proof, loose(B.pub), () => true), undefined);
});

test('both take a shorter join value than the list does, and leave out what does not belong into a proof', async () => {
  const [A, B] = ['A', 'B'].map(key);
  const proof = proofOf(chain([A, B]), B.pub)!;
  const short = { root: R.pub, links: [proof.links[0], { pub: B.pub, join: 'x', sig: A.sign(addText(R.pub, A.pub, B.pub, 'x')) }] };
  assert.ok(await both(short, B.pub), 'a short join value: the server takes it, the list does not');
  const signed = (join: string): PersonProof => ({ root: R.pub, links: [proof.links[0], { pub: B.pub, join, sig: A.sign(addText(R.pub, A.pub, B.pub, join)) }] });
  assert.ok(await both(signed('x'.repeat(64)), B.pub));
  for (const join of ['', 'x'.repeat(65), 'x y', 'x|y', 'x=', 'x\n', 'é']) assert.equal(await both(signed(join), B.pub), undefined, `signed, but no join value: ${JSON.stringify(join)}`);
  assert.deepEqual(await both({ ...proof, more: 1, links: proof.links.map((link) => ({ ...link, more: 1 })) }, B.pub), proof, 'fields it does not know are left out');
  assert.deepEqual(await both({ ...proof, links: [{ ...proof.links[0], join: 'first has none' }, proof.links[1]] }, B.pub), proof);
});

test('the number: the server\'s nine digits, and no other kind of ID', async () => {
  for (let i = 0; i < 60; i++) {
    const long = await longOf(key(`person ${i}`).pub);
    const number = await personNumberOf(long);
    assert.equal(number, server.personNumberOf(long));
    assert.equal(isPersonNumber(number), true);
    assert.equal(validRemoteId(number), false, 'an older kind of ID never looks like it');
    for (let end = 0; end < 10; end++) {
      const digits = number.slice(0, 8) + end;
      assert.equal(isPersonNumber(digits), server.isPersonNumber(digits));
      assert.equal(isPersonNumber(digits), digits === number);
    }
  }
  for (const digits of ['', '12345678', '1234567890', '12345678x', ' 23456789', '123456789\n']) assert.equal(isPersonNumber(digits), false);
});

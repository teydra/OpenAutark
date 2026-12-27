// What the app takes from the meeting server's answer about a person's number (rendezvous/relay-wire.ts personIn): up to eight
// devices with the signatures that lead to them, each one checked, because joining asks the first that answers. What a company's
// search takes (entriesIn) stays as it was.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_LIMITS } from '../../../../../services/remote-relay/src/limits.ts';
import { entriesIn, personIn } from '../../../src/runtime/devices/rendezvous/relay-wire.ts';
import { boxText, newBox } from '../../../src/shared/link/index.ts';
import { longOf, MAX_LINKS, personNumberOf, proofOf, type Entry } from '../../../src/shared/person/index.ts';
import { add, key, listOf, open, type Key } from '../person/people.ts';

const R = key('R');
const digitsOf = async (root: Key): Promise<string> => personNumberOf(await longOf(root.pub));
const own = Array.from({ length: 10 }, (_, i) => key(`own ${i}`));
/** The first lets all others in. */
const list = (root = R): Entry[] => [open(root, own[0]), ...own.slice(1).map((next) => add(root, own[0], next))];

/** One device as the server names it; `signer`: who signed its box key. */
async function named(device: Key, entries: readonly Entry[] = list(), signer = device) {
  const { pub: box } = await newBox();
  return { pub: device.pub, box, boxSig: signer.sign(boxText(box)), links: proofOf(listOf(entries), device.pub)!.links };
}
const pubs = (found: Awaited<ReturnType<typeof personIn>>): string[] => found?.devices.map(({ pub }) => pub) ?? [];

test('up to eight devices come with their root key and links, a ninth does not', async () => {
  const entries = await Promise.all(own.map((device) => named(device)));
  const found = await personIn({ t: 'found', root: R.pub, entries }, await digitsOf(R));
  assert.equal(found?.root, R.pub);
  assert.deepEqual(pubs(found), own.slice(0, 8).map(({ pub }) => pub));
  assert.deepEqual(found!.devices.map(({ box, links }) => ({ box, links })), entries.slice(0, 8).map(({ box, links }) => ({ box, links })));
  assert.match(found!.devices[0].fp, /^[0-9a-f]{64}$/);
});

test('an answer for other digits than those asked for is nobody', async () => {
  const other = key('S');
  const entries = [await named(own[0], list(other))];
  assert.deepEqual(pubs(await personIn({ root: other.pub, entries }, await digitsOf(other))), [own[0].pub]);
  assert.equal(await personIn({ root: other.pub, entries }, await digitsOf(R)), undefined);
});

test('a device that this root key does not lead to is left out, and the others stay', async () => {
  const stranger = key('stranger');
  const good = await named(own[1]);
  const elsewhere = await named(stranger, [open(key('S'), stranger)]);
  const borrowed = { ...(await named(stranger, [open(R, stranger)])), links: good.links };
  const answer = { root: R.pub, entries: [elsewhere, borrowed, good] };
  assert.deepEqual(pubs(await personIn(answer, await digitsOf(R))), [own[1].pub]);
});

test('a box key that the device did not sign is left out: the server could read what is sealed to it', async () => {
  const answer = { root: R.pub, entries: [await named(own[0], list(), key('the server')), await named(own[1])] };
  assert.deepEqual(pubs(await personIn(answer, await digitsOf(R))), [own[1].pub]);
});

test('a chain that is too long, the same device again and what is no device at all do not count', async () => {
  const chain = Array.from({ length: MAX_LINKS + 1 }, (_, i) => key(`chain ${i}`));
  const entries = [open(R, chain[0]), ...chain.slice(1).map((next, i) => add(R, chain[i], next))];
  const last = await named(chain[MAX_LINKS - 1], entries);
  assert.equal(last.links.length, MAX_LINKS);
  const over = { ...(await named(chain[MAX_LINKS], [open(R, chain[MAX_LINKS])])), links: [...last.links, { pub: chain[MAX_LINKS].pub, sig: last.links[0].sig, join: 'x' }] };
  const answer = { root: R.pub, entries: [null, 'text', {}, { ...last, pub: 'a'.repeat(60_000) }, { ...last, box: 'a'.repeat(60_000) }, over, last, last] };
  assert.deepEqual(pubs(await personIn(answer, await digitsOf(R))), [chain[MAX_LINKS - 1].pub]);
});

test('an answer is whole only when the server had room for everybody: fewer than it names behind one address', async () => {
  const entries = await Promise.all(own.map((device) => named(device)));
  const whole = async (named: unknown[]) => (await personIn({ root: R.pub, entries: named }, await digitsOf(R)))?.whole;
  assert.deepEqual([await whole(entries.slice(0, 1)), await whole(entries.slice(0, 3)), await whole(entries.slice(0, 4)), await whole(entries)], [true, true, undefined, undefined]);
  assert.equal(await whole([...entries.slice(0, 3), {}]), undefined, 'one that does not count here took its room all the same');
});

test('what the app takes for a full address is what the meeting server names behind one at most', async () => {
  const most = DEFAULT_LIMITS.maxNamedPerAddress;
  const entries = await Promise.all(own.slice(0, most).map((device) => named(device)));
  assert.equal(entries.length, most, 'this test has too few devices for the limit of the server');
  const whole = async (count: number) => (await personIn({ root: R.pub, entries: entries.slice(0, count) }, await digitsOf(R)))?.whole;
  assert.deepEqual([await whole(most - 1), await whole(most)], [true, undefined], 'MAX_BEHIND_ONE (relay-wire.ts) and maxNamedPerAddress (limits.ts of the meeting server) are one number');
});

test('nobody online, and an answer without a root key, are nobody', async () => {
  const digits = await digitsOf(R);
  for (const answer of [{ entries: [] }, { root: R.pub, entries: [] }, { entries: [await named(own[0])] }, { root: 7, entries: [await named(own[0])] }, { root: R.pub }]) {
    assert.equal(await personIn(answer, digits), undefined);
  }
});

test('what a company gets stays as it was: four devices, without root key and links', async () => {
  const entries = await Promise.all(own.map((device) => named(device)));
  const found = await entriesIn({ root: R.pub, entries });
  assert.deepEqual(found.map((entry) => Object.keys(entry)), Array.from({ length: 4 }, () => ['fp', 'pub', 'box']));
});

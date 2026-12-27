// The committed test cases of how a person's own devices talk with each other (test/link-vectors/person-line-v1.json) are what the
// PC's code does today, and a few values are worked out here a second time with nothing but node:crypto, by the text of the design:
// a mistake of the PC must not go into the apps for Android and iPhone by way of this file.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac, createPrivateKey, createPublicKey, sign, verify, type KeyObject } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { LINE_VECTORS_FILE, lineVectors } from '../../link-vectors/person-line.ts';

const text = readFileSync(LINE_VECTORS_FILE, 'utf8');
const file = JSON.parse(text);
type Keys = Record<string, { seed: string; pub: string; fp: string }>;
const keys: Keys = file.keys;
const sha = (value: string | Buffer) => createHash('sha256').update(value);
const raw = (b64url: string): Buffer => Buffer.from(b64url, 'base64url');
/** An Ed25519 key from its 32 bytes: the fixed bytes before them are what every such key file begins with. */
const secretOf = (name: string): KeyObject => createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), Buffer.from(keys[name]!.seed, 'hex')]), format: 'der', type: 'pkcs8' });
const publicOf = (pub: string): KeyObject => createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), raw(pub)]), format: 'der', type: 'spki' });
const named = (group: string, name: string) => file[group].find((one: { name: string }) => one.name === name) ?? assert.fail(`no case ${name}`);

test('the committed file is what the code gives today, to the letter, and small enough to read', async () => {
  assert.equal(await lineVectors(), text);
  assert.ok(text.length < 300_000);
});

test('no two cases of a group have the same name, and those that guard something are many', () => {
  const marks = { stranger: 0, 'locked-out': 0, cut: 0 } as Record<string, number>;
  for (const group of ['messages', 'patience', 'whom', 'dial', 'near', 'meeting', 'find', 'further']) {
    const names = file[group].map((one: { name: string }) => one.name);
    assert.equal(new Set(names).size, names.length, group);
    for (const { guards } of file[group]) if (guards) marks[guards]!++;
  }
  assert.ok(marks.stranger! >= 5 && marks['locked-out']! >= 5 && marks.cut! >= 3, JSON.stringify(marks));
});

test('second way: each key, the id of each entry and the digest of a list', () => {
  for (const [name, { pub, fp }] of Object.entries(keys)) {
    assert.equal(createPublicKey(secretOf(name)).export({ format: 'jwk' }).x, pub, name);
    assert.equal(sha(raw(pub)).digest('hex'), fp, name);
  }
  const textOf = (e: Record<string, any>): string => ({
    open: () => `wf-person-open-v1|${e.root}|${e.key}`, add: () => `wf-person-add-v1|${e.root}|${e.by}|${e.key}|${e.join}`,
    remove: () => `wf-person-remove-v1|${e.root}|${e.by}|${e.out.join(',')}|${e.stay.join(',')}`, leave: () => `wf-person-leave-v1|${e.root}|${e.by}`,
  } as Record<string, () => string>)[e.t]!();
  for (const { id, entry } of file.entries) assert.equal(sha(textOf(entry)).digest('base64url'), id);
  for (const { list, digest } of file.digests) {
    const ids = list.map((n: number) => file.entries[n].id).sort((a: string, b: string) => (a < b ? -1 : 1));
    assert.equal(sha(ids.join('\n')).digest('base64url'), digest);
  }
});

test('second way: an answer goes only to an ask that came, once, and never to a device that is out', () => {
  let looked = 0;
  for (const { name, holds, peer, steps } of file.further) {
    const open = new Set<string>();
    let out = holds.some((n: number) => file.entries[n].entry.out?.includes(keys[peer]!.pub));
    for (const { gets, learns, says } of steps) {
      if (learns) out = learns.some((n: number) => file.entries[n].entry.out?.includes(keys[peer]!.pub));
      const heard = gets && JSON.parse(gets);
      if (heard && heard.t !== 'answer' && typeof heard.id === 'string') open.add(heard.id);
      if (out) assert.deepEqual(says, [], name);
      for (const { t, id, b, no } of says.map((one: string) => JSON.parse(one)) as Record<string, unknown>[]) {
        if (t !== 'answer') continue;
        assert.ok(open.delete(id as string), name);
        assert.ok(b === undefined || no === undefined, name);
        looked++;
      }
    }
  }
  assert.ok(looked >= 10);
});

const pairs = (a: string, b: string, turn: number): string => sha(`${a < b ? a : b}\n${a < b ? b : a}\n${turn}`).digest('hex');

test('second way: how two devices are drawn, and one whole turn of a crowd', () => {
  assert.equal(sha('a\nb\n7').digest('hex'), file.draws[0].hash);
  for (const { one, other, turn, hash } of file.draws) assert.equal(pairs(one, other, turn), hash);
  const { me, at, list, pins } = named('whom', 'a crowd, today: the devices known for long stay');
  const all = new Set<string>(list.flatMap((n: number) => file.sketches[n].replace(/^R:/, '').split('+')));
  all.delete(me);
  assert.ok(all.size > 64);
  assert.equal(pins.length, 64);
  const drawn = [...all].filter((name) => !pins.slice(0, 32).includes(name));
  const value = (name: string): string => pairs(keys[me]!.pub, keys[name]!.pub, Math.floor(at / 600_000));
  drawn.sort((a, b) => (value(a) < value(b) ? -1 : 1));
  assert.deepEqual(new Set(pins.slice(32)), new Set(drawn.slice(0, 32)));
});

test('second way: the check value of every question and answer in the own network', () => {
  let looked = 0;
  for (const { me, long, events } of file.near) for (const { then = [] } of events) for (const { says } of then) {
    if (!says) continue;
    const { v, t, n, p, m } = JSON.parse(says);
    assert.equal(v, 1);
    assert.equal(createHmac('sha256', long).update(`wf-my-id-near-v1|${t}|${n}|${p}|${keys[me]!.fp}`).digest('base64url'), m);
    looked++;
  }
  assert.ok(looked >= 50);
});

test('second way: what a device signs for the meeting server', () => {
  let looked = 0;
  for (const { me, events, happens } of file.meeting) {
    const challenges = events.filter(({ gets }: { gets?: string }) => gets?.includes('"challenge"')).map(({ gets }: { gets: string }) => JSON.parse(gets).n);
    for (const { says } of happens) {
      if (!says?.startsWith('{"t":"hello"')) continue;
      const { pub, sig, box, boxSig } = JSON.parse(says);
      assert.equal(pub, keys[me]!.pub);
      assert.ok(challenges.some((n: string) => sign(null, Buffer.from(`wf-relay-v1|hello|${n}`), secretOf(me)).toString('base64url') === sig));
      assert.ok(verify(null, Buffer.from(`wf-relay-v1|box|${box}`), publicOf(pub), raw(boxSig)));
      looked++;
    }
  }
  assert.ok(looked >= 20);
});

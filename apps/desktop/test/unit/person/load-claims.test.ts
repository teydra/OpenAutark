// Real lists of test PCs. Nothing received from the old PC changes a list.
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import test from 'node:test';
import { removeText, type Entry } from '../../../src/shared/person/index.ts';
import { Claims } from '../../../src/runtime/person/companies/claims.ts';
import { Loads } from '../../../src/runtime/person/companies/loads.ts';
import { joins, meet, pc, removes } from './pcs.ts';

test('crossed removals: the old PC warns, including a later child, until this holder answers for exactly one key', async (t) => {
  const desk = await pc(t, 'desk'), old = await pc(t, 'old'), other = await pc(t, 'other');
  await desk.speaker.begin();
  await joins(old, desk);
  await joins(other, desk);
  meet(old, desk);
  const warning = removes(old, other.me);
  const first = removes(other, old.me);
  assert.ok(typeof warning === 'object' && typeof first === 'object');
  meet(desk, other);
  const questions = new Claims(desk.store);
  const before = desk.store.look().list;
  questions.warn(old.me, [{ ...warning, sig: first.sig }]);
  questions.warn(other.me, [warning]);
  assert.equal(questions.blocks(other.me), false);
  questions.warn(old.me, [warning]);
  assert.equal(questions.blocks(other.me), true);
  assert.deepEqual(desk.store.look().list, before);
  const later = await pc(t, 'later');
  await joins(later, other);
  meet(desk, other);
  const next = new Claims(desk.store);
  assert.equal(next.blocks(later.me), true);
  assert.equal(next.mine(other.me, later.me), false);
  assert.equal(next.mine(other.me, old.me), true);
  for (let i = 0; i < 50; i++) next.warn(old.me, [warning]);
  assert.equal(new Claims(desk.store).blocks(other.me), false);
  assert.deepEqual(next.waiting(), [{ key: later.me, by: old.me }]);
});

test('a late warning can name the holder above the asker; fifty old keys do not reopen an answered question', async (t) => {
  const desk = await pc(t, 'desk'), child = await pc(t, 'child');
  await desk.speaker.begin();
  await joins(child, desk);
  const local = desk.store.look();
  const root = local.root!, me = desk.me;
  const list: Entry[] = [...local.list!];
  const past = Array.from({ length: 51 }, () => {
    const { publicKey, privateKey } = generateKeyPairSync('ed25519');
    const by = publicKey.export({ format: 'jwk' }).x!;
    // Model the history as the holder has already checked it. Every new warning must still be signed.
    list.push({ t: 'add', root, by: me, key: by, join: '', yes: '', sig: '' }, { t: 'leave', root, by, sig: '' });
    const warn = (key: string) => ({
      t: 'remove', root, by, out: [key], stay: [],
      sig: sign(null, Buffer.from(removeText(root, by, [key], [])), privateKey).toString('base64url'),
    });
    return { by, warn };
  });
  const questions = new Claims({ companies: desk.store.companies, look: () => ({ ...local, list }) });
  const [first, ...others] = past;
  questions.warn(first.by, [...others.slice(0, 12).map((one) => one.warn(first.by)), first.warn(me)]);
  assert.deepEqual(questions.waiting(), [{ key: child.me, by: first.by }]);
  assert.ok(questions.mine(child.me, first.by));
  for (const { by, warn } of others) questions.warn(by, [warn(child.me)]);
  assert.equal(questions.blocks(child.me), false);
});

test('the holder tells a device that was off; no borrowed authors, duplicates, grants or notices older than 90 days', async (t) => {
  const desk = await pc(t, 'desk'), other = await pc(t, 'other');
  await desk.speaker.begin();
  await joins(other, desk);
  let changes = 0;
  const book = new Loads(desk.store, desk.now, () => { changes++; });
  const one = { id: 'm'.repeat(22), holder: desk.me, person: other.me, at: desk.now(), name: 'Laptop',
    company: 'Test', on: 'Desk', silent: ['Kitchen'], agent: 'Helper' };
  book.hear(other.me, [one]);
  assert.deepEqual(book.all(), []);
  const open = { ...one, unconfirmed: true };
  const there = new Loads(other.store, other.now, () => {});
  book.hear(desk.me, [open]);
  book.hear(desk.me, [{ ...open, at: one.at + 1 }]);
  assert.equal(changes, 1);
  assert.deepEqual(new Loads(desk.store, desk.now, () => {}).all(), [open], 'a restart keeps it');
  there.hear(desk.me, book.mine());
  assert.deepEqual(there.all(), [open]);
  book.hear(desk.me, [{ ...one, grant: 'discarded' }]);
  book.hear(desk.me, [one]);
  assert.equal(changes, 2, 'the receipt settles it');
  book.hear(desk.me, [open]);
  assert.deepEqual([changes, book.all()], [2, [one]], 'and nothing opens it again');
  there.hear(desk.me, book.mine());
  assert.deepEqual(there.mine(), []);
  assert.deepEqual(there.all(), [one]);
  other.day = 91;
  assert.deepEqual(there.all(), []);
});

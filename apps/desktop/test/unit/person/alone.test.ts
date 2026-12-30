// Whether a PC is alone, so that it may take a number without a question (person/alone.ts, beside.ts, start.ts besideHere).
// Whatever is not plainly "nobody beside me" is "maybe", and maybe means that the person is asked.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { alone, beforeIn, type Beside } from '../../../src/runtime/person/alone.ts';
import { besideIn, personIn } from '../../../src/runtime/person/beside.ts';
import { besideHere } from '../../../src/runtime/person/start.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { createNumbers } from '../../../src/runtime/numbers/index.ts';
import { clock, company as database, first } from '../numbers/rig.ts';
import { ONE, TWO } from './app.ts';

const me = { user: 1, device: 1 };
const here = { n: 1, user: 1 };
const says = (self: ReturnType<Beside['self']>, devices: ReturnType<Beside['devices']>): Beside => ({ self: () => self, devices: () => devices });

const third = { user: 1, device: 3 };
const mine = { n: 3, user: 1 };

test('before this one: PCs of the same person with a lower number that are still there, and nobody else\'s', () => {
  assert.deepEqual(beforeIn(says(me, [here])), { others: 0 });
  assert.deepEqual(beforeIn(says(third, [mine, { n: 2, user: 1, name: 'B' }, { n: 1, user: 1, kind: 'pc', name: 'A' }])), { others: 2, from: 'A' });
  assert.deepEqual(beforeIn(says(third, [mine, { n: 2, user: 1, removedAt: 5 }])), { others: 0 });
  assert.deepEqual(beforeIn(says(third, [mine, { n: 1, user: 2 }, { n: 2, user: 2 }])), { others: 0 });
});

test('a PC that came later waits for this one, a phone never begins, a browser is nobody', () => {
  assert.deepEqual(beforeIn(says(third, [mine, { n: 4, user: 1, kind: 'pc' }])), { others: 0, after: true });
  assert.deepEqual(beforeIn(says(third, [mine, { n: 1, user: 1, kind: 'phone' }])), { others: 0, after: true });
  assert.deepEqual(beforeIn(says(third, [mine, { n: 1, user: 1, kind: 'web' }])), { others: 0 });
});

test('of the PCs of one person at most one begins, whichever companies they share', () => {
  const orders = [[1, 2, 3], [1, 3, 2], [2, 1, 3], [2, 3, 1], [3, 1, 2], [3, 2, 1]];
  for (const x of orders) for (const y of orders) {
    const begins = [0, 1, 2].filter((pc) => alone([x, y].map((numbers) => beforeIn(says({ user: 1, device: numbers[pc]! }, numbers.map((n) => ({ n, user: 1, kind: 'pc' })))))));
    assert.ok(begins.length <= 1, JSON.stringify([x, y, begins]));
    if (x === y) assert.equal(begins.length, 1);
  }
});

test('a company that does not know which device this is does not say', () => {
  assert.equal(beforeIn(says(undefined, [here])), undefined);
  assert.equal(beforeIn(says(me, [])), undefined);
  assert.equal(beforeIn(says(me, [{ n: 1, user: 2 }])), undefined);
  assert.equal(beforeIn({ self: () => me, devices: () => { throw new Error('closed'); } }), undefined);
});

test('alone is a plain nobody in every company, and in one at least', () => {
  const [none, one] = [{ others: 0 }, { others: 1 }];
  assert.equal(alone([none]), true);
  assert.equal(alone([none, { others: 0, after: true }]), true);
  for (const not of [[], [one], [undefined], [none, one], [none, undefined], [undefined, none], [none, { others: 0, asks: true as const }]]) assert.equal(alone(not), false, JSON.stringify(not));
});

test('an entry among other people holds back no PC that comes first in a company of this person alone', () => {
  const leads = { others: 0, after: true, leads: true } as const;
  const unsure = { others: 1, from: 'Old', unsure: true } as const;
  assert.equal(alone([leads, unsure]), true);
  assert.equal(alone([{ others: 0 }, leads, unsure]), true);
  assert.equal(alone([leads, { ...unsure, asks: true }]), false, 'a lower one that is on is heard first');
  assert.equal(alone([leads, { ...unsure, asks: true }], true), true);
  for (const not of [[unsure], [{ others: 0 }, unsure], [{ others: 0, after: true as const }, unsure], [leads, { others: 1 }], [leads, unsure, { others: 1 }], [leads, unsure, undefined]]) assert.equal(alone(not, true), false, JSON.stringify(not));
});

test('a linked device without a number yet may be one of the person\'s own', () => {
  const db = database(ONE);
  const self = new DevicesRepo(db).self()!;
  const numbers = { self: () => me, devices: () => [{ ...here, key: self.publicKey }] } as unknown as Parameters<typeof besideHere>[0]['numbers'];
  assert.deepEqual(besideHere({ db, numbers }), { others: 0 });
  db.run(`INSERT INTO devices (id, name, kind, role, fingerprint, public_key, self, paired_at, allow) VALUES ('dev_new', 'New', 'pc', 'home', 'fp_new', 'key_new', 0, 5, '{}')`);
  assert.equal(besideHere({ db, numbers }), undefined);
  assert.equal(besideHere({ db, numbers: undefined } as never), undefined);
  db.close();
});

test('a device on hold still counts, until it is removed', () => {
  const db = database(TWO);
  const numbers = createNumbers({ db, clock });
  const other = numbers.deviceByRef(first)!;
  assert.deepEqual(besideHere({ db, numbers }), { others: 1, from: 'Tower' });
  numbers.hold!(new Map([[other.key!, {}]]));
  assert.equal(numbers.held!(other), true);
  assert.equal(numbers.devices().some(({ n }) => n === other.n), false); // the plain list leaves it out
  assert.equal(besideHere({ db, numbers })?.others, 1);
  numbers.hold!(new Map());
  db.run('UPDATE devices SET revoked_at = 5 WHERE id = ?', [first]);
  assert.deepEqual(besideHere({ db, numbers }), { others: 0 });
  db.close();
});

test('what another company wrote down counts only when it reads as a count, and a binding only when it names a person', (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'wf-beside-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const count = (text: string) => { writeFileSync(path.join(dir, 'my-id-beside.json'), text); return besideIn(dir); };
  const whose = (text: string) => { writeFileSync(path.join(dir, '.local-profile.json'), text); return personIn(dir); };
  assert.deepEqual([besideIn(dir), personIn(dir)], [undefined, undefined]);
  assert.deepEqual(count('{"v":1,"others":0}'), { others: 0 });
  assert.deepEqual(count('{"v":1,"others":1,"from":"Tower","there":true,"after":1,"twin":7}'), { others: 1, from: 'Tower', there: true });
  assert.deepEqual(count('{"v":1,"others":0,"after":true,"asks":true}'), { others: 0, after: true, asks: true });
  assert.deepEqual(count('{"v":1,"others":0,"after":true,"leads":true}'), { others: 0, after: true, leads: true });
  assert.deepEqual(count('{"v":1,"others":1,"unsure":true,"leads":1}'), { others: 1, unsure: true });
  count('{"v":1,"others":0,"after":true,"asks":true}');
  utimesSync(path.join(dir, 'my-id-beside.json'), 5, 5);
  assert.deepEqual(besideIn(dir), { others: 0, after: true }, 'who asked is long gone');
  for (const odd of ['', 'x', '0', 'null', '{"others":0}', '{"v":2,"others":0}', '{"v":1,"others":-1}', '{"v":1,"others":0.5}', '{"v":1,"others":"0"}', '{"v":1,"others":null}']) assert.equal(count(odd), undefined, odd);
  assert.equal(whose('{"id":"anna"}'), 'anna');
  assert.equal(whose('{"id":"anna","shown":"ben"}'), 'ben');
  assert.equal(whose('{"id":"legacy"}'), undefined); // 0.3.61 to 0.3.66 wrote it whoever the person was
  assert.equal(whose('{"id":"legacy","storeId":"legacy"}'), 'legacy');
  for (const odd of ['', 'x', 'null', '[]', '{}', '{"id":7}']) assert.equal(whose(odd), undefined, odd);
});

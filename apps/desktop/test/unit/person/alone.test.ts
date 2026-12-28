// Whether a PC is alone, so that it may take a number without a question (person/alone.ts, beside.ts, start.ts besideHere).
// Whatever is not plainly "nobody beside me" is "maybe", and maybe means that the person is asked.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { alone, othersOf, type Beside } from '../../../src/runtime/person/alone.ts';
import { besideIn, personIn } from '../../../src/runtime/person/beside.ts';
import { besideHere } from '../../../src/runtime/person/start.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { createNumbers } from '../../../src/runtime/numbers/index.ts';
import { clock, company as database, second } from '../numbers/rig.ts';
import { ONE, TWO } from './app.ts';

const me = { user: 1, device: 1 };
const here = { n: 1, user: 1 };
const says = (self: ReturnType<Beside['self']>, devices: ReturnType<Beside['devices']>): Beside => ({ self: () => self, devices: () => devices });

test('beside this one: devices of the same person that are still there, and nobody else\'s', () => {
  assert.equal(othersOf(says(me, [here])), 0);
  assert.equal(othersOf(says(me, [here, { n: 2, user: 1 }])), 1);
  assert.equal(othersOf(says(me, [here, { n: 2, user: 1, removedAt: 5 }])), 0);
  assert.equal(othersOf(says(me, [here, { n: 1, user: 2 }, { n: 2, user: 2 }])), 0);
});

test('a company that does not know which device this is does not say', () => {
  assert.equal(othersOf(says(undefined, [here])), undefined);
  assert.equal(othersOf(says(me, [])), undefined);
  assert.equal(othersOf(says(me, [{ n: 1, user: 2 }])), undefined);
  assert.equal(othersOf({ self: () => me, devices: () => { throw new Error('closed'); } }), undefined);
});

test('alone is a plain nobody in every company, and in one at least', () => {
  assert.equal(alone([0]), true);
  assert.equal(alone([0, 0]), true);
  for (const not of [[], [1], [undefined], [0, 1], [0, undefined], [undefined, 0]]) assert.equal(alone(not), false, JSON.stringify(not));
});

test('a linked device without a number yet may be one of the person\'s own', () => {
  const db = database(ONE);
  const self = new DevicesRepo(db).self()!;
  const numbers = { self: () => me, devices: () => [{ ...here, key: self.publicKey }] } as unknown as Parameters<typeof besideHere>[0]['numbers'];
  assert.equal(besideHere({ db, numbers }), 0);
  db.run(`INSERT INTO devices (id, name, kind, role, fingerprint, public_key, self, paired_at, allow) VALUES ('dev_new', 'New', 'pc', 'home', 'fp_new', 'key_new', 0, 5, '{}')`);
  assert.equal(besideHere({ db, numbers }), undefined);
  assert.equal(besideHere({ db, numbers: undefined } as never), undefined);
  db.close();
});

test('a device on hold still counts, until it is removed', () => {
  const db = database(TWO);
  const numbers = createNumbers({ db, clock });
  const other = numbers.deviceByRef(second)!;
  assert.equal(besideHere({ db, numbers }), 1);
  numbers.hold!(new Map([[other.key!, {}]]));
  assert.equal(numbers.held!(other), true);
  assert.equal(numbers.devices().some(({ n }) => n === other.n), false); // the plain list leaves it out
  assert.equal(besideHere({ db, numbers }), 1);
  numbers.hold!(new Map());
  db.run('UPDATE devices SET revoked_at = 5 WHERE id = ?', [second]);
  assert.equal(besideHere({ db, numbers }), 0);
  db.close();
});

test('what another company wrote down counts only when it reads as a count, and a binding only when it names a person', (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'wf-beside-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const count = (text: string) => { writeFileSync(path.join(dir, 'my-id-beside.json'), text); return besideIn(dir); };
  const whose = (text: string) => { writeFileSync(path.join(dir, '.local-profile.json'), text); return personIn(dir); };
  assert.deepEqual([besideIn(dir), personIn(dir)], [undefined, undefined]);
  assert.equal(count('{"v":1,"others":0}'), 0);
  for (const odd of ['', 'x', '0', 'null', '{"others":0}', '{"v":2,"others":0}', '{"v":1,"others":-1}', '{"v":1,"others":0.5}', '{"v":1,"others":"0"}', '{"v":1,"others":null}']) assert.equal(count(odd), undefined, odd);
  assert.equal(whose('{"id":"anna"}'), 'anna');
  assert.equal(whose('{"id":"anna","shown":"ben"}'), 'ben');
  assert.equal(whose('{"id":"legacy"}'), undefined); // 0.3.61 to 0.3.66 wrote it whoever the person was
  assert.equal(whose('{"id":"legacy","storeId":"legacy"}'), 'legacy');
  for (const odd of ['', 'x', 'null', '[]', '{}', '{"id":7}']) assert.equal(whose(odd), undefined, odd);
});

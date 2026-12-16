// The switch on a copy of a real employee's PC from before (one company, 02.12.2026) – company-4 on the owner's machine is
// one: its own company (its person `human`, eight agents, a person record, two CEO notebooks, three phones) that joined its
// employer's PC as an employee before P5. Runs only where AUTARK_SWITCH_DB names a copy of such a workforce.db (never the
// original: the test copies it again into a temp folder, migrates that copy and runs the real numbers island and the sync
// on it). A simulated CEO PC of the company carries the employer's PC's id and key (from the copy's own row) and a person
// record for the employee; the employer's PC was never linked through the version-vector sync, so it starts empty.
// Proven: the employee's PC takes the company's lists (its user is that person, its device the number the company gave
// it), its own users and devices land above the company's numbers, no number twice, every row it held is still there, no
// row of its own company goes to the CEO PC, and no id names two different things on the two devices.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Db, json } from '../../../src/runtime/db/database.ts';
import { record } from './sync-net.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { device, quiet, rowsOf, World } from './switch-rig.ts';

const SOURCE = process.env.AUTARK_SWITCH_DB;
/** Tables whose rows are per device or the sync's and numbers' own bookkeeping (they change by design). */
const OWN = new Set(['users', 'devices', 'feed', 'kv', 'stamp_counters', 'meta', 'sqlite_sequence']);

function copyOf(source: string): Db {
  const dir = mkdtempSync(path.join(tmpdir(), 'switch-copy-'));
  const target = path.join(dir, 'workforce.db');
  for (const suffix of ['', '-wal', '-shm']) if (existsSync(source + suffix)) copyFileSync(source + suffix, target + suffix);
  return new Db(target);
}

const dataTables = (db: Db): string[] => {
  const all = db.all<{ name: string; sql: string | null }>(`SELECT name, sql FROM sqlite_master WHERE type = 'table'`);
  const virtual = all.filter((table) => /^CREATE VIRTUAL TABLE/i.test(table.sql ?? '')).map((table) => table.name);
  return all.map((table) => table.name).filter((name) => !OWN.has(name) && !virtual.includes(name) && !virtual.some((owner) => name.startsWith(`${owner}_`)));
};

test('a copy of an employee\'s PC from before goes through the switch: the company\'s lists, nothing lost, no id twice', { skip: !SOURCE && 'AUTARK_SWITCH_DB names no copy of an employee PC\'s workforce.db' }, async (t) => {
  const world = new World();
  const started = Date.now();
  const e = device(world, '', { db: copyOf(SOURCE!), owner: 'Alex' }); // its own self row stays
  const migrated = Date.now() - started;
  const employer = e.repo.list({ kinds: ['pc'] }).find((row) => !row.self && row.joinedAs === 'employee');
  assert.ok(employer?.publicKey, 'the copy is an employee\'s PC from before: its employer\'s PC is stored');
  const facts = json<{ person?: { name?: string }; people?: Array<{ name?: string; ceo?: boolean }> }>(e.h.db.get<{ value: string }>(`SELECT value FROM kv WHERE ns = 'company.employer' AND key = 'facts'`)?.value ?? '{}', {});
  const person = 'per_employee001';
  const c = device(world, employer!.id, { key: employer!.publicKey, owner: facts.people?.find((one) => one.ceo)?.name ?? 'CEO', at: e.h.clock.now() });
  t.after(() => { c.stop(); e.stop(); });
  c.h.db.run(`INSERT INTO people (id, name, title, status, scopes, created_at, updated_at, joined_at) VALUES (?, ?, '', 'active', '{}', ?, ?, ?)`, [person, facts.person?.name ?? 'Employee', 1, 1, 1]);
  c.numbers.users();
  const self = e.repo.self()!;
  c.repo.upsert(record(self.id, { publicKey: self.publicKey, personId: person, pairedAt: employer!.pairedAt ?? 1, status: 'offline' }));
  const before = new Map(dataTables(e.h.db).map((table) => [table, rowsOf(e.h.db, table)]));
  const ownUsers = e.numbers.users().filter((user) => user.ref !== 'human').map((user) => user.ref);
  const ownDevices = e.numbers.devices({ withRemoved: true }).filter((entry) => entry.ref !== self.id).map((entry) => entry.ref!);

  const switching = Date.now();
  e.core.online(employer!.id);
  c.core.online(self.id);
  await quiet(world);
  for (let i = 0; i < 100 && !(new KvRepo(e.h.db).get('sync.pos', employer!.id) && new KvRepo(c.h.db).get('sync.pos', self.id)); i++) await new Promise((resolve) => setTimeout(resolve, 50));
  const took = Date.now() - switching;

  const alex = c.numbers.userOf(person)!.n;
  assert.deepEqual(e.numbers.self(), { user: alex, device: c.numbers.deviceByKey(self.publicKey!)!.n }, 'the person\'s user, the number the company gave it');
  for (const user of c.numbers.users()) assert.equal(e.numbers.user(user.n)?.ref, user.ref, `user ${user.n}: the company's`);
  const top = Math.max(...c.numbers.users().filter((user) => !ownUsers.includes(user.ref)).map((user) => user.n));
  for (const ref of ownUsers) assert.ok(e.numbers.userOf(ref)!.n > top, `${ref}: above the company's numbers`);
  for (const ref of ownDevices) assert.ok(e.numbers.deviceByRef(ref)!.n > 1, `${ref}: numbered in the company's list`);
  for (const pc of [c, e]) {
    const users = pc.numbers.users().map((user) => user.n);
    const devices = pc.numbers.devices({ withRemoved: true }).map((entry) => entry.n);
    assert.equal(new Set(users).size, users.length, `${pc.id}: one user per number`);
    assert.equal(new Set(devices).size, devices.length, `${pc.id}: one device per number`);
  }
  let rows = 0;
  for (const [table, kept] of before) {
    const now = rowsOf(e.h.db, table);
    for (const key of kept.keys()) { assert.ok(now.has(key), `${table} ${key}: still there`); rows++; }
  }
  for (const table of ['conversations', 'messages', 'tasks', 'agents']) {
    const here = rowsOf(e.h.db, table);
    for (const [key, row] of rowsOf(c.h.db, table)) {
      if (!here.has(key)) continue;
      assert.equal(JSON.parse(here.get(key)!).created_at, JSON.parse(row).created_at, `${table} ${key}: one thing under one id on both devices`);
    }
  }
  const leaked = c.h.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM conversations`)!.n;
  assert.equal(leaked, 0, 'no chat of its own company reached the CEO PC');
  assert.equal(e.numbers.user(1)?.name, c.numbers.user(1)?.name, 'the CEO by name on the employee\'s PC');
  for (const ref of ownUsers) {
    const there = c.numbers.userOf(ref);
    assert.deepEqual([there?.name, there?.status === 'removed'], [e.numbers.userOf(ref)?.name, false], `${ref}: named on the CEO PC, not a removed id`);
  }
  t.diagnostic(`migrated ${migrated} ms, switched and linked ${took} ms; ${rows} rows kept; users ${e.numbers.users().length}, devices ${e.numbers.devices({ withRemoved: true }).length}; self ${JSON.stringify(e.numbers.self())}`);
});

// 24.12.2026 (5.1.25): a PC that takes a company's lists brings its plan logins, and each stays its person's: who that is, is
// said by the company's list from then on (company/joined.ts). Real numbers on a real database.
// Owns: these assertions. Never: the pairing itself (remote/headless-join.test.ts) or the switch of a PC from before
// (devices/sync-switch.test.ts), which both come through here.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Account } from '../../../src/shared/model/providers.ts';
import { AccountRepo } from '../../../src/runtime/accounts/repo.ts';
import { anothersPlan, applySwitches } from '../../../src/runtime/accounts/switches.ts';
import { joinCompany } from '../../../src/runtime/company/joined.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { foundedHere } from '../../../src/runtime/devices/agents-come.ts';
import { markOrigin } from '../../../src/runtime/devices/sync/employee.ts';
import { createNumbers, type DeviceEntry, type UserEntry } from '../../../src/runtime/numbers/index.ts';
import { userHomes } from '../../../src/shared/model/my-id.ts';
import { T, clock } from '../numbers/rig.ts';
import { row } from '../accounts/harness.ts';

const [FOUNDER, BEA, CARL] = ['human', 'per_bea00001', 'per_carl0001'];
const user = (n: number, ref: string): UserEntry => ({ n, ref, kind: 'human', name: ref, role: 'ceo', status: 'active', addedAt: T + n });
const pc = (n: number, key: string, owner: number): DeviceEntry => ({ n, user: owner, kind: 'pc', name: key, key, commOnly: false, addedAt: T + 100 * n, ref: `dev_${key}` });
/** A company of three CEOs; this PC is its device 4, `owner`'s. `first`: the key of the company's first PC, which was removed since. */
const company = (owner: number, first = 'tower') => ({
  users: [user(1, FOUNDER), user(2, BEA), user(3, CARL)],
  devices: [{ ...pc(1, first, 1), removedAt: T + 500 }, pc(2, 'beas', 2), pc(3, 'carls', 3), pc(4, 'new', owner)],
});

/** A PC in a company of its own, with these plans. */
function own(plans: Record<string, Account['onlyFor'] | undefined>) {
  const db = new Db(':memory:');
  migrate(db);
  db.run(`INSERT INTO people (id, name, title, status, created_at, updated_at) VALUES ('human', '', 'CEO', 'active', ?, ?)`, [T, T]);
  db.run(`INSERT INTO devices (id, name, kind, role, fingerprint, public_key, self, allow) VALUES ('dev_new', 'Studio', 'pc', 'home', 'fp_new', 'new', 1, '{}')`);
  const numbers = createNumbers({ db, clock });
  assert.deepEqual(numbers.self(), { user: 1, device: 1 }, 'a company of its own');
  const repo = new AccountRepo(db);
  for (const [id, onlyFor] of Object.entries(plans)) repo.save(row(id, { provider: 'codex', auth: 'cli', thisPcOnly: true, ...(onlyFor ? { onlyFor } : {}) }));
  const words = () => Object.fromEntries(Object.keys(plans).map((id) => [id, repo.get(id)!.onlyFor]));
  const choose = (id: string, patch: { thisPcOnly: boolean; ceos?: boolean }) => {
    const [account, next] = [repo.get(id)!, repo.get(id)!];
    applySwitches(account, next, patch, { db, app: undefined, numbers }, T + 900);
    return next.onlyFor;
  };
  return { db, numbers, repo, words, choose, join: (owner: number, first?: string) => joinCompany(db, numbers, company(owner, first), { user: owner, device: 4 }) };
}

test('a second CEO\'s PC joins: its plans are hers there, not the founder\'s, and she alone says who uses them', () => {
  const here = own({ kept: { ref: FOUNDER, at: 5 }, first: { ref: FOUNDER, at: 0 }, opened: { was: FOUNDER, at: 7 }, nobodys: { at: 8 }, none: undefined });
  here.join(2);
  assert.deepEqual(here.numbers.self(), { user: 2, device: 4 });
  assert.deepEqual(here.words(), { kept: { ref: BEA, at: 5 }, first: { ref: BEA, at: 0 }, opened: { was: BEA, at: 7 }, nobodys: { at: 8 }, none: undefined });
  for (const id of ['kept', 'opened']) assert.equal(anothersPlan(here.repo.get(id)!, here.numbers), false, `${id}: hers to remove`);
  assert.deepEqual(here.choose('kept', { thisPcOnly: true, ceos: true }), { was: BEA, at: T + 900 }, '"CEOs" opens it');
  assert.deepEqual(here.choose('opened', { thisPcOnly: true }), { ref: BEA, at: T + 900 }, '"Only me" takes it back');
});

for (const on of [true, false]) {
  test(`the join notes that the company did not begin here, also for a PC let in again whose row names nobody (homes ${on ? 'on' : 'off'})`, (t) => {
    const was = userHomes.on;
    userHomes.on = on;
    t.after(() => { userHomes.on = was; });
    const here = own({});
    assert.equal(foundedHere(here.db), true);
    here.join(1);
    here.db.run('UPDATE devices SET added_by = NULL WHERE self = 1', []);
    assert.equal(foundedHere(here.db), false);
  });
}

test('the founder\'s next PC joins: nothing changes', () => {
  const here = own({ kept: { ref: FOUNDER, at: 5 }, opened: { was: FOUNDER, at: 7 } });
  here.join(1);
  assert.deepEqual(here.words(), { kept: { ref: FOUNDER, at: 5 }, opened: { was: FOUNDER, at: 7 } });
});

test('a plan the company gave a member\'s PC from before names the company\'s people already', () => {
  const here = own({ theirs: { was: FOUNDER, at: 5 }, mine: { was: FOUNDER, at: 5 } });
  markOrigin(here.db, { t: 'accounts', id: 'theirs' } as Parameters<typeof markOrigin>[1], 'dev_tower', T);
  here.join(2);
  assert.deepEqual(here.words(), { theirs: { was: FOUNDER, at: 5 }, mine: { was: BEA, at: 5 } });
});

test('a PC back in the same company as another person\'s keeps the names; in another company every plan it brings is its person\'s', () => {
  const plans = { beas: { ref: BEA, at: 5 }, founders: { was: FOUNDER, at: 6 } };
  const back = own({});
  back.join(2);
  for (const [id, onlyFor] of Object.entries(plans)) back.repo.save(row(id, { provider: 'codex', auth: 'cli', thisPcOnly: true, onlyFor }));
  const words = () => Object.keys(plans).map((id) => back.repo.get(id)!.onlyFor);
  back.join(3);
  assert.deepEqual(back.numbers.self(), { user: 3, device: 4 });
  assert.deepEqual(words(), [plans.beas, plans.founders], 'Bea\'s stays Bea\'s: Carl does not take it over with the PC');
  back.join(3, 'elsewhere');
  assert.deepEqual(words(), [{ ref: CARL, at: 5 }, { was: CARL, at: 6 }], 'the founder of the other company is somebody else');
});

test('the names change with the numbers or not at all', () => {
  const here = own({ kept: { ref: FOUNDER, at: 5 } });
  const run = here.db.run.bind(here.db);
  here.db.run = ((sql: string, ...rest: unknown[]) => { if (sql.startsWith('UPDATE accounts SET only_for')) throw new Error('disk full'); return (run as (...all: unknown[]) => unknown)(sql, ...rest); }) as typeof here.db.run;
  assert.throws(() => here.join(2), /disk full/);
  assert.deepEqual([here.numbers.self(), here.words()], [{ user: 1, device: 1 }, { kept: { ref: FOUNDER, at: 5 } }]);
});

// "Add to this device" on a PC that several people use (runtime/remote/profile-pc.ts followCompany): the company is added for
// the user of the company that asks, and for nobody when that one goes to somebody else in the same moment. Two made-up PCs
// (account-rig.ts); Kim is a second legacy profile of the same local user. A separately registered user cannot receive the company.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { addingSince } from '../../../src/runtime/remote/profile-pc.ts';
import { listCompanies } from '../../../src/runtime/root/companies.ts';
import { createForProfile, joinProfile, localProfile, profileEntries } from '../../../src/runtime/root/profiles.ts';
import { twoPcs } from './account-rig.ts';

/** On the Laptop: the person's first company, which asks, Kim's company-2 and one more of that person, company-3. */
async function shared(label: string, registered = false) {
  const { two, a2Dir, b } = await twoPcs(label);
  const app = two.app(a2Dir);
  const entries = () => profileEntries(app, listCompanies(app));
  const kim = localProfile(two.app(two.dir(createForProfile(app, entries(), { company: 'Kims', name: 'Kim', own: !registered }))))!.id;
  const person = localProfile(app)!.id;
  two.later('Studio');
  return {
    app, b, two, person, kim,
    add: () => two.offers(a2Dir).addHere(b),
    /** Another window says there that the company that asks is Kim's. */
    give: () => { joinProfile(app, entries(), kim); },
    users: () => entries().map((entry) => (entry.profile?.id === kim ? 'Kim' : entry.profile?.id === person ? 'person' : 'nobody')),
    /** Runs `work` once the add has begun, before its folder is made. */
    whenBegun: (work: () => void) => {
      const { deps } = two.offers(a2Dir) as unknown as { deps: { read(dir: string): string | null | undefined } };
      const { read } = deps;
      let due = true;
      deps.read = (dir) => {
        if (due && addingSince(app, b) !== undefined) { due = false; work(); }
        return read(dir);
      };
    },
  };
}

/** Exactly when the add asks for the owner record. */
function beforeOwnerWrite(t: TestContext, work: () => void): void {
  const { exec } = DatabaseSync.prototype;
  let due = true;
  t.mock.method(DatabaseSync.prototype, 'exec', function (this: DatabaseSync, sql: string) {
    if (due && sql === 'BEGIN IMMEDIATE') { due = false; work(); }
    exec.call(this, sql);
  });
}

test('a company added from the other PC goes to the user of the company that asked', async () => {
  const { add, users } = await shared('for-user');
  assert.deepEqual(await add(), { ok: true, id: 'company-4' });
  assert.deepEqual(users(), ['person', 'Kim', 'person', 'person']);
});

test('a different registered user cannot take the requesting company or its addition', async () => {
  const { give, add, users } = await shared('separate-user', true);
  assert.throws(give, { code: 'not_found' });
  assert.deepEqual(await add(), { ok: true, id: 'company-4' });
  assert.deepEqual(users(), ['person', 'Kim', 'person', 'person']);
});

for (const [moment, label] of [['as the add begins', 'given-early'], ['as its folder is made', 'given-late']] as const) {
  test(`the company that asked goes to somebody else ${moment}: nothing is added, no folder stays and the next tap works`, async (t) => {
    const { app, b, two, add, give, users, whenBegun } = await shared(label);
    let given = 0;
    const once = () => { given += 1; give(); };
    whenBegun(label === 'given-early' ? once : () => beforeOwnerWrite(t, once));
    await assert.rejects(add(), { code: 'unavailable', message: /could not be added now/ });
    assert.equal(given, 1);
    assert.deepEqual(users(), ['Kim', 'Kim', 'person']);
    assert.deepEqual(readdirSync(two.companies.dir).filter((name) => name.startsWith('.new-')), []);
    assert.equal(addingSince(app, b), undefined, 'the next tap does not wait for this one');
    assert.deepEqual(await add(), { ok: true, id: 'company-4' });
    assert.deepEqual(users(), ['Kim', 'Kim', 'person', 'Kim']);
  });
}

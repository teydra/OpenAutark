// A user's first company on a PC (runtime/root/profiles.ts, local-users.ts), stopped at any moment, as by a power cut: the next
// start finds everybody with exactly their own companies, and the next try makes the company.
// Owns: a temporary PC with Lou, whose two companies carry two different profile ids, and Kim, who was just added.
// Never: starts a window or a company, or uses a code of a real one.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { LOCAL_USERS_ON } from '../../../src/shared/model/local-user-picker.ts';
import { luhnDigit } from '../../../src/shared/model/remote.ts';
import { listCompanies } from '../../../src/runtime/root/companies.ts';
import { companiesOfUser, createLocalUser, listLocalUsers, openLocalUser, usersApart } from '../../../src/runtime/root/local-users.ts';
import { bind, bound, LEGACY, profileFile, type App } from '../../../src/runtime/root/person.ts';
import { createForLocalUser, joinForLocalUser, madeToJoin, profileLogins, saveProfile } from '../../../src/runtime/root/profiles.ts';
import { stoppedEverywhere } from './stopped.ts';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'autark-local-stopped-'));
after(() => rmSync(tmp, { recursive: true, force: true }));
const CODE = '12'.repeat(4) + luhnDigit('12'.repeat(4));

/** Every file below `roots` with what is in it. */
function files(...roots: string[]): Record<string, string> {
  return Object.fromEntries(roots.flatMap((root) => readdirSync(root, { recursive: true, encoding: 'utf8' }).map((rel) => path.join(root, rel)))
    .filter((file) => statSync(file).isFile()).sort().map((file) => [file, readFileSync(file, 'latin1')]));
}

function pc() {
  const first = path.join(mkdtempSync(path.join(tmp, 'pc-')), 'App');
  const dir = first + ' Companies';
  const at = (id: string | null): App => ({ companies: { first, dir }, dataDir: id === null ? first : path.join(dir, id) });
  const store = (id: string) => path.join(dir, 'logins', '.profiles', id);
  const [lou, older] = [randomUUID(), randomUUID()];
  for (const [id, person, storeId] of [[null, lou, lou], ['company-2', older, LEGACY]] as const) {
    mkdirSync(at(id).dataDir, { recursive: true });
    writeFileSync(path.join(at(id).dataDir, 'settings.json'), JSON.stringify({ profile: { name: 'Lou', company: 'Workshop' } }));
    bind(at(id).dataDir, { id: person, storeId });
  }
  saveProfile(at(null), 'Lou');
  mkdirSync(path.join(store(lou), 'example'), { recursive: true });
  writeFileSync(path.join(store(lou), 'example', 'plan'), 'a plan of Lou');
  const kim = createLocalUser(at(null), 'Kim').id;
  return {
    at, dir, store, lou, kim,
    lous: () => ({ ...files(first, path.join(dir, 'company-2'), store(lou)), card: readFileSync(profileFile(dir, lou), 'utf8') }),
    /** Whose each company is, as the picker shows it. */
    users: () => ({ lou: rows(lou), older: rows(older), kim: rows(kim) }),
  };
  function rows(id: string) { return openLocalUser(at(null), id).companies.map((entry) => entry.id); }
}

for (const work of ['create', 'join'] as const) {
  test(`a first company stopped at any moment is there or not, never somebody else's, and the next try works (${work})`, (t) => {
    usersApart.on = true;
    t.after(() => { usersApart.on = LOCAL_USERS_ON; });
    const inputFor = (kim: string) => (work === 'create' ? { profileId: kim, company: 'Kims' } : { profileId: kim, start: 'join' as const, code: CODE });
    let [without, withIt] = [0, 0];
    const places = stoppedEverywhere(() => {
      const p = pc();
      return { ...p, before: p.lous() };
    }, ({ at, kim }) => ({ work, app: at(null), input: inputFor(kim), on: true }), ({ at, dir, store, lou, kim, lous, users, before }, stopAt) => {
      const moment = `after a stop at change ${stopAt}`;
      const check = () => {
        const now = users();
        // Both of Lou's ids are Lou to the picker: no registration names either (local-users.ts).
        assert.deepEqual({ ...now, kim: [] }, { lou: [null, 'company-2'], older: [null, 'company-2'], kim: [] }, moment);
        assert.deepEqual(listCompanies(at(null)).map((entry) => entry.id), [null, 'company-2', ...now.kim], `no company without its user ${moment}`);
        for (const id of [null, 'company-2']) assert.deepEqual(companiesOfUser(at(id)).map((entry) => entry.id), [null, 'company-2'], moment);
        for (const id of now.kim) assert.deepEqual(companiesOfUser(at(id)).map((entry) => entry.id), now.kim, moment);
        assert.deepEqual(listLocalUsers(at(null)).filter(({ name }) => name === 'Kim').map(({ id }) => id), [kim], moment);
        assert.deepEqual(lous(), before, `Lou's folders are as they were ${moment}`);
        return now.kim;
      };
      const found = check();
      if (found.length) withIt += 1; else without += 1;
      if (!found.length) {
        const input = inputFor(kim);
        if (input.start) joinForLocalUser(at(null), input); else createForLocalUser(at(null), input);
      }
      const made = check();
      assert.equal(made.length, 1, `one company ${moment}`);
      if (found.length) assert.deepEqual(made, found);
      const company = at(made[0]!);
      const owner = bound(company)!;
      assert.equal(owner.id, kim);
      assert(![lou, LEGACY].includes(owner.storeId), `plans of its own ${moment}`);
      assert.equal(profileLogins(company), store(owner.storeId));
      assert.deepEqual(readdirSync(store(owner.storeId)), []);
      assert.equal(madeToJoin(company), work === 'join');
      for (const left of readdirSync(dir).filter((name) => name.startsWith('.new-'))) {
        assert(!Object.values(files(path.join(dir, left))).some((text) => text.includes(CODE)), `the code is nowhere but in Kim's folder ${moment}`);
      }
    });
    assert(places >= 10 && without > 0 && withIt > 0, `stopped at ${places} places, ${without} before the company was there, ${withIt} after`);
  });
}

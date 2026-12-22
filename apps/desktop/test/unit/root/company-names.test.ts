// CEO 21.12.2026 ("company-3 … soll nirgendswo mal verwendet werden"): how texts name the companies on this PC
// (shared/model/companies.ts companyNames / companiesNamed) – each by its own name; two of the same name by the day each
// was made, the time where both are of one day, the year where it is not this one, else the order they were made in;
// never by the folder. A name as given there finds its company again, "another …" the one that is not this; an old
// folder id still finds it without being offered. logins and person-memory are reserved folders, never a company.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { companiesNamed, companyNames, isCompanyId, isReservedFolder, nameKey, withNote, type CompanyEntry } from '../../../src/shared/model/companies.ts';

const NOW = Date.UTC(2026, 11, 21, 12);
const UTC = { now: NOW, timeZone: 'UTC' };
const entry = (label: string, folder: string, created?: number, current = false): CompanyEntry => ({ id: folder === 'first' ? null : folder, label, folder, current, ...(created ? { created } : {}) });

test('a unique name stays as it is; two of one name by the day each was made, never by folder', () => {
  const list = [entry('ORENDA Nachfolge GmbH', 'company-4', Date.UTC(2026, 10, 2)), entry('Teydra Lab', 'company-3', Date.UTC(2026, 11, 18, 9), true), entry('teydra lab', 'company-8', Date.UTC(2026, 11, 20, 15))];
  const names = companyNames(list, UTC);
  assert.deepEqual(names, ['ORENDA Nachfolge GmbH', 'Teydra Lab (created 18 Dec)', 'teydra lab (created 20 Dec)']);
  assert.doesNotMatch(names.join(' '), /company-\d/);
});

test('the same day adds the time; another year adds the year; no birth time or the same minute: the order they were made in', () => {
  assert.deepEqual(companyNames([entry('A', 'first', Date.UTC(2026, 11, 20, 9, 5)), entry('A', 'company-2', Date.UTC(2026, 11, 20, 17, 40))], UTC), ['A (created 20 Dec, 09:05)', 'A (created 20 Dec, 17:40)']);
  assert.deepEqual(companyNames([entry('A', 'first', Date.UTC(2025, 2, 3)), entry('A', 'company-2', Date.UTC(2026, 11, 20))], UTC), ['A (created 3 Mar 2025)', 'A (created 20 Dec)']);
  assert.deepEqual(companyNames([entry('A', 'first'), entry('A', 'company-2')], UTC), ['A (made first)', 'A (made second)']);
  const minute = Date.UTC(2026, 11, 20, 9, 5);
  assert.deepEqual(companyNames([entry('A', 'company-2', minute + 30_000), entry('A', 'first', minute)], UTC), ['A (made second)', 'A (made first)'], 'the same minute: by when it was made');
  assert.deepEqual(companyNames([entry('', 'company-2'), entry('B', 'company-3')], UTC), ['Unnamed company', 'B']);
});

test('a name as given finds its company again; "another …" leaves this one out; several of one plain name are several', () => {
  const list = [entry('Teydra Lab', 'company-3', Date.UTC(2026, 11, 18, 9), true), entry('Teydra Lab', 'company-8', Date.UTC(2026, 11, 20, 15)), entry('Side Shop', 'company-2')];
  const names = companyNames(list, UTC);
  const folders = (wanted: string) => companiesNamed(list, wanted, names).map((found) => found.folder);
  assert.deepEqual(folders('Teydra Lab (created 20 Dec)'), ['company-8']);
  assert.deepEqual(folders('teydra lab, created 20 dec'), ['company-8'], 'case, comma and brackets do not matter');
  assert.deepEqual(folders('Teydra Lab 18 Dec'), ['company-3']);
  assert.deepEqual(folders('another Teydra Lab'), ['company-8']);
  assert.deepEqual(folders('the other Teydra Lab'), ['company-8']);
  assert.deepEqual(folders('Teydra Lab'), ['company-3', 'company-8'], 'the plain name: both – the caller asks which');
  assert.deepEqual(folders('side shop'), ['company-2']);
  assert.deepEqual(folders('company-8'), ['company-8'], 'an old folder id still works, though no text offers it');
  assert.deepEqual(folders('Nobody'), []);
  assert.deepEqual(folders('  '), []);
});

test('notes and keys: "this one" joins the brackets; keys ignore case, brackets, "created" and "another"', () => {
  assert.equal(withNote('Teydra Lab (created 20 Dec)', 'this one'), 'Teydra Lab (created 20 Dec, this one)');
  assert.equal(withNote('Side Shop', 'this one'), 'Side Shop (this one)');
  assert.equal(nameKey('Another Teydra Lab (created 20 Dec)'), 'teydra lab 20 dec');
  assert.equal(nameKey('Teydra Lab, created 20 Dec'), 'teydra lab 20 dec');
});

test('logins, person-memory and programs are reserved folders, never a company', () => {
  for (const id of ['logins', 'person-memory', 'programs']) {
    assert.ok(isReservedFolder(id), id);
    assert.ok(!isCompanyId(id), id);
  }
  assert.ok(isReservedFolder('Person-Memory'), 'case ignored (Windows folders)');
  assert.ok(!isReservedFolder('company-3') && isCompanyId('company-3'));
});

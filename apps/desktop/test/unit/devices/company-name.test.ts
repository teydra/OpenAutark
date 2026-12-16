// 03.12.2026 (task_r8xm5gw6): an employee's PC showed its employer as "company-3" or as the CEO's own name. The grant
// (remote/accept.ts grantFor ← devices/connect.ts companyName) carried the sender's fallback – the person's name, or the
// sender's folder – and the joining PC kept it as profile.company. Rules held here, with invented companies only:
// - what a company hands to a joining device is the name its owner set (profile.company), else nothing – never the person's
//   name, never a folder;
// - a joining device takes a real name where it has none, never a placeholder from an older sender, never replaces a set name;
// - lists and the head name an unnamed company neutrally ("Company 3"); two of the same name stay two entries, each with
//   its folder, and are never merged by label.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { companyName, joinedCompany } from '../../../src/runtime/devices/connect.ts';
import { companyDetail, companyLabel, companyMenuName, explicitCompanyName } from '../../../src/shared/model/companies.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { memoryDb } from './fakes.ts';

/** A company folder "<tmp>/Autark Companies/<folder>" with this profile; the first company's folder is "<tmp>/Autark". */
function company(folder: string, profile: Record<string, unknown>) {
  const updates: unknown[] = [];
  const value: { profile: Record<string, unknown>; onboarding: { completed: boolean; step: string } } = { profile: { ...profile }, onboarding: { completed: true, step: 'done' } };
  const first = path.join('/tmp', 'Autark');
  const db = memoryDb();
  const s = {
    db,
    host: { app: { companies: { first, dir: path.join('/tmp', 'Autark Companies') }, dataDir: folder === 'first' ? first : path.join('/tmp', 'Autark Companies', folder) } },
    settings: {
      get: () => value,
      update: (patch: { profile?: Record<string, unknown>; onboarding?: { completed: boolean; step: string } }) => { updates.push(patch); if (patch.profile) Object.assign(value.profile, patch.profile); },
    },
  } as unknown as Pick<RuntimeServices, 'host' | 'settings' | 'db'>;
  return { s, updates, value };
}

test('the grant names the company by its own name – a person\'s name or a folder never stands in for it', () => {
  assert.equal(companyName(company('company-2', { company: 'Dojo GmbH', name: 'Kim' }).s), 'Dojo GmbH', 'a name that was set');
  assert.equal(companyName(company('company-2', { company: '  Dojo GmbH ', name: 'Kim' }).s), 'Dojo GmbH', 'trimmed');
  assert.equal(companyName(company('company-3', { company: '', name: 'Kim' }).s), '', 'only the person\'s name: nothing to hand over');
  assert.equal(companyName(company('company-3', {}).s), '', 'no name, a folder: nothing to hand over');
  assert.equal(companyName(company('first', {}).s), '', 'the first company: no "First company"');
  assert.equal(companyName(company('company-3', { company: 'company-3' }).s), '', 'an old placeholder is none');
});

test('a joining device takes the employer\'s real name; a placeholder from an older sender or an empty name changes nothing', () => {
  const fresh = company('company-3', {});
  joinedCompany(fresh.s, 'Dojo GmbH', 'Kim Berg');
  assert.equal(fresh.value.profile.company, 'Dojo GmbH');
  assert.equal(fresh.value.profile.name, 'Kim Berg', 'the person\'s name stays the person\'s');

  const older = company('company-3', {});
  joinedCompany(older.s, 'company-2', 'Kim Berg'); // an older sender's folder
  assert.equal(older.value.profile.company, undefined, 'no folder as the company\'s name');
  assert.equal(companyLabel(older.value.profile, 'company-3'), 'Company 3');

  const person = company('company-3', { company: 'Dojo GmbH' });
  joinedCompany(person.s, '', 'Kim Berg'); // the sender had no name
  assert.equal(person.value.profile.company, 'Dojo GmbH', 'a name that is there stays when the grant has none');
  joinedCompany(person.s, 'first', undefined);
  assert.equal(person.value.profile.company, 'Dojo GmbH', 'a placeholder never replaces it');
  joinedCompany(person.s, 'Other AG', undefined);
  assert.equal(person.value.profile.company, 'Dojo GmbH', 'a set real name is not replaced by another');
  const stale = company('company-3', { company: 'company-3' });
  joinedCompany(stale.s, 'Dojo GmbH');
  assert.equal(stale.value.profile.company, 'Dojo GmbH', 'an old placeholder counts as no name');
});

test('labels: a set name, else a neutral line of the folder – no person, no "company-3"', () => {
  assert.equal(explicitCompanyName(' Dojo '), 'Dojo');
  for (const none of ['', '  ', 'company-3', 'company-12', 'first', 'First company', 'Unnamed company', undefined, null, 7]) assert.equal(explicitCompanyName(none), '', String(none));
  const profile = (company: string) => ({ company, name: 'Kim' }); // a profile also holds the person's name\n  assert.equal(companyLabel(profile('Dojo'), 'company-3'), 'Dojo');
  assert.equal(companyLabel(profile(''), 'company-3'), 'Company 3', 'the person\'s name is not the company\'s');
  assert.equal(companyLabel({ company: 'company-3' }, 'company-3'), 'Company 3', 'an old folder name reads neutral');
  assert.equal(companyLabel(undefined, 'company-12'), 'Company 12');
  assert.equal(companyLabel(null, null), 'First company');
  assert.equal(companyLabel({ company: 'x'.repeat(200) }, null).length, 80);
});

test('a company its owner called "Company 2" shows that name (S9, 16.12.2026: "Unnamed company")', () => {
  assert.equal(explicitCompanyName('Company 2'), 'Company 2');
  assert.equal(companyMenuName('Company 2', 'company-2'), 'Company 2', 'the company list');
  assert.equal(companyMenuName(companyLabel({ company: 'Company 2' }, null)), 'Company 2', 'the card the phone app keeps');
  assert.equal(companyName(company('company-2', { company: 'Company 2' }).s), 'Company 2', 'what a joining device gets');
});

test('two companies with one name stay two entries, told apart by folder; different names carry no folder', () => {
  const list = [
    { label: 'Dojo', folder: 'company-2', role: 'employee' as const, title: 'Designer · Kim' },
    { label: 'Dojo', folder: 'company-3', role: 'owner' as const },
    { label: 'Company 4', folder: 'company-4' },
    { label: 'Company 4', folder: 'company-5' },
    { label: 'Atelier', folder: 'first' },
  ];
  assert.deepEqual(list.map((entry) => companyDetail(entry, list)), ['Designer · Kim · 1', 'CEO · 2', '1', '2', '']);
  assert.equal(list.length, 5, 'nothing merged by its label');
});

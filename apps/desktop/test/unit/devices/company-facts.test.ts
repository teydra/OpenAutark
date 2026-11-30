// devices/company-facts.ts after identity-sync P5 (30.11.2026): the facts an employee's PC heard from its employer before
// the one pairing flow are only READ – kv 'company.employer' › 'facts' – so the colleagues keep their names; nothing asks,
// answers or writes them any more. Also the profile menu's role line (roleLine).
// Owns: these assertions only. Never: a real mesh.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { harness } from '../chat/harness.ts';
import { employerFacts, employerPeople } from '../../../src/runtime/devices/company-facts.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { roleLine } from '../../../src/shared/model/companies.ts';

test('a PC that never heard its employer has no facts and no colleagues', () => {
  const h = harness();
  assert.equal(employerFacts(h.services), undefined);
  assert.deepEqual(employerPeople(h.services), []);
});

test('stored facts name the colleagues: the CEO as ceo, the others as members, read-only rows', () => {
  const h = harness();
  new KvRepo(h.db).set('company.employer', 'facts', {
    company: 'Berg GmbH', code: '482913071', person: { name: 'Lena', title: 'Designer' },
    people: [{ id: 'owner', name: 'Anna Berg', title: '', ceo: true }, { id: 'per_ben000000001', name: 'Ben Ott', title: 'Support' }],
  }, 1);
  assert.equal(employerFacts(h.services)?.company, 'Berg GmbH');
  const people = employerPeople(h.services);
  assert.deepEqual(people.map((person) => [person.id, person.name, person.title, person.role, person.fromEmployer]), [
    ['owner', 'Anna Berg', 'CEO', 'ceo', true],
    ['per_ben000000001', 'Ben Ott', 'Support', 'member', true],
  ]);
  assert.ok(people.every((person) => person.status === 'active' && person.owner === false));
});

test('the profile menu\'s line: CEO in one\'s own company, the firm\'s words in another', () => {
  assert.equal(roleLine({ role: 'owner' }), 'CEO');
  assert.equal(roleLine({ role: 'employee', title: 'Designer · Lena' }), 'Designer · Lena');
  assert.equal(roleLine({ role: 'employee' }), 'Employee');
  assert.equal(roleLine({}), '', 'a company that does not run names nothing');
});

// Who is the person's assistant, and who stands in without one (07.12.2026): only an agent hired as an assistant that
// reports to the person directly; one placed under another agent is that lead's staff, so nothing goes to it
// by itself and the personal manager is the fallback. The personal manager is the top of the org before the template.
// Owns: checks of those rules only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { ownAssistant } from '../../../src/shared/model/assistant.ts';
import { managerAgent } from '../../../src/shared/text/manager-chat.ts';
import { personalAssistant } from '../../../src/runtime/day/assistant.ts';
import { agent, dayFixture } from './fixture.ts';

const manager = () => agent('ag_mgr', 'Max', { template: 'manager', mode: 'manager', createdAt: 1 });
const assistant = (managerId?: string) => agent('ag_twin', 'Tia', { template: 'ceo-assistant', mode: 'general', createdAt: 2, ...(managerId ? { managerId } : {}) });

test('an assistant that reports to the person is their assistant', () => {
  const f = dayFixture();
  f.org.add(manager());
  f.org.add(assistant());
  assert.equal(personalAssistant({ org: f.org as never }, HUMAN_ID)?.id, 'ag_twin');
});

test('an assistant that reports to another agent is not: nothing goes to it by itself, the personal manager stands in', () => {
  const f = dayFixture();
  f.org.add(manager());
  f.org.add(assistant('ag_mgr'));
  assert.equal(ownAssistant(f.org.list(), HUMAN_ID), undefined);
  assert.equal(personalAssistant({ org: f.org as never }, HUMAN_ID)?.id, 'ag_mgr');
});

test('a double of the person is not their assistant, in any mode and however old: mail and to-dos that name nobody stay where they were', () => {
  for (const mode of ['general', 'secretary']) {
    const f = dayFixture();
    f.org.add(agent('ag_double', 'Dana', { template: 'double', mode, createdAt: 0 }));
    f.org.add(manager());
    assert.equal(ownAssistant(f.org.list(), HUMAN_ID), undefined);
    assert.equal(personalAssistant({ org: f.org as never }, HUMAN_ID)?.id, 'ag_mgr', 'the personal manager stands in');
    f.org.add(assistant());
    assert.equal(personalAssistant({ org: f.org as never }, HUMAN_ID)?.id, 'ag_twin', 'an assistant hired later is the assistant');
  }
});

test('a double whose helper has a helper leads a team, yet never stands in as the assistant, also where nobody else would', () => {
  const f = dayFixture();
  f.org.add(agent('ag_double', 'Dana', { template: 'double', mode: 'general', createdAt: 0 }));
  f.org.add(agent('ag_help', 'Hugo', { template: 'worker', createdAt: 1, managerId: 'ag_double' }));
  f.org.add(agent('ag_help2', 'Hedi', { template: 'worker', createdAt: 1, managerId: 'ag_help' }));
  assert.equal(personalAssistant({ org: f.org as never }, HUMAN_ID), undefined);
  f.org.add(manager());
  assert.equal(personalAssistant({ org: f.org as never }, HUMAN_ID)?.id, 'ag_mgr');
});

test('the personal manager: the top of the org first, then the manager template, then the oldest', () => {
  const head = agent('ag_head', 'Hana', { template: 'head', createdAt: 1 });
  const top = agent('ag_mgr', 'Max', { template: 'manager', createdAt: 2 });
  const teamLead = agent('ag_lead', 'Lio', { template: 'manager', createdAt: 0, managerId: 'ag_head' });
  assert.equal(managerAgent([head, top, teamLead])?.id, 'ag_mgr', 'beside a head, the manager');
  assert.equal(managerAgent([head, teamLead])?.id, 'ag_head', 'a manager-template team lead under a head is not it');
  assert.equal(managerAgent([{ ...top, managerId: 'per_anna0001' }, teamLead, head])?.id, 'ag_mgr', 'a person above is no level');
});

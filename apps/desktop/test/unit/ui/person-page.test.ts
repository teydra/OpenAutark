// Task 1.1.9 (20.12.2026): a tap on a person – in a chat's members, a chat's header or row, a message's author – opens
// their page, also for one this device does not know (no longer in the company, or outside it), and the page shows the
// name and the IDs it has (src/ui/lib/chat-naming.ts partnerPage and personLabel, src/ui/team/people-model.ts personIds).
// Owns: these assertions. Never: renders (team/Profile.tsx, team/PersonView.tsx).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Member } from '../../../src/shared/model/chat.ts';
import type { Agent } from '../../../src/shared/model/org.ts';
import type { Person } from '../../../src/shared/model/people.ts';
import { FORMER_COLLEAGUE, partnerPage, personLabel } from '../../../src/ui/lib/chat-naming.ts';
import { personIds } from '../../../src/ui/team/people-model.ts';
import { allAgents } from '../../../src/ui/lib/store.ts';
import { people } from '../../../src/ui/lib/people.ts';

allAgents.value = [{ id: 'ag_lena', name: 'Lena', role: 'Research' } as Agent];
people.value = [{ id: 'per_anna0000001', name: 'Anna', title: 'Design' } as Person];

function member(memberId: string, kind: Member['kind']): Member {
  return { conversationId: 'ch_1', memberId, kind, role: 'member', readSeq: 0, joinedAt: 0 };
}

test('a tap on any person opens their page – a colleague, one who left the company, an outside contact', () => {
  assert.deepEqual(partnerPage(member('ag_lena', 'agent')), { kind: 'agent', id: 'ag_lena' });
  assert.deepEqual(partnerPage(member('per_anna0000001', 'human')), { kind: 'person', id: 'per_anna0000001' });
  assert.deepEqual(partnerPage(member('per_gone0000001', 'human')), { kind: 'person', id: 'per_gone0000001' }, 'not a dead tap');
  assert.deepEqual(partnerPage(member('ext:telegram:4711:Bob', 'external')), { kind: 'person', id: 'ext:telegram:4711:Bob' });
  assert.equal(partnerPage(undefined), undefined);
});

test('their page names them: a colleague by name, an outside contact by its label, anyone else as a former colleague', () => {
  assert.equal(personLabel('per_anna0000001'), 'Anna');
  assert.equal(personLabel('ag_lena'), 'Lena');
  assert.equal(personLabel('ext:telegram:4711:Bob'), 'Bob');
  assert.equal(personLabel('ext:telegram:'), 'External contact');
  assert.equal(personLabel('per_gone0000001'), FORMER_COLLEAGUE);
});

test('their page shows the IDs it has, also for someone this device does not know; none for the caller or the CEO alias', () => {
  assert.deepEqual(personIds('per_anna0000001'), [{ label: 'ID', value: 'per_anna0000001' }]);
  assert.deepEqual(personIds('per_gone0000001'), [{ label: 'ID', value: 'per_gone0000001' }]);
  assert.deepEqual(personIds('ext:telegram:4711:Bob'), [{ label: 'Channel', value: 'telegram' }, { label: 'ID', value: '4711:Bob' }]);
  assert.deepEqual(personIds('human'), []);
  assert.deepEqual(personIds('owner'), []);
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Member } from '../../../src/shared/model/chat.ts';
import { aboutPreview, existingProfileChat, profilePartner, profileSections } from '../../../src/ui/team/profile-model.ts';

const note = '# My role\n\nI am Felix. I design for Autark. I report to Konrad. This is the fourth sentence.';

test('agent and manager profiles show only the facts they have', () => {
  const agent = { status: 'Free', instructions: note, configured: 'opus', manager: 'konrad', reports: [] };
  const ordinary = profileSections({ agent, conversationId: 'here', existingChatId: 'elsewhere' });
  assert.equal(ordinary.state, 'Free');
  assert.deepEqual(ordinary.action, { kind: 'search', id: 'here' });
  assert.equal(ordinary.manager, 'konrad');
  assert.deepEqual(ordinary.reports, []);
  assert.equal(ordinary.call, false);
  assert.ok(ordinary.about && ordinary.model);
  const manager = profileSections({ showAgentChat: true, agent: { ...agent, manager: undefined, instructions: '', reports: ['felix'] } });
  assert.equal(manager.manager, undefined);
  assert.equal(manager.about, undefined);
  assert.deepEqual(manager.reports, ['felix']);
  assert.deepEqual(manager.action, { kind: 'openAgent' });
  assert.deepEqual(profileSections({ agent, showAgentChat: true, existingChatId: 'old' }).action, { kind: 'openAgent' });
  assert.equal(profileSections({ agent, showAgentChat: false }).action, undefined, 'an archived agent need not start a chat');
});

test('person profile has no agent-only facts; its chat actions depend on where it opened', () => {
  const person = profileSections({ existingChatId: 'direct', canCall: true });
  assert.deepEqual(person.action, { kind: 'open', id: 'direct' });
  assert.equal(person.call, true);
  assert.equal(person.state, undefined);
  assert.equal(person.about, undefined);
  assert.equal(person.model, undefined);
  assert.equal(person.manager, undefined);
  assert.deepEqual(person.reports, []);
  assert.equal(profileSections({ conversationId: 'direct', canCall: true }).call, false);
  assert.equal(profileSections({}).action, undefined);
});

test('the model is from the live feed while working, otherwise the configured model', () => {
  const agent = { status: 'Free', configured: 'opus', pc: 'laptop', reports: [] };
  assert.deepEqual(profileSections({ agent }).model, {
    active: 'opus', liveName: undefined, choosing: false, pending: undefined, pc: 'laptop',
  });
  const running = profileSections({ agent: { ...agent, live: { model: 'sol', modelName: 'Sol' } } }).model;
  assert.equal(running?.active, 'sol');
  assert.equal(running?.liveName, 'Sol');
  assert.equal(running?.pending, 'opus');
  assert.equal(profileSections({ agent: { ...agent, live: { model: 'opus' } } }).model?.pending, undefined);
  const choosing = profileSections({ agent: { ...agent, live: {} } }).model;
  assert.equal(choosing?.choosing, true);
  assert.equal(choosing?.active, undefined, 'a pin is not evidence that the pending route runs');
});

test('About starts at the prose and previews at most three sentences', () => {
  assert.deepEqual(aboutPreview(note), { preview: 'I am Felix. I design for Autark. I report to Konrad.', expandable: true });
  assert.deepEqual(aboutPreview('Schon fertig. Alles läuft!', 'de'), { preview: 'Schon fertig. Alles läuft!', expandable: false });
  assert.equal(aboutPreview('   '), undefined);
});

const member = (memberId: string, kind: Member['kind'] = 'agent'): Member => ({ conversationId: 'direct', memberId, kind, joinedAt: 0, readSeq: 0, role: 'member' });
const me = member('human', 'human');
const felix = member('felix');
const base = { id: 'direct', members: [me, felix], settings: {}, createdAt: 1, titleNamed: false };

test('existing-chat lookup selects only a visible 1:1, never a group or task', () => {
  const group = { ...base, id: 'group', createdAt: 5, members: [...base.members, member('konrad')] };
  const gone = { ...base, id: 'archived', createdAt: 4, archivedAt: 9 };
  const task = { ...base, id: 'task', createdAt: 3, task: true as const };
  const noMe = { ...base, id: 'other', createdAt: 2, members: [felix, member('someone', 'human')] };
  assert.equal(profilePartner(group), undefined);
  assert.equal(profilePartner({ ...base, titleNamed: true }), undefined, 'a topic room with two people is not a direct chat');
  assert.equal(profilePartner({ ...base, members: [...base.members, { ...member('konrad'), leftAt: 2 }] }), undefined, 'a group stays a group when someone leaves');
  assert.equal(profilePartner({ ...base, titleNamed: true, settings: { direct: true } })?.memberId, 'felix');
  assert.equal(profilePartner(task), undefined);
  assert.equal(profilePartner(noMe), undefined);
  assert.equal(existingProfileChat([group, gone, task, noMe], 'felix'), undefined);
  assert.equal(existingProfileChat([group, gone, task, noMe, base], 'felix')?.id, 'direct');
  assert.equal(profilePartner({ ...base, members: [me, member('lea', 'human')] })?.memberId, 'lea');
});

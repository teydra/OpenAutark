// F-52 in the client: Team › People's pure parts, task owners that are people (select values
// 'person:<id>' ↔ assignee kind 'human' + id), the For-you rule (only the caller's own to-dos), and the
// caller's own identity (lib/self-identity.ts: the profile button's name and avatar, never "CEO"/"C").

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { managerOptions, statusLabel } from '../../../src/ui/team/people-model.ts';
import { ownerOf } from '../../../src/ui/tasks/work-model.ts';
import { onForYouList } from '../../../src/shared/model/todo-later.ts';
import type { Person } from '../../../src/shared/model/people.ts';
import type { Agent } from '../../../src/shared/model/org.ts';

const person = (id: string, name: string, extra: Partial<Person> = {}): Person => ({
  id, name, title: '', avatar: { kind: 'initials', value: name[0] }, status: 'active', owner: id === 'human',
  scopes: { spaces: 'all', startChats: true, assignAgents: true }, createdAt: 0, updatedAt: 0, ...extra,
});
const agent = (id: string, name: string, extra: Partial<Agent> = {}) => ({ id, name, role: 'Researcher', ...extra }) as Agent;

test('People: labels, manager choices, scopes and reports', () => {
  assert.equal(statusLabel({ owner: true, status: 'active' }), 'Owner');
  assert.equal(statusLabel({ owner: false, status: 'invited' }), 'Invited');
  assert.equal(statusLabel({ owner: false, status: 'revoked' }), 'Access removed');
  const people = [person('human', 'Mara', { title: 'CEO' }), person('per_a', 'Anna'), person('per_b', 'Ben', { status: 'revoked' })];
  const agents = [agent('ag_1', 'Research'), agent('ag_2', 'Old', { archivedAt: 1 })];
  assert.deepEqual(managerOptions('per_a', people, agents).map((option) => option.value), ['', 'human', 'ag_1']);
  // on a linked PC the company's people are listed too: the CEO can be chosen, a colleague can't (the save refuses them)
  const company = [person('owner', 'Olga', { fromEmployer: true }), person('per_c', 'Cem', { fromEmployer: true })];
  assert.deepEqual(managerOptions('ag_1', company, []).map((option) => option.value), ['', 'owner']);
  assert.deepEqual(managerOptions('ag_1', [person('per_m', 'Max'), person('owner', 'Max', { fromEmployer: true, nameOnly: true })], []).map((option) => option.value), ['', 'per_m'], 'an entry that only names old lines is no choice');
});

test('F13: a second CEO – the role choice and its line for either role, now given on the person\'s own page', async () => {
  const { ROLE_OPTIONS, roleHint } = await import('../../../src/ui/team/people-model.ts');
  assert.deepEqual(ROLE_OPTIONS.map((option) => option.value), ['member', 'ceo']);
  assert.match(roleHint('ceo'), /^Like you: .*not your plans, keys, secrets, Settings or 1:1s$/);
  assert.ok(roleHint('ceo').length <= 110 && roleHint('member').length <= 110, 'two lines at phone width at most (the hint keeps two lines\' room)');
  const read = (file: string) => readFileSync(new URL(`../../../src/ui/${file}`, import.meta.url), 'utf8');
  assert.match(read('team/PersonView.tsx'), /\{isOwner\(\) && /, 'the role on a person\'s page is the owner\'s to give');
});

test('F14 wiring: a person is added through the "+" window (Company ID), not by name; a never-joined person offers Remove', () => {
  const read = (file: string) => readFileSync(new URL(`../../../src/ui/${file}`, import.meta.url), 'utf8');
  assert.doesNotMatch(read('team/TeamNav.tsx'), /people\.save/, 'no name-only add');
  assert.match(read('team/TeamNav.tsx'), /<AddPanel kind="person"/, '"+" opens the small window');
  const menus = read('team/menus.ts');
  assert.match(menus, /label: removeLabel\(person\)/);
  assert.match(menus, /removeLabel = \(person: Person\): string => \(hasJoined\(person\) && person\.status !== 'revoked' \? 'Remove access' : 'Remove'\)/);
  assert.match(menus, /body: accessGoesText\(person, devices\.value\)/, '2.1.83: "Remove access" names the devices that go');
  assert.match(menus, /rpc\.call\('people\.remove', \{ id: person\.id \}\)/);
  assert.match(read('lib/people.ts'), /rpc\.on\('person\.removed', \(\{ id \}\) => \{ if \(!fromStore\) dropPerson\(id\); \}\)/); // phone-local: a phone app's people are its store's
});

test('2.1.83 review: "Remove access" names the devices that go – their PCs, phones and browsers – or says their PCs leave', async () => {
  const { accessGoesText } = await import('../../../src/ui/team/people-model.ts');
  const lukas = person('per_lukas', 'Lukas', { status: 'active', joinedAt: 1, devices: [{ id: 'tok_1', name: 'Pixel 8', createdAt: 1 }] });
  const pc = (name: string, extra: object) => ({ name, self: false, status: 'online' as const, ...extra });
  const list = [
    pc('DESKTOP-LUKAS', { personId: 'per_lukas' }),
    pc('LAPTOP-LUKAS', { member: true as const, userName: 'Lukas' }),
    pc('DESKTOP-OLD', { personId: 'per_lukas', status: 'revoked' as const }), // gone already
    pc('DESKTOP-FIA', { personId: 'per_fia' }),
    pc('CEO-PC', { self: true, userName: 'Lukas' }), // this PC never goes
    pc('Lukas', { userName: 'Lukas' }), // a CEO's device under the same name: not a member's
  ];
  const body = accessGoesText(lukas, list);
  assert.match(body, /^Their devices go: DESKTOP-LUKAS, LAPTOP-LUKAS, Pixel 8 – signed out at once and out of the company's devices list\. /);
  assert.match(body, /Their messages stay\.$/);
  assert.match(accessGoesText({ ...lukas, devices: [] }, []), /^Their devices are signed out at once and their PCs leave the company's devices list\. /, 'a list not loaded yet: their PCs leave the company');
});

test('identity-sync P5: no invite on a person\'s page or menu – a device joins with a code and Accept names whose it is', () => {
  const read = (file: string) => readFileSync(new URL(`../../../src/ui/${file}`, import.meta.url), 'utf8');
  assert.doesNotMatch(read('team/PersonView.tsx'), /PersonJoin|inviteOpen|closeInvite/);
  assert.doesNotMatch(read('team/menus.ts'), /inviteDevice|'Invite a device'|'Invite again'/);
});

test('a task owner can be a person; For you holds only your own to-dos', () => {
  assert.deepEqual(ownerOf({ assigneeKind: 'human', assigneeId: 'per_a' }), { kind: 'person', id: 'per_a' });
  assert.deepEqual(ownerOf({ assigneeKind: 'human' }), { kind: 'human' });
  assert.equal(onForYouList({ assigneeKind: 'human', status: 'open' }), true);
  assert.equal(onForYouList({ assigneeKind: 'human', assigneeId: 'per_a', status: 'open' }), false, 'a colleague\'s to-do');
  assert.equal(onForYouList({ assigneeKind: 'human', assigneeId: 'owner', status: 'open' }), false, 'the CEO\'s, seen on a person\'s device');
  assert.equal(onForYouList({ assigneeKind: 'human', status: 'open', kind: 'quest' }), false, 'a quest of the person\'s is a goal: never on the list or the badge');
  assert.equal(onForYouList({ assigneeKind: 'human', status: 'open', kind: 'todo' }), true);
});

test('the caller\'s own identity is the profile button\'s everywhere: Team › People, "Reports to" choices, names', async () => {
  const { selfIdentity, withSelf } = await import('../../../src/ui/lib/self-identity.ts');
  // The owner's row as the runtime sends it without a profile name: "CEO", empty initials.
  const ownerRow = person('human', 'CEO', { title: 'CEO', avatar: { kind: 'initials', value: '' } });
  assert.deepEqual(selfIdentity({ name: '' }, ownerRow), { name: 'You' }, 'no "CEO"/"C": "You", initials Y – as the profile button');
  assert.deepEqual(selfIdentity({ name: ' Gerd ', avatarFileId: 'f'.repeat(64) }, ownerRow), { name: 'Gerd', avatar: { kind: 'image', value: 'f'.repeat(64) } });
  assert.deepEqual(selfIdentity(undefined), { name: 'You' }, 'settings not loaded yet');
  // On a person's device 'human' is them: their directory avatar when the profile has no photo.
  assert.deepEqual(selfIdentity({ name: 'Anna' }, person('human', 'Anna', { avatar: { kind: 'emoji', value: '🦊' } })), { name: 'Anna', avatar: { kind: 'emoji', value: '🦊' } });
  const directory = withSelf([ownerRow, person('per_a', 'Anna')], { name: '' });
  assert.deepEqual(directory.map((entry) => entry.name), ['You', 'Anna']);
  assert.deepEqual(managerOptions('per_a', directory, []).map((option) => option.label).slice(1), ['You · CEO'], 'the "Reports to" choice names the owner the same way');
});

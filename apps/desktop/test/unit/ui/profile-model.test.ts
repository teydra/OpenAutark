import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SessionInfo } from '../../../src/shared/api/methods.ts';
import type { Member } from '../../../src/shared/model/chat.ts';
import { chatsWith, mayEditCompany, preview, profilePartner } from '../../../src/ui/team/profile-model.ts';

const note = '# My role\n\nI am Felix. I design for Autark. I report to Konrad. This is the fourth sentence.';

test('a system prompt folded shows its first three sentences, headings left out', () => {
  assert.equal(preview(note), 'I am Felix. I design for Autark. I report to Konrad.');
  assert.equal(preview('Done already. All runs!'), 'Done already. All runs!');
  assert.equal(preview('   '), '');
  assert.equal(preview('# Only a heading'), '# Only a heading');
});

test('who may edit is decided by the connection: the owner, or a secure device that may change the company', () => {
  const session = (patch: Partial<SessionInfo>) => ({ kind: 'device', secure: true, allowedMethods: ['settings.update'], ...patch }) as SessionInfo;
  assert.equal(mayEditCompany(session({ kind: 'owner', allowedMethods: [] })), true);
  assert.equal(mayEditCompany(session({})), true);
  assert.equal(mayEditCompany(session({ secure: false })), false);
  assert.equal(mayEditCompany(session({ allowedMethods: [] })), false);
  assert.equal(mayEditCompany(null), false);
});

const member = (memberId: string, kind: Member['kind'] = 'agent'): Member => ({ conversationId: 'direct', memberId, kind, joinedAt: 0, readSeq: 0, role: 'member' });
const me = member('human', 'human');
const felix = member('felix');
const base = { id: 'direct', members: [me, felix], settings: {}, createdAt: 1, titleNamed: false };

test('a 1:1 is only a visible two-member chat with the person, never a group or task', () => {
  const group = { ...base, id: 'group', createdAt: 5, members: [...base.members, member('konrad')] };
  const task = { ...base, id: 'task', createdAt: 3, task: true as const };
  const noMe = { ...base, id: 'other', createdAt: 2, members: [felix, member('someone', 'human')] };
  assert.equal(profilePartner(group), undefined);
  assert.equal(profilePartner({ ...base, titleNamed: true }), undefined, 'a topic room with two people is not a direct chat');
  assert.equal(profilePartner({ ...base, members: [...base.members, { ...member('konrad'), leftAt: 2 }] }), undefined, 'a group stays a group when someone leaves');
  assert.equal(profilePartner({ ...base, titleNamed: true, settings: { direct: true } })?.memberId, 'felix');
  assert.equal(profilePartner(task), undefined);
  assert.equal(profilePartner(noMe), undefined);
  assert.equal(profilePartner({ ...base, members: [me, member('lea', 'human')] })?.memberId, 'lea');
});

test('an agent\'s profile lists every open chat it is in – 1:1s and groups, newest first, no task threads, archived chats or left ones', () => {
  const group = { ...base, id: 'group', createdAt: 5, lastMessageAt: 50, members: [...base.members, member('konrad')] };
  const direct = { ...base, lastMessageAt: 20 };
  const gone = { ...base, id: 'archived', archivedAt: 9 };
  const task = { ...base, id: 'task', task: true as const };
  const left = { ...base, id: 'left', members: [me, { ...felix, leftAt: 3 }] };
  const other = { ...base, id: 'other', members: [me, member('konrad')] };
  assert.deepEqual(chatsWith([direct, gone, task, left, other, group], 'felix').map((chat) => chat.id), ['group', 'direct']);
  assert.deepEqual(chatsWith([other], 'felix'), []);
});

test('a profile lists only the chats the viewer shares with the member – not its chats with others', () => {
  const theirs = { ...base, id: 'theirs', members: [felix, member('konrad'), member('p_lea', 'human')] };
  const iLeft = { ...base, id: 'i-left', members: [{ ...me, leftAt: 4 }, felix] };
  assert.deepEqual(chatsWith([theirs, iLeft, base], 'felix').map((chat) => chat.id), ['direct']);
});

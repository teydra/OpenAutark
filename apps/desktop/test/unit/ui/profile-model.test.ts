import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SessionInfo } from '../../../src/shared/api/methods.ts';
import type { Member } from '../../../src/shared/model/chat.ts';
import { VOICE_CATALOG } from '../../../src/shared/model/voice-catalog.ts';
import { chatsWith, mayEditCompany, preview, profilePartner, voiceChoices } from '../../../src/ui/team/profile-model.ts';

const note = '# My role\n\nI am Felix. I design for Autark. I report to Konrad. This is the fourth sentence.';

const speaks = (id: string, name?: string, archivedAt?: number) => ({ id, name: id, archivedAt, ...(name === undefined ? {} : { voice: { name } }) });
const voicesOf = (provider: string) => VOICE_CATALOG.filter((entry) => entry.provider === provider).map((entry) => entry.id);

test("an agent's voice is chosen among the voices of the provider calls speak with, never another one's", () => {
  const both = [{ provider: 'openai' }, { provider: 'google' }];
  const ids = (engine: Parameters<typeof voiceChoices>[2], accounts = both) => voiceChoices(speaks('Ravi'), [], engine, accounts)?.options.map((option) => option.value);
  for (const engine of ['codex-live', 'gpt-live', 'gpt-realtime'] as const) assert.deepEqual(ids(engine), voicesOf('openai'), engine);
  assert.deepEqual(ids('gemini-live'), voicesOf('google'));
  // no call voice chosen: the first route the company has
  assert.deepEqual(ids(undefined), voicesOf('openai'));
  assert.deepEqual(ids(undefined, [{ provider: 'google' }]), voicesOf('google'));
  assert.equal(ids(undefined, [{ provider: 'anthropic' }]), undefined, 'no voice for calls, no choice');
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

test('a profile lists only the chats the viewer shares with the member – not its chats with others', () => {
  const theirs = { ...base, id: 'theirs', members: [felix, member('konrad'), member('p_lea', 'human')] };
  const iLeft = { ...base, id: 'i-left', members: [{ ...me, leftAt: 4 }, felix] };
  assert.deepEqual(chatsWith([theirs, iLeft, base], 'felix').map((chat) => chat.id), ['direct']);
});

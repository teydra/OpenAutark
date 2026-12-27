import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SessionInfo } from '../../../src/shared/api/methods.ts';
import type { Member } from '../../../src/shared/model/chat.ts';
import { VOICE_CATALOG } from '../../../src/shared/model/voice-catalog.ts';
import { chatsWith, mayEditCompany, preview, profilePartner, voiceChoices } from '../../../src/ui/team/profile-model.ts';

const note = '# My role\n\nI am Felix. I design for Autark. I report to Konrad. This is the fourth sentence.';

test('a system prompt folded shows its first three sentences, headings left out', () => {
  assert.equal(preview(note), 'I am Felix. I design for Autark. I report to Konrad.');
  assert.equal(preview('Done already. All runs!'), 'Done already. All runs!');
  assert.equal(preview('   '), '');
  assert.equal(preview('# Only a heading'), '# Only a heading');
});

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

test('the voice shown is the one heard today: of another provider the one of its tone, none or one no route knows is the default', () => {
  const shown = (name: string | undefined, engine: 'gpt-live' | 'gemini-live') => voiceChoices(speaks('Ravi', name), [], engine, [])!.value;
  assert.equal(shown('coral', 'gpt-live'), 'coral');
  assert.equal(shown('coral', 'gemini-live'), 'Aoede', 'second bright voice here, second bright voice there');
  assert.equal(shown('Fenrir', 'gpt-live'), 'ash');
  assert.equal(shown(undefined, 'gpt-live'), '');
  assert.equal(shown('3', 'gpt-live'), '', 'a speaker number: calls speak the default');
  assert.equal(shown('cove', 'gemini-live'), '');
});

test('review PR 818: a voice outside the list is shown under its own name where it is spoken, and offered to nobody else', () => {
  const last = (name: string, engine: Parameters<typeof voiceChoices>[2], team: ReturnType<typeof speaks>[] = []) => {
    const { value, options } = voiceChoices(speaks('Ravi', name), team, engine, [])!;
    assert.deepEqual(options.slice(0, -1).map((option) => option.value), voicesOf(engine === 'gemini-live' ? 'google' : 'openai'), 'after the offered ones');
    assert.equal(value, options.at(-1)!.value);
    return options.at(-1);
  };
  assert.deepEqual(last('Cove', 'gpt-live'), { value: 'cove', label: 'Cove', hint: 'ChatGPT plan calls only' });
  assert.deepEqual(last('nova', 'gpt-live'), { value: 'nova', label: 'Nova', hint: 'Speech files only' });
  assert.deepEqual(last('callirrhoe', 'gemini-live'), { value: 'Callirrhoe', label: 'Callirrhoe', hint: 'Speech files only' });
  // ChatGPT speaks Verse with its Cove: both name each other there
  assert.equal(last('cove', 'codex-live', [speaks('Lena', 'verse')])!.hint, 'ChatGPT plan calls only · Same as Lena');
  const verse = voiceChoices(speaks('Lena', 'verse'), [speaks('Ravi', 'cove')], 'codex-live', [])!.options;
  assert.equal(verse.find((option) => option.value === 'verse')!.hint, 'Deep · Cove in ChatGPT · Same as Ravi');
  assert.deepEqual(verse.map((option) => option.value), voicesOf('openai'));
});

test('on a key OpenAI does not know Cove: Cove, Verse and no voice of one\'s own sound the same, and say so', () => {
  const team = [speaks('Ravi', 'Cove'), speaks('Lena', 'verse'), speaks('New')];
  const hint = (who: number, id: string) => voiceChoices(team[who], team, 'gpt-live', [])!.options.find((option) => option.value === id)!.hint;
  assert.equal(hint(0, 'cove'), 'ChatGPT plan calls only · Same as Lena, New');
  assert.equal(hint(0, 'verse'), 'Deep · Same as Lena, New');
  assert.equal(hint(1, 'verse'), 'Deep · Same as Ravi, New');
  assert.equal(hint(2, 'verse'), 'Deep · Same as Ravi, Lena');
  assert.equal(hint(2, 'ash'), 'Deep');
});

test('each voice says its pitch, its name in ChatGPT on a plan, and who sounds the same', () => {
  const team = [speaks('Ravi', 'marin'), speaks('Lena', 'alloy'), speaks('Tom', 'Kore'), speaks('Ida', 'marin'), speaks('Old', 'ash', 1), speaks('New')];
  const hint = (id: string, engine: Parameters<typeof voiceChoices>[2], accounts: { provider: string; enabled?: boolean }[] = []) =>
    voiceChoices(team[0], team, engine, accounts)!.options.find((option) => option.value === id)!.hint;
  // ChatGPT speaks Marin and Alloy with one voice: both name everyone heard with it
  assert.equal(hint('marin', 'codex-live'), 'Bright · Vale in ChatGPT · Same as Lena, Tom +1');
  assert.equal(hint('alloy', 'codex-live'), 'Bright · Vale in ChatGPT · Same as Lena, Tom +1');
  assert.equal(hint('ash', 'codex-live'), 'Deep · Arbor in ChatGPT', 'an archived colleague is not named');
  // with a key each voice is its own
  assert.equal(hint('marin', 'gpt-live'), 'Bright · Same as Tom, Ida');
  assert.equal(hint('alloy', 'gpt-live'), 'Bright · Same as Lena');
  assert.equal(hint('ash', undefined, [{ provider: 'codex' }]), 'Deep · Arbor in ChatGPT');
  assert.equal(hint('ash', undefined, [{ provider: 'openai' }, { provider: 'codex', enabled: false }]), 'Deep');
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

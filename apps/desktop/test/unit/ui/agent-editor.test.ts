// O6 agent editor rules (src/ui/team/editor-model.ts): the patch holds only changed fields (name, role,
// instructions, avatar), avatars per type and one-emoji input.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Agent } from '../../../src/shared/model/org.ts';
import { avatarPaletteIndex } from '../../../src/shared/text/avatar-looks.ts';
import { draftAvatar, draftOf, editorPatch, firstEmoji, hasChanges, previewLook, shownColor } from '../../../src/ui/team/editor-model.ts';

/** The agent's SYSTEM.md as the agent page read it (agents.instructions). */
const TEXT = 'Be brief.';

function agent(id: string, patch: Partial<Agent> = {}): Agent {
  return {
    id, name: patch.name ?? id.toUpperCase(), role: 'Role', avatar: { kind: 'initials', value: 'A', color: avatarPaletteIndex(id) },
    mode: 'general', skills: [], modelPolicy: {}, status: 'idle', createdBy: 'human', createdAt: 0, updatedAt: 0,
    ...patch,
  };
}

test('an untouched draft sends nothing; a rename alone keeps the generated avatar out of the patch', () => {
  const ada = agent('ag_ada', { name: 'Ada', avatar: { kind: 'initials', value: 'A', color: 2 }, managerId: 'ag_boss', team: 'Ops', voice: { name: 'nova' } });
  const draft = draftOf(ada, TEXT);
  assert.deepEqual(editorPatch(ada, TEXT, draft), {}, 'placement fields are not part of the editor');
  assert.equal(hasChanges(editorPatch(ada, TEXT, draft)), false);
  const renamed = editorPatch(ada, TEXT, { ...draft, name: '  Ada   Lovelace ', role: ' Analyst ' });
  assert.deepEqual(renamed, { name: 'Ada Lovelace', role: 'Analyst' }, 'the runtime renews generated initials itself');
  assert.deepEqual(editorPatch(ada, TEXT, { ...draft, name: '   ' }), {}, 'an empty name is never sent');
  assert.deepEqual(editorPatch(ada, TEXT, { ...draft, instructions: 'Be warm.' }), { instructions: 'Be warm.' }, 'changed instructions: the text it started from is the agent page\'s SYSTEM.md');
});

test('avatars: a new color, emoji and image each send the whole avatar; initials follow the new name', () => {
  const ada = agent('ag_ada', { name: 'Ada', avatar: { kind: 'initials', value: 'A', color: 2 } });
  const draft = draftOf(ada, TEXT);
  assert.deepEqual(editorPatch(ada, TEXT, { ...draft, name: 'Grace Hopper', avatar: { kind: 'initials', value: 'A', color: 4 } }), {
    name: 'Grace Hopper', avatar: { kind: 'initials', value: 'GH', color: 4 },
  });
  assert.deepEqual(editorPatch(ada, TEXT, { ...draft, avatar: { kind: 'emoji', value: ' 🎬 ', color: 2 } }).avatar, { kind: 'emoji', value: '🎬', color: 2 });
  assert.deepEqual(editorPatch(ada, TEXT, { ...draft, avatar: { kind: 'image', value: 'f'.repeat(64), color: 2 } }).avatar, { kind: 'image', value: 'f'.repeat(64) }, 'images carry no color');
  const emoji = agent('ag_emo', { avatar: { kind: 'emoji', value: '🎬', color: 1 } });
  assert.deepEqual(editorPatch(emoji, TEXT, draftOf(emoji, TEXT)), {});
  assert.deepEqual(editorPatch(emoji, TEXT, { ...draftOf(emoji, TEXT), avatar: { kind: 'initials', value: '', color: 1 } }).avatar, { kind: 'initials', value: 'AE', color: 1 }, 'letters of "AG_EMO"');
  assert.deepEqual(draftAvatar({ name: '', avatar: { kind: 'initials', value: '' } }, 'Mira'), { kind: 'initials', value: 'M' });
});

test('preview: the look the avatar will be drawn with, and the swatch it marks', () => {
  const others = [agent('ag_1', { name: 'Mia', createdAt: 1 }), agent('ag_2', { name: 'Max', createdAt: 2 })];
  const look = previewLook(others, 'ag_2', 'Max', { kind: 'initials', value: 'M', color: (avatarPaletteIndex('ag_2') + 1) % 6 });
  assert.equal(look?.color, (avatarPaletteIndex('ag_2') + 1) % 6, 'a chosen color is kept');
  assert.equal(previewLook(others, 'ag_2', 'Max', { kind: 'emoji', value: '🎬', color: 3 }), undefined);
  assert.equal(shownColor('ag_2', { kind: 'emoji', value: '🎬', color: 3 }), 3);
  assert.equal(shownColor('ag_2', { kind: 'emoji', value: '🎬' }), avatarPaletteIndex('ag_2'));
});

test('emoji input: the first emoji (one grapheme), nothing for plain text', () => {
  assert.equal(firstEmoji('🎬 studio'), '🎬');
  assert.equal(firstEmoji(' 👩‍💻'), '👩‍💻');
  assert.equal(firstEmoji('🇩🇪'), '🇩🇪');
  assert.equal(firstEmoji('✍️'), '✍️');
  assert.equal(firstEmoji('abc'), '');
  assert.equal(firstEmoji(''), '');
});

test('voice: the draft starts from the agent\'s voice; a pick sends the whole voice with the speed it had; no pick sends nothing', () => {
  const none = agent('ag_none');
  assert.equal(draftOf(none, TEXT).voice, '', 'no voice yet: the row shows "Not chosen yet"');
  assert.deepEqual(editorPatch(none, TEXT, draftOf(none, TEXT)), {});
  assert.deepEqual(editorPatch(none, TEXT, { ...draftOf(none, TEXT), voice: 'cedar' }), { voice: { name: 'cedar' } });
  const fast = agent('ag_fast', { voice: { name: 'marin', speed: 1.2 } });
  assert.equal(draftOf(fast, TEXT).voice, 'marin');
  assert.deepEqual(editorPatch(fast, TEXT, draftOf(fast, TEXT)), {});
  assert.deepEqual(editorPatch(fast, TEXT, { ...draftOf(fast, TEXT), voice: 'cedar' }), { voice: { name: 'cedar', speed: 1.2 } }, 'the pace stays');
});

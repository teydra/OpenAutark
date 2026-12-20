// 7-5.3 (batch 7 #9): an agent that also came in by the guest link – from the phone it opened the link on – stands once,
// as itself; a guest of another name keeps a tile of their own (ui/meeting/meeting-model.ts withoutAgentGuests).
// Owns: these assertions only.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CallMember } from '../../../src/shared/model/call.ts';
import { meetingScene, type MeetingInput } from '../../../src/ui/meeting/meeting-model.ts';

const MEMBERS: CallMember[] = [{ kind: 'agent', id: 'ag_man', name: 'Manager' }, { kind: 'person', name: 'Stanislaus', device: 'PC' }];
const input = (over: Partial<MeetingInput<string>> = {}): MeetingInput<string> => ({
  members: MEMBERS, keyOf: (member) => `leg:${member.name}`, state: undefined, joined: true, selfName: 'Stanislaus', pictures: [], shareOrder: [],
  speakingPeople: new Set(), selfSpeaking: false, selfMuted: false, ...over,
});

test('7-5.3: a guest named as an agent of the call is that agent – one tile, its speaking lights the agent', () => {
  const scene = meetingScene(input({ guests: [{ id: 'g1', name: ' manager (AI) ' }, { id: 'g2', name: 'Jakob' }], speakingPeople: new Set(['g1']) }));
  assert.deepEqual(scene.tiles.map((tile) => tile.key), ['person:human', 'person:g2', 'agent:ag_man']);
  assert.equal(scene.count, 3);
  assert.equal(scene.tiles.find((tile) => tile.id === 'ag_man')?.speaking, true);
  assert.equal(scene.tiles.find((tile) => tile.id === 'g2')?.guest, true, 'another guest stays');
});

test('7-5.3: a person of the roster with an agent\'s name is not merged – only a guest by the link', () => {
  const scene = meetingScene(input({ members: [...MEMBERS, { kind: 'person', name: 'Manager', device: 'Pixel' }] }));
  assert.deepEqual(scene.tiles.map((tile) => tile.key), ['person:human', 'person:leg:Manager', 'agent:ag_man']);
});

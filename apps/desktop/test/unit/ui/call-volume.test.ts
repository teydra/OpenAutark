// 8-1.18 (batch 8 #41–#46, "bisschen leiser"): the call's output level on this device – words that ask only for the sound
// move it, other lines do not; it reaches the realtime voice's gain and the call's audio elements (call-volume.ts).
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { callOutput, callVolume, followCallVolume, hearVolumeWord, setCallVolume, stepCallVolume, volumeWord } from '../../../src/ui/chat/call/call-volume.ts';

test('8-1.18: "leiser" / "lauter" and their polite forms ask for the sound; a sentence about something else does not', () => {
  for (const line of ['leiser', 'Leiser.', 'bisschen leiser', 'Ein bisschen leiser bitte', 'kannst du leiser sprechen', 'Etwas leiser!', 'quieter please', 'turn it down'])
    assert.equal(volumeWord(line), -1, line);
  for (const line of ['lauter', 'Bitte lauter', 'noch lauter', 'louder', 'sprich lauter'])
    assert.equal(volumeWord(line), 1, line);
  for (const line of ['Die Musik war leiser als gestern', 'Wer ist lauter, du oder ich?', 'Hallo', 'leiser werden die Zeiten nicht'])
    assert.equal(volumeWord(line), 0, line);
});

test('8-1.18: a word moves the level one step, never to silence; the person\u2019s call line counts once, others not', () => {
  setCallVolume(1);
  assert.equal(stepCallVolume(-1), 0.8);
  for (let i = 0; i < 10; i++) stepCallVolume(-1);
  assert.equal(callVolume.value, 0.1, '"leiser" stops above silence');
  assert.equal(stepCallVolume(1), 0.3);
  setCallVolume(1);
  const line = { id: 'm1', body: 'bisschen leiser', authorKind: 'human', meta: { call: { id: 'call_1' } } };
  assert.equal(hearVolumeWord(line), true);
  assert.equal(hearVolumeWord(line), false, 'the same line again (an update) is no second step');
  assert.equal(callVolume.value, 0.8);
  assert.equal(hearVolumeWord({ ...line, id: 'm2', authorKind: 'agent' }), false, 'the agent saying it changes nothing');
  assert.equal(hearVolumeWord({ ...line, id: 'm3', meta: {} }), false, 'a typed line outside a call changes nothing');
  assert.equal(callVolume.value, 0.8);
});

test('8-1.18: the realtime voice plays through one gain at the level; an audio element follows the slider', () => {
  setCallVolume(0.5);
  const destination = { kind: 'speakers' };
  const gain = { gain: { value: 1 }, to: undefined as unknown, connect(node: unknown) { this.to = node; } };
  const context = { destination, state: 'running', createGain: () => gain, addEventListener() {}, removeEventListener() {} } as unknown as BaseAudioContext;
  const node = callOutput(context);
  assert.equal(node, gain);
  assert.equal(callOutput(context), gain, 'one gain per context');
  assert.equal(gain.to, destination);
  assert.equal(gain.gain.value, 0.5);
  const player = { volume: 1 };
  followCallVolume(player);
  assert.equal(player.volume, 0.5);
  setCallVolume(0.3);
  assert.equal(gain.gain.value, 0.3);
  assert.equal(player.volume, 0.3);
  setCallVolume(1);
});

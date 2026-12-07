import assert from 'node:assert/strict';
import test from 'node:test';
import { FLOOR_POLICY_CALL, FLOOR_POLICY_MEETING, FLOOR_SETTINGS_DEFAULT, FLOOR_SIGNAL_ORDER } from '../../../../src/shared/model/call-floor.ts';
import { validateCalls, validateMeetings } from '../../../../src/runtime/settings/call-keys.ts';
import { personSource } from '../../../../src/runtime/calls/live/stop-detector.ts';

test('floor signal precedence and policy differ only where the call kind requires it', () => {
  assert.deepEqual(FLOOR_SIGNAL_ORDER, ['speaking', 'interrupting', 'next', 'yielding', 'backchannel', 'wants', 'thinking', 'listening', 'away']);
  const common = { wrapUpMs: 20_000, backchannelMs: 600, interjectAfterMs: 5_000, interjectGraceMs: 4_000 };
  assert.deepEqual(FLOOR_POLICY_CALL, {
    ...common, kind: 'call', humanFirstMs: 500, bidSilenceMs: 0, lowAfterMs: 2_500,
    aiChainMax: 3, maxAiTurnMs: 60_000, bidTtlMs: 20_000, handAfterMs: null,
  });
  assert.deepEqual(FLOOR_POLICY_MEETING, {
    ...common, kind: 'meeting', humanFirstMs: 700, bidSilenceMs: 1_000, lowAfterMs: null,
    aiChainMax: 2, maxAiTurnMs: 45_000, bidTtlMs: 30_000, handAfterMs: 3_000,
  });
  assert.equal(FLOOR_SETTINGS_DEFAULT.mode, 'off');
});

test('a guest transcript does not come from the person', () => {
  assert.equal(personSource('guest:test'), false);
  assert.equal(personSource('person-mic'), true);
});

test('settings accept partial overrides and reject invalid floor or meeting values', () => {
  const calls = { ringNight: 'display' as const, audioPort: false };
  const bad = (path: string): never => { throw new Error(path); };
  validateCalls(calls, bad);
  validateCalls({ ...calls, floor: { asked: ['agent'] } }, bad);
  validateMeetings({ me: { 'google-meet': 'Test guest' } }, bad);
  assert.throws(() => validateCalls({ ...calls, floor: { maxMouths: 0 } }, bad), /calls\.floor\.maxMouths/);
  assert.throws(() => validateMeetings({ disclosure: ' ' }, bad), /meetings\.disclosure/);
  assert.throws(() => validateMeetings({ lobbyMaxMin: 1.5 }, bad), /meetings\.lobbyMaxMin/);
});

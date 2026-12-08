import assert from 'node:assert/strict';
import test from 'node:test';
import { validateCalls } from '../../../../src/runtime/settings/call-keys.ts';

const calls = { ringNight: 'display' as const, audioPort: false };
const bad = (path: string): never => { throw new Error(path); };

test('calls.floor takes mode on or off and nothing else', () => {
  validateCalls(calls, bad);
  validateCalls({ ...calls, floor: {} }, bad);
  validateCalls({ ...calls, floor: { mode: 'on' } }, bad);
  validateCalls({ ...calls, floor: { mode: 'off' } }, bad);
  assert.throws(() => validateCalls({ ...calls, floor: { mode: 'auto' as 'on' } }, bad), /calls\.floor\.mode/);
  assert.throws(() => validateCalls({ ...calls, floor: { maxMouths: 3 } as never }, bad), /calls\.floor/);
  assert.throws(() => validateCalls({ ...calls, floor: [] as never }, bad), /calls\.floor/);
});

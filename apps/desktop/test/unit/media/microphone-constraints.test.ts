// Dictation opens the microphone plain (no echo cancellation, noise suppression, gain control): on Android those make the
// WebView record as a call. Calls and voice conversations keep the full set.
import assert from 'node:assert/strict';
import { microphoneConstraints } from '../../../src/shared/voice/capture.ts';

assert.deepEqual(microphoneConstraints(true), { echoCancellation: false, noiseSuppression: false, autoGainControl: false });
assert.deepEqual(microphoneConstraints(false), { echoCancellation: true, noiseSuppression: true, autoGainControl: true });
assert.deepEqual(microphoneConstraints(undefined), { echoCancellation: true, noiseSuppression: true, autoGainControl: true });
assert.deepEqual(microphoneConstraints('echo'), { echoCancellation: false, noiseSuppression: true, autoGainControl: true });
assert.deepEqual(microphoneConstraints('echo', { deviceId: { exact: 'desk' }, echoCancellation: true }), { deviceId: { exact: 'desk' }, echoCancellation: false, noiseSuppression: true, autoGainControl: true }, 'the chosen device comes along, the switches stay as asked');
console.log('microphone-constraints: 5/5');

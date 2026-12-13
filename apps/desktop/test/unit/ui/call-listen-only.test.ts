// Mute of a call on a computer without a microphone (ui/chat/call/mute.ts, 3.4.59): joined listening only, muted, and
// both the join and a tap on Unmute say why in one line.
// Owns: these assertions only. Never: a real microphone.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { callMuted, LISTEN_ONLY_LINE, setCallMuted, setListenOnly } from '../../../src/ui/chat/call/mute.ts';
import { toasts } from '../../../src/ui/lib/toasts.ts';

test('listening only: muted, one line at the join and again on Unmute; the next call starts as usual', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const said = () => toasts.value.map((toast) => toast.title);
  setListenOnly(true);
  assert.equal(callMuted.value, true);
  assert.deepEqual(said(), [LISTEN_ONLY_LINE]);
  setCallMuted(false);
  assert.equal(callMuted.value, true, 'there is no microphone to unmute');
  assert.deepEqual(said(), [LISTEN_ONLY_LINE, LISTEN_ONLY_LINE], 'Unmute is never a tap with nothing to see');
  setListenOnly(false);
  assert.equal(callMuted.value, false);
  setCallMuted(true);
  setCallMuted(false);
  assert.equal(callMuted.value, false, 'a call with a microphone mutes and unmutes');
  t.mock.timers.runAll();
});

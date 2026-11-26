// 21.10. 17:09 in the composer and the shell (src/ui/chat/composer/controls.ts, src/ui/shell/work-stop.ts):
// agents at work never change the composer's controls – no Stop; Send with content or a running take, the conversation
// (voice) mode with an empty field as the round button and beside the microphone over a draft (not
// while a dictation holds the microphone), End while talking. Who may press the emergency stop's Stop /
// Resume, from the real handler table (a To-do-only phone may brake, not resume).
// Owns: these assertions only (the window checks: test/ui/composer-no-stop-window.test.mjs).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { composerControls } from '../../../src/ui/chat/composer/controls.ts';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import { sessionInfo } from '../../../src/runtime/rpc/handlers/session.ts';
import { FULL_ACCESS } from '../../../src/runtime/pwa/tokens.ts';
import type { MethodName } from '../../../src/shared/api/methods.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';

test('the composer only sends: an empty draft cannot be sent; a take that records or is transcribed can (FCMWNZ0H)', () => {
  assert.deepEqual(composerControls({ hasContent: false, dictating: false, transcribing: false }), { primary: 'send-disabled' });
  assert.deepEqual(composerControls({ hasContent: true, dictating: false, transcribing: false }), { primary: 'send' });
  assert.deepEqual(composerControls({ hasContent: false, dictating: true, transcribing: false }), { primary: 'send' });
  assert.deepEqual(composerControls({ hasContent: true, dictating: false, transcribing: true }), { primary: 'send' }, 'Send waits for the words (voice.ts settleTake)');
});

const table = createHandlerTable();
const mayFor = (scope: ClientScope) => {
  const allowed = new Set<string>(sessionInfo(table, scope).allowedMethods);
  return (method: MethodName) => allowed.has(method);
};
const OWNER = mayFor({ kind: 'owner' });
const FULL_PHONE = mayFor({ kind: 'device', deviceId: 'dev_ipad', capabilities: [...FULL_ACCESS], secure: false });

test('emergency stop: Stop and Resume for the owner and every paired device', () => {
  assert.ok(FULL_PHONE('work.stop'), 'every paired device may brake');
  assert.ok(FULL_PHONE('work.resume'));
  assert.ok(OWNER('work.stop') && OWNER('work.resume'));
});

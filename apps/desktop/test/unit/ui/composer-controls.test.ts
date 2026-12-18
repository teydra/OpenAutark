// Who may press the emergency stop's Stop / Resume (src/ui/shell/work-stop.ts), from the real handler table.
// Owns: this assertion only. When the composer's Send is live: composer-send-take.test.ts.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import { sessionInfo } from '../../../src/runtime/rpc/handlers/session.ts';
import type { MethodName } from '../../../src/shared/api/methods.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';

const table = createHandlerTable();
const mayFor = (scope: ClientScope) => {
  const allowed = new Set<string>(sessionInfo(table, scope).allowedMethods);
  return (method: MethodName) => allowed.has(method);
};
const OWNER = mayFor({ kind: 'owner' });
const FULL_PHONE = mayFor({ kind: 'device', deviceId: 'dev_ipad', secure: false });

test('emergency stop: Stop and Resume for the owner and every paired device', () => {
  assert.ok(FULL_PHONE('work.stop'), 'every paired device may brake');
  assert.ok(FULL_PHONE('work.resume'));
  assert.ok(OWNER('work.stop') && OWNER('work.resume'));
});

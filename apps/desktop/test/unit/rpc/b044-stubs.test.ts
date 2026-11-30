// B-044 methods that change or read this PC (an account reset, PCs nearby, the data folder) were registered
// owner-only (B-078: an account reset also for the owner's phone with 'settings' on a secure transport; B-084: PCs nearby
// too, for Settings > Devices on the phone; 16.11.2026: the data folder for whoever reads this PC's paths – the owner and
// the phone's pane, 'manage' on a secure transport); a phone hears
// the chat-visible provider events, and account changes only with 'settings' on a secure transport.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import { mayReceive } from '../../../src/runtime/rpc/scopes.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';

test('the B-044 methods: accounts.useReset (B-078) and remote.nearby (B-084) for a secure settings phone, system.root for the pane\'s paths', () => {
  const table = createHandlerTable();
  for (const method of ['system.root', 'accounts.useReset', 'remote.nearby']) assert.deepEqual(table.get(method)?.rule, { secure: true }, method);
});

test('provider events: a phone hears usage and models; accounts only with settings on a secure transport (B-078)', () => {
  const phone: ClientScope = { kind: 'device', deviceId: 'dev_phone', secure: true };
  const lan: ClientScope = { ...phone, secure: false };
  assert.equal(mayReceive(phone, 'providers', 'models.updated', []), true);
  assert.equal(mayReceive(phone, 'providers', 'account.removed', { id: 'acc_1' }), true);
  assert.equal(mayReceive(lan, 'providers', 'account.removed', { id: 'acc_1' }), false);
  assert.equal(mayReceive({ kind: 'owner' }, 'providers', 'account.removed', { id: 'acc_1' }), true);
});

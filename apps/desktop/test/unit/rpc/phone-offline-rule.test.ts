// FCMX0UP4 V2 : the company rule for a phone's offline copy of recent messages. Absent – also on
// an older PC – is 'no'; the owner sets it in settings.json security.phoneOfflineMessages; a paired phone (even the
// owner's, over a secure link) and an agent may not change it; session.info hands it to the phone.
// Owns: these assertions only. Never: a real PC or phone.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import { sessionInfo } from '../../../src/runtime/rpc/handlers/session.ts';
import { validateSecurity } from '../../../src/runtime/settings/security-keys.ts';
import { methodNeed } from '../../../src/runtime/security/rpc-map.ts';
import { FULL_ACCESS } from '../../../src/runtime/pwa/tokens.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import { phoneOfflineOf, securityDefaults } from '../../../src/shared/model/security-settings.ts';
import type { HandlerContext } from '../../../src/runtime/rpc/table.ts';

const table = createHandlerTable();
const PHONE: ClientScope = { kind: 'device', deviceId: 'dev_phone0000001', capabilities: [...FULL_ACCESS], secure: true };
const bad = (path: string, expected: string): never => { throw new Error(`${path}: ${expected}`); };

test('V2: absent is no – an older file, a section without the key, anything but yes', () => {
  assert.equal(phoneOfflineOf(undefined), 'no');
  assert.equal(phoneOfflineOf(securityDefaults('trust')), 'no');
  assert.equal(phoneOfflineOf({ phoneOfflineMessages: 'maybe' as never }), 'no');
  assert.equal(phoneOfflineOf({ phoneOfflineMessages: 'yes' }), 'yes');
});

test('V2: session.info names the rule; without one (or without settings) the phone reads no', () => {
  assert.equal(sessionInfo(table, PHONE).offlineMessages, 'no');
  assert.equal(sessionInfo(table, PHONE, { security: securityDefaults('secure') }).offlineMessages, 'no');
  assert.equal(sessionInfo(table, PHONE, { security: { ...securityDefaults('trust'), phoneOfflineMessages: 'yes' } }).offlineMessages, 'yes');
});

test('V2: settings.json takes yes, no or nothing', () => {
  validateSecurity({ ...securityDefaults('trust'), phoneOfflineMessages: 'yes' }, bad);
  validateSecurity({ ...securityDefaults('trust'), phoneOfflineMessages: 'no' }, bad);
  validateSecurity(securityDefaults('trust'), bad);
  assert.throws(() => validateSecurity({ ...securityDefaults('trust'), phoneOfflineMessages: 'always' as never }, bad), /phoneOfflineMessages/);
});

test('V2: only the owner changes it – no phone, not even the owner\'s over a secure link, and no agent', async () => {
  const entry = table.get('settings.update')!;
  const ctx = { scope: PHONE, services: {} } as unknown as HandlerContext;
  await assert.rejects(async () => entry.handler({ security: { ...securityDefaults('trust'), phoneOfflineMessages: 'yes' } } as never, ctx), /may only change/);
  assert.deepEqual(methodNeed('settings.update', { security: { phoneOfflineMessages: 'yes' } }), { kind: 'person' }, 'an agent never sets it');
});

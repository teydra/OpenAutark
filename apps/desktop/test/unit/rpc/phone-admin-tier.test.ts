// B-084 (D6) "Settings on the phone = the PC's": the device administration methods (remote.*, remote.relay, devices.*,
// voice.pullLocal) are open to the owner's phone on a secure transport (`secure`: its app tunnel, HTTPS or the tailnet)
// and to nobody else – a plain LAN browser gets 'insecure', a person of the organisation gets 'scope'; the UI's note on
// LAN says HTTPS (from session.info's `insecure`); the device events reach only a device on a secure transport.
// 23.12.2026: two of them are every person's of the company, on a secure transport too: devices.list and devices.revoke.
// Owns: these assertions only. Never: the DOM, the transport or the people service itself.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import { sessionInfo } from '../../../src/runtime/rpc/handlers/session.ts';
import { allowedScope, scopeDenial } from '../../../src/runtime/rpc/table.ts';
import { mayReceive, maySubscribe } from '../../../src/runtime/rpc/scopes.ts';
import type { MethodName } from '../../../src/shared/api/methods.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import { HTTPS_NOTE, blockedNote, can, session } from '../../../src/ui/lib/session.ts';
import { ANDROID_APP_NOTIFY, pushHint } from '../../../src/ui/settings/connect-text.ts';

const ADMIN = ['remote.state', 'remote.decide', 'remote.connect', 'remote.confirm', 'remote.checkCode', 'remote.cancel', 'remote.relay', 'remote.qr', 'remote.newCompanyId', 'remote.invite', 'remote.invites', 'remote.revokeInvite',
  'devices.list', 'devices.rename', 'devices.revoke', 'devices.elsewhere', 'devices.commOnly', 'folders.list', 'folders.settle', 'folders.end', 'voice.pullLocal'] as const;
/** What each person of the company may as well, over a secure transport. */
const EVERYONE: readonly string[] = ['devices.list', 'devices.revoke'];
const EVENTS = ['remote.updated', 'relay.updated', 'device.upserted'] as const;

const PHONE: ClientScope = { kind: 'device', deviceId: 'dev_phone0000001', secure: true };
const LAN: ClientScope = { ...PHONE, secure: false };
const PERSON = { kind: 'person', personId: 'per_anna000000', deviceId: 'dev_anna00000001', tokenId: 'tok_1' } as unknown as ClientScope;

const table = createHandlerTable();

test('the device administration methods: a secure transport, like accounts.*', () => {
  for (const method of ADMIN) {
    const rule = table.get(method)!.rule;
    assert.equal(rule.secure, true, method);
    for (const role of ['member', 'ceo']) {
      const open = EVERYONE.includes(method);
      assert.equal(scopeDenial(rule, { ...PERSON, role, secure: true } as ClientScope), open ? undefined : 'scope', `${method}: a ${role} on HTTPS`);
      assert.equal(scopeDenial(rule, { ...PERSON, role, secure: false } as ClientScope), open ? 'insecure' : 'scope', `${method}: a ${role} never over plain LAN http`);
    }
    assert.ok(allowedScope(rule, { kind: 'owner' }), `${method}: the owner`);
    assert.ok(allowedScope(rule, PHONE), `${method}: my phone on its tunnel`);
    assert.equal(scopeDenial(rule, LAN), 'insecure', `${method}: never over plain LAN http`);
  }
  assert.equal(scopeDenial(table.get('pwa.enable')!.rule, PHONE), undefined, 'phone access itself: the owner\'s phone too (Einfach-Runde 2), over a secure transport');
  assert.equal(scopeDenial(table.get('pwa.enable')!.rule, LAN), 'insecure');
});

test('session.info and the UI gates: the phone sees the rows, a LAN browser the HTTPS note', () => {
  try {
    session.value = sessionInfo(table, PHONE);
    for (const method of ADMIN) assert.ok(can(method as MethodName), method);
    session.value = sessionInfo(table, LAN);
    for (const method of ADMIN) {
      assert.equal(can(method as MethodName), false, method);
      assert.equal(blockedNote(method as MethodName), HTTPS_NOTE, method);
    }
  } finally {
    session.value = null;
  }
});

test('the device events reach only a device on a secure transport (and the owner)', () => {
  for (const event of EVENTS) {
    assert.ok(maySubscribe(PHONE, 'system'));
    assert.ok(mayReceive(PHONE, 'system', event), event);
    assert.ok(mayReceive({ kind: 'owner' }, 'system', event), event);
    assert.ok(!mayReceive(LAN, 'system', event), `${event}: LAN`);
    assert.ok(!mayReceive({ ...PHONE, secure: undefined } as unknown as ClientScope, 'system', event), `${event}: no secure flag fails closed`);
  }
  assert.ok(mayReceive(PHONE, 'system', 'pwa.updated') && !mayReceive(LAN, 'system', 'pwa.updated'), 'phone access state: a secure transport, like pwa.state');
});

test('the Notifications row inside the Android app says the app shows them, whatever the web push status', () => {
  for (const status of ['unsupported', 'off', undefined] as const) assert.equal(pushHint(status, { person: false, chat: true, androidApp: true }), ANDROID_APP_NOTIFY);
  assert.match(pushHint('unsupported', { person: false, chat: true }) ?? '', /cannot show notifications/, 'a plain browser keeps its line');
});


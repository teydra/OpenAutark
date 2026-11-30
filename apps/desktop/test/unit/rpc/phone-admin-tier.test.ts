// B-084 (D6) "Settings on the phone = the PC's": the device administration methods (remote.*, devices.*, voice.pullLocal)
// are open to the owner's phone on a secure transport
// ('settings' + secure: its app tunnel, HTTPS or the tailnet) and to nobody else – a plain LAN browser gets 'insecure',
// a person of the organisation and a device without 'settings' get 'scope'; the UI's note on LAN says HTTPS; the device
// events reach only a secure 'settings' device.
// Owns: these assertions only. Never: the DOM, the transport or the people service itself.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import { sessionInfo } from '../../../src/runtime/rpc/handlers/session.ts';
import { allowedScope, scopeDenial } from '../../../src/runtime/rpc/table.ts';
import { mayReceive, maySubscribe } from '../../../src/runtime/rpc/scopes.ts';
import { FULL_ACCESS } from '../../../src/runtime/pwa/tokens.ts';
import type { MethodName } from '../../../src/shared/api/methods.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import { HTTPS_NOTE, PC_NOTE, blockedNote, can, session } from '../../../src/ui/lib/session.ts';
import { ANDROID_APP_NOTIFY, pushHint } from '../../../src/ui/settings/connect-text.ts';

const ADMIN = ['remote.state', 'remote.decide', 'remote.connect', 'remote.name', 'remote.confirm', 'remote.cancel', 'remote.newCompanyId',
  'devices.list', 'devices.rename', 'devices.revoke', 'devices.commOnly', 'voice.pullLocal'] as const;
const EVENTS = ['remote.updated', 'relay.updated', 'device.upserted'] as const;

const PHONE: ClientScope = { kind: 'device', deviceId: 'dev_phone0000001', capabilities: [...FULL_ACCESS], secure: true };
const LAN: ClientScope = { ...PHONE, secure: false };
const NO_SETTINGS: ClientScope = { ...PHONE, capabilities: FULL_ACCESS.filter((capability) => capability !== 'settings') };
const PERSON = { kind: 'person', personId: 'per_anna000000', deviceId: 'dev_anna00000001', tokenId: 'tok_1' } as unknown as ClientScope;

const table = createHandlerTable();

test('the device administration methods: settings on a secure transport, like accounts.*', () => {
  for (const method of ADMIN) {
    const rule = table.get(method)!.scope;
    // A method with a CEO person variant: the owner's rule is its base, its HTTPS ceiling holds for a CEO too.
    const ceoVariant = typeof rule === 'object' && 'person' in rule;
    assert.deepEqual(ceoVariant ? rule.base : rule, { capability: 'settings', secure: true }, method);
    if (ceoVariant) {
      assert.equal(scopeDenial(rule, { ...PERSON, role: 'ceo', secure: false } as ClientScope), 'insecure', `${method}: a CEO never over plain LAN http`);
      assert.equal(scopeDenial(rule, { ...PERSON, role: 'ceo', secure: true } as ClientScope), undefined, `${method}: a CEO on HTTPS`);
    }
    assert.ok(allowedScope(rule, { kind: 'owner' }), `${method}: the owner`);
    assert.ok(allowedScope(rule, PHONE), `${method}: my phone on its tunnel`);
    assert.equal(scopeDenial(rule, LAN), 'insecure', `${method}: never over plain LAN http`);
    assert.equal(scopeDenial(rule, PERSON), 'scope', `${method}: never a person of the organisation`);
    assert.equal(scopeDenial(rule, NO_SETTINGS), 'scope', `${method}: needs settings`);
  }
  assert.equal(table.get('pwa.enable')!.scope, 'owner', 'phone access itself stays on the PC');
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
    session.value = sessionInfo(table, NO_SETTINGS);
    assert.equal(blockedNote('remote.state'), PC_NOTE);
  } finally {
    session.value = null;
  }
});

test('the device events reach only a secure settings device (and the owner)', () => {
  for (const event of EVENTS) {
    assert.ok(maySubscribe(PHONE, 'system'));
    assert.ok(mayReceive(PHONE, 'system', event), event);
    assert.ok(mayReceive({ kind: 'owner' }, 'system', event), event);
    assert.ok(!mayReceive(LAN, 'system', event), `${event}: LAN`);
    assert.ok(!mayReceive(NO_SETTINGS, 'system', event), `${event}: no settings`);
    assert.ok(!mayReceive({ ...PHONE, secure: undefined } as unknown as ClientScope, 'system', event), `${event}: no secure flag fails closed`);
  }
  assert.ok(!mayReceive(PHONE, 'system', 'pwa.updated'), 'phone access state stays with the owner');
});

test('the Notifications row inside the Android app says the app shows them, whatever the web push status', () => {
  for (const status of ['unsupported', 'off', undefined] as const) assert.equal(pushHint(status, { person: false, chat: true, androidApp: true }), ANDROID_APP_NOTIFY);
  assert.match(pushHint('unsupported', { person: false, chat: true }) ?? '', /cannot show notifications/, 'a plain browser keeps its line');
});

// Who gets through the door of the calls for plugins on other devices, on the real calls: a dashboard, a plugin's own session and
// a guest nothing at all; in Secure mode only the person's own click, in Trust AI also this company's agents; and the yes to an
// order is the person's own click in every mode. The desk behind it only writes down that it was reached.
// Owns: these assertions only. Never: what an order does (test/unit/plugins/order-desk.test.ts, order-worker.test.ts).

import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { createSecurity } from '../../../src/runtime/security/service.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import { securityDefaults, type SecurityMode } from '../../../src/shared/model/security-settings.ts';
import type { SettingsPatch } from '../../../src/shared/model/system.ts';
import { market, PERSON } from '../plugins/store-helpers.ts';
import { TestClient } from '../rpc/s1-helpers.ts';

const ID = 'ada.day';
const MARK = 'a'.repeat(64);
const PHONE = { kind: 'device', deviceId: 'dev_phone', secure: true } as unknown as ClientScope;
const ASIDE = { ...PHONE, aside: true } as unknown as ClientScope;
const OPEN_PHONE = { ...PHONE, secure: false } as unknown as ClientScope;
const OTTO: ClientScope = { kind: 'owner', agentId: 'ag_Otto' };
const NEVER: ClientScope[] = [
  { kind: 'owner', guest: true }, { kind: 'owner', guest: true, page: true }, { kind: 'owner', guest: true, plugin: 'other' }, { kind: 'owner', guest: true, plugin: 'other', person: true },
  { kind: 'person', personId: 'per_cleo', deviceId: 'dev_5', role: 'member', secure: true } as unknown as ClientScope,
];
const ORDERS = [
  ['plugins.order', { id: ID, want: 'remove', on: 'mine' }], ['plugins.cancel', { key: `company/${ID}/human` }], ['plugins.bar', { key: 'ada-2', off: [], order: [] }],
  ['plugins.install', { id: ID, on: 'mine' }],
] as const;
const YES = ['plugins.answer', { mark: MARK, yes: true }] as const;
const codeOf = (run: Promise<unknown>): Promise<string> => run.then(() => 'done', (error: { code: string }) => error.code);

async function door(t: TestContext, mode: SecurityMode) {
  const { w } = await market(t, { trust: mode === 'trust' });
  const { services, server } = w.fixture;
  services.settings.update({ security: securityDefaults(mode) } as SettingsPatch);
  const reached: unknown[][] = [];
  const note = (name: string) => (...args: unknown[]): unknown => { reached.push([name, ...args]); return name === 'install' ? { step: 'ordered' } : name === 'list' ? { devices: [] } : undefined; };
  Object.assign(services, {
    security: createSecurity(() => services),
    pluginOrders: { install: note('install'), order: note('order'), cancel: note('cancel'), bar: note('bar'), answer: note('answer'), list: note('list') },
  });
  w.fixture.org.add({ id: 'ag_Otto', name: 'Otto' } as never);
  return { reached, call: (scope: ClientScope, [method, params]: readonly [string, object]) => codeOf(new TestClient(server, scope).call(method as never, params as never)) };
}

for (const mode of ['trust', 'secure'] as const) {
  test(`${mode} mode: a guest, a dashboard, a plugin and a colleague's device reach nothing`, async (t) => {
    const { reached, call } = await door(t, mode);
    for (const scope of NEVER) {
      for (const one of [...ORDERS, YES, ['plugins.devices', {}] as const]) assert.equal(await call(scope, one), 'forbidden', `${JSON.stringify(scope)} ${one[0]}`);
    }
    for (const one of [...ORDERS, YES, ['plugins.devices', {}] as const]) assert.notEqual(await call(OPEN_PHONE, one), 'done', `${one[0]} over an open line`);
    assert.deepEqual(reached, []);
  });

  test(`${mode} mode: the person orders at the PC and on their phone, and the desk hears that it was their click`, async (t) => {
    const { reached, call } = await door(t, mode);
    for (const scope of [PERSON, PHONE]) for (const one of [...ORDERS, YES]) assert.equal(await call(scope, one), 'done', one[0]);
    assert.deepEqual(reached.filter(([name]) => name === 'order' || name === 'cancel').map((args) => args.at(-1)), Array(4).fill({ click: true }));
    assert.deepEqual(reached.filter(([name]) => name === 'install').map(([, , caller, , where]) => [caller, where]), [
      [{ person: true, click: true }, { on: 'mine', from: 'self' }], [{ person: true, click: true }, { on: 'mine', from: 'dev_phone' }],
    ]);
  });

  test(`${mode} mode: the yes to an order is ${mode === 'trust' ? "an agent's too" : "never an agent's"}`, async (t) => {
    const { reached, call } = await door(t, mode);
    for (const scope of [OTTO, { kind: 'owner' } as ClientScope]) assert.equal(await call(scope, YES), mode === 'trust' ? 'done' : 'forbidden');
    assert.equal(await call(ASIDE, YES), 'forbidden', "beside the phone's own screen");
    assert.equal(reached.length, mode === 'trust' ? 2 : 0);
  });
}

test('Secure mode: an agent, a script and what is tapped beside the phone\'s own screen order nothing', async (t) => {
  const { reached, call } = await door(t, 'secure');
  for (const scope of [OTTO, { kind: 'owner' } as ClientScope, ASIDE]) for (const one of ORDERS) assert.equal(await call(scope, one), 'forbidden', `${JSON.stringify(scope)} ${one[0]}`);
  assert.deepEqual(reached, []);
});

test('Trust AI: they do, and the desk hears that it was no click', async (t) => {
  const { reached, call } = await door(t, 'trust');
  for (const scope of [OTTO, { kind: 'owner' } as ClientScope, ASIDE]) for (const one of ORDERS) assert.equal(await call(scope, one), 'done', `${JSON.stringify(scope)} ${one[0]}`);
  assert.deepEqual(reached.filter(([name]) => name === 'order' || name === 'cancel').map((args) => args.at(-1)), Array(6).fill({ click: false }));
  assert.ok(reached.filter(([name]) => name === 'install').every(([, , caller]) => (caller as { click?: boolean }).click !== true));
});

test('reading the list is open to an agent, and the desk hears that it is not for the person', async (t) => {
  const { reached, call } = await door(t, 'secure');
  for (const scope of [PERSON, PHONE, OTTO]) assert.equal(await call(scope, ['plugins.devices', {}]), 'done');
  assert.deepEqual(reached, [['list', true], ['list', true], ['list', false]]);
});

test('what is no plugin, no device list or no bar is refused before the desk', async (t) => {
  const { reached, call } = await door(t, 'trust');
  const many = Array.from({ length: 101 }, (_, n) => `key-${n}`);
  for (const on of [undefined, 'all', [], [5], many, {}]) assert.equal(await call(PERSON, ['plugins.order', { id: ID, want: 'pause', on }]), 'bad_request', JSON.stringify(on)?.slice(0, 40));
  for (const on of ['all', [], [5], many, {}]) assert.equal(await call(PERSON, ['plugins.install', { id: ID, on }]), 'bad_request');
  assert.equal(await call(PERSON, ['plugins.order', { id: ID, want: 'install', on: 'mine' }]), 'bad_request', 'installing is the call that shows what it can access');
  assert.equal(await call(PERSON, ['plugins.order', { id: '../up', want: 'pause', on: 'mine' }]), 'not_found');
  assert.equal(await call(PERSON, ['plugins.bar', { key: 'ada-2', off: [] }]), 'bad_request');
  assert.equal(await call(PERSON, ['plugins.answer', { mark: MARK }]), 'bad_request');
  assert.deepEqual(reached, []);
});

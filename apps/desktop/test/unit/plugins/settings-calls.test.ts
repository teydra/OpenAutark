// Who may see, fill in and read back what a plugin asks for: the three calls over the real server and the real guard.
// Owns: the callers of plugins.settings, plugins.set and plugins.secret. Never: what the store does with a value
// (settings-store.test.ts), or the lists that let a plugin's program through (security/plugin-calls.test.ts).
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { register } from '../../../src/runtime/rpc/handlers/plugin-settings.ts';
import { HandlerTable, type HandlerContext } from '../../../src/runtime/rpc/table.ts';
import { checkCall } from '../../../src/runtime/security/rpc-guard.ts';
import { createSecurity } from '../../../src/runtime/security/service.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import { securityDefaults, type SecurityMode } from '../../../src/shared/model/security-settings.ts';
import type { SettingsPatch } from '../../../src/shared/model/system.ts';
import { agent } from '../chat/harness.ts';
import { TestClient, rpcFixture } from '../rpc/s1-helpers.ts';
import { KEY, WEATHER, world } from './settings-world.ts';

const WINDOW: ClientScope = { kind: 'owner', desktop: true, person: true };
const PROGRAM: ClientScope = { kind: 'owner', guest: true, plugin: 'weather' };
const AVA: ClientScope = { kind: 'owner', agentId: 'ag_ava' } as ClientScope;
const PHONE: ClientScope = { kind: 'device', deviceId: 'dev_phone', secure: true };

function rig(t: TestContext, mode: SecurityMode = 'secure') {
  const table = new HandlerTable();
  register(table);
  const f = rpcFixture({ table });
  t.after(f.cleanup);
  f.services.settings.update({ security: securityDefaults(mode) } as SettingsPatch);
  f.org.add(agent('ag_ava', 'Ava'));
  const w = world(f as never, { weather: WEATHER, other: WEATHER });
  Object.assign(f.services, { pluginSettings: w.store });
  const call = <T = Record<string, unknown>>(scope: ClientScope, method: string, params: unknown) => new TestClient(f.server, scope).call<T>(method, params);
  /** plugins.secret without the guard in front: its own rule has to hold whatever the guard's lists say. */
  const handlers = new Map<string, (params: unknown, ctx: HandlerContext) => unknown>();
  register({ add: (method: string, _rule: unknown, handler: (params: unknown, ctx: HandlerContext) => unknown) => { handlers.set(method, handler); } } as unknown as HandlerTable);
  const secret = async (scope: ClientScope | undefined, params: unknown) => handlers.get('plugins.secret')!(params, { scope, services: f.services, signal: new AbortController().signal } as HandlerContext);
  const guard = (scope: ClientScope, method: string, params: unknown) => {
    Object.assign(f.services, { security: createSecurity(() => f.services) });
    return checkCall(method, table.needOf(method)!, params, { scope, services: f.services, signal: new AbortController().signal } as HandlerContext);
  };
  return { ...w, services: f.services, table, call, guard, secret };
}
const refused = (code: string, text?: RegExp) => (error: { code?: string; message?: string }): boolean => {
  assert.equal(error.code, code, error.message);
  if (text) assert.match(error.message!, text);
  assert.ok(!JSON.stringify(error).includes(KEY) && !JSON.stringify(error).includes('secret://'), 'an error holds no key');
  return true;
};

test('the window and a phone over HTTPS read and fill in the form, and no answer holds the key', async (t) => {
  const f = rig(t);
  for (const [scope, town] of [[WINDOW, 'Vienna'], [PHONE, 'Graz']] as const) {
    const answer = await f.call(scope, 'plugins.set', { id: 'weather', values: { town, unit: 'C', token: KEY } });
    assert.deepEqual(answer, await f.call(scope, 'plugins.settings', { id: 'weather' }));
    assert.deepEqual(answer.needs, []);
    assert.ok(JSON.stringify(answer).includes(town));
    const id = f.row()!.fields.token.secret!;
    assert.ok(!JSON.stringify(answer).includes(KEY) && !JSON.stringify(answer).includes(id));
  }
});

test('a phone over plain http reads the form, and is refused before a key is looked at', async (t) => {
  const f = rig(t);
  assert.equal((await f.call<{ fields: unknown[] }>({ kind: 'device', deviceId: 'dev_phone' }, 'plugins.settings', { id: 'weather' })).fields.length, 3);
  for (const [method, params] of [['plugins.set', { id: 'weather', values: { token: KEY } }], ['plugins.secret', { id: 'weather', name: 'x' }]] as const) {
    await assert.rejects(f.call({ kind: 'device', deviceId: 'dev_phone' }, method, params), refused('forbidden', /HTTPS/));
  }
  assert.equal(f.row(), undefined);
});

test('wrong calls: no id, no values, a plugin that is not there, no plugins at all', async (t) => {
  const f = rig(t);
  await assert.rejects(f.call(WINDOW, 'plugins.settings', {}), refused('bad_request'));
  await assert.rejects(f.call(WINDOW, 'plugins.set', { id: 'weather' }), refused('bad_request'));
  await assert.rejects(f.call(WINDOW, 'plugins.set', { id: 'weather', values: KEY }), refused('bad_request'));
  await assert.rejects(f.call(WINDOW, 'plugins.set', { id: 'weather', values: { town: [KEY] } }), refused('bad_request', /"town" takes /));
  for (const id of ['gone', '__proto__', 'constructor']) await assert.rejects(f.call(WINDOW, 'plugins.settings', { id }), refused('not_found'));
  Object.assign(f.services, { pluginSettings: undefined });
  await assert.rejects(f.call(WINDOW, 'plugins.settings', { id: 'weather' }), refused('unavailable'));
});

test('in Secure plugins.set is the person\'s, in Trust AI an agent may; reading the form is open', async (t) => {
  const secure = rig(t);
  const params = { id: 'weather', values: { town: 'Vienna' } };
  assert.equal(secure.table.needOf('plugins.set'), 'person-secure');
  await assert.rejects(secure.guard(AVA, 'plugins.set', params), refused('forbidden'));
  await assert.rejects(secure.guard({ kind: 'owner' }, 'plugins.set', params), refused('forbidden'));
  await secure.guard(WINDOW, 'plugins.set', params);
  await secure.guard(AVA, 'plugins.settings', { id: 'weather' });
  const trust = rig(t, 'trust');
  await trust.guard(AVA, 'plugins.set', params);
  await assert.rejects(trust.guard(PROGRAM, 'plugins.set', params), refused('forbidden'), 'never the plugin itself');
  await assert.rejects(trust.guard({ kind: 'owner', page: true } as ClientScope, 'plugins.set', params), refused('forbidden'), 'nor a page');
});

test('plugins.secret answers the program of that very plugin and nobody else, in both modes', async (t) => {
  for (const mode of ['secure', 'trust'] as const) {
    const f = rig(t, mode);
    const own = { id: 'weather', name: 'refresh' };
    assert.deepEqual(await f.secret(PROGRAM, { ...own, value: KEY }), {});
    assert.deepEqual(await f.secret(PROGRAM, own), { value: KEY });
    const others: ClientScope[] = [WINDOW, PHONE, AVA, { kind: 'owner' }, { kind: 'owner', page: true } as ClientScope, { kind: 'owner', guest: true }, { ...PROGRAM, plugin: 'other' } as ClientScope];
    for (const more of [{}, { value: null }, { value: 'mine-now' }]) {
      for (const scope of others) {
        await assert.rejects(f.secret(scope, { ...own, ...more }), refused('forbidden', /Only a plugin's own program/));
        await assert.rejects(f.call(scope, 'plugins.secret', { ...own, ...more }), refused('forbidden'), 'and over the server');
      }
      await assert.rejects(f.secret(undefined, { ...own, ...more }), refused('forbidden'), 'a call that names nobody');
    }
    assert.deepEqual(await f.secret(PROGRAM, own), { value: KEY });
    const mine = (await f.vault.save({ label: 'Mine', kind: 'api_key', value: 'of-the-person' })).id;
    await assert.rejects(f.secret(PROGRAM, { ...own, value: `secret://${mine}` }), (error: { code?: string; message?: string }) => error.code === 'bad_request' && !error.message!.includes(mine));
    assert.deepEqual(await f.secret(PROGRAM, { ...own, value: null }), {});
    assert.deepEqual(await f.secret(PROGRAM, own), {});
  }
});

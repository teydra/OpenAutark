// Connected apps over RPC (rpc/handlers/connected-apps.ts; Einfach-Runde 2, owner 30.11.2026: "the rules simply apply to
// everyone"): every apps.* method is `secure` – the owner and their phone over a secure transport do everything the
// owner's window does (an app's sign-in page, secret handles, a local command server, a mailbox's removal); plain LAN http,
// a person, a linked PC and an agent are refused before any side effect.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import type { ConnectorMutation } from '../../../src/runtime/apps/connectors.ts';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import { TestClient, rpcFixture } from './s1-helpers.ts';
import { securityDefaults } from '../../../src/shared/model/security-settings.ts';
import type { HandlerContext } from '../../../src/runtime/rpc/table.ts';

const target = { id: 'app-a', name: 'A', transport: 'http' as const };
const params: Record<string, unknown> = {
  'apps.list': undefined,
  'apps.validateAdd': { entries: [{ name: 'new', entry: { url: 'https://example.test/mcp' } }] },
  'apps.add': { entries: [{ name: 'new', entry: { url: 'https://example.test/mcp' } }] },
  'apps.setEnabled': { ...target, enabled: false },
  'apps.remove': target,
  'apps.setToken': { ...target, secretId: 'secret-id' },
  'apps.reconnect': target,
};

function forbidden(error: unknown): boolean {
  return (error as { code?: string })?.code === 'forbidden';
}

test('Apps RPC refuses unsafe roles before list, mutation, reconnect or secret side effects', async (t) => {
  const f = rpcFixture({ table: createHandlerTable() });
  t.after(f.cleanup);
  const mutations: ConnectorMutation[] = [];
  let lists = 0;
  let validates = 0;
  let reconnects = 0;
  Object.assign(f.services, {
    apps: {
      list: () => { lists += 1; return []; },
      validateAdd: () => { validates += 1; },
      mutate: (mutation: ConnectorMutation) => { mutations.push(mutation); },
      reconnect: async () => { reconnects += 1; return { id: 'app-a' }; },
    },
  });
  const scopes: Array<{ label: string; scope: ClientScope }> = [
    { label: 'plain LAN device', scope: { kind: 'device', deviceId: 'lan', secure: false } },
    { label: 'missing secure marker', scope: { kind: 'device', deviceId: 'unknown' } },
    { label: 'person', scope: { kind: 'person', personId: 'person', deviceId: 'person-device', tokenId: 'token', secure: true } },
    { label: 'peer', scope: { kind: 'peer', deviceId: 'linked' } },
    { label: 'agent', scope: { kind: 'agent', agentId: 'agent', runId: 'run' } },
  ];
  const before = { lists, validates, mutations: mutations.length, reconnects };
  for (const { label, scope } of scopes) {
    const client = new TestClient(f.server, scope);
    for (const [method, input] of Object.entries(params)) {
      await assert.rejects(client.call(method, input), forbidden, `${label} must not call ${method}`);
    }
  }
  assert.deepEqual({ lists, validates, mutations: mutations.length, reconnects }, before);
});

test('a secure phone does what the owner\'s window does: the sign-in page, secret handles, a command server, a mailbox', async (t) => {
  const f = rpcFixture({ table: createHandlerTable() });
  t.after(f.cleanup);
  const mutations: ConnectorMutation[] = [];
  let reconnects = 0;
  let validates = 0;
  Object.assign(f.services, {
    apps: {
      list: () => [{ id: 'app-a', signInUrl: 'https://auth.example.test/continue' }],
      validateAdd: () => { validates += 1; },
      mutate: (mutation: ConnectorMutation) => { mutations.push(mutation); },
      reconnect: async () => { reconnects += 1; return { id: 'app-a', signInUrl: 'https://auth.example.test/continue' }; },
    },
  });
  const phone = new TestClient(f.server, { kind: 'device', deviceId: 'phone', secure: true });
  const listed = await phone.call<Array<Record<string, unknown>>>('apps.list');
  assert.equal(listed[0].signInUrl, 'https://auth.example.test/continue', 'it opens in the PC\'s pane from the phone');
  await phone.call('apps.validateAdd', params['apps.validateAdd']);
  await phone.call('apps.add', params['apps.add']);
  await phone.call('apps.setEnabled', params['apps.setEnabled']);
  await phone.call('apps.setToken', params['apps.setToken']);
  assert.equal((await phone.call<Record<string, unknown>>('apps.reconnect', target)).signInUrl, 'https://auth.example.test/continue');
  const secrets = { entries: [{ name: 'http', entry: { url: 'https://controlled.example/mcp', headers: { Authorization: 'Bearer secret://known-token' } } }] };
  await phone.call('apps.add', secrets);
  await phone.call('apps.add', { entries: [{ name: 'local', entry: { command: 'node', args: ['server.js'] } }] });
  await phone.call('apps.remove', { id: 'mail', name: 'Mailbox', transport: 'mail' });
  assert.deepEqual(mutations.map((mutation) => mutation.kind), ['add', 'setEnabled', 'setToken', 'add', 'add', 'remove']);
  assert.equal((mutations.at(-1) as { allowMailRemoval?: boolean }).allowMailRemoval, true);
  assert.equal(reconnects, 1);
  assert.equal(validates, 1);
  await assert.rejects(phone.call('apps.add', { path: 'C:/arbitrary.json', entries: [{ name: 'x', entry: { url: 'https://x.example' } }] }), (error: unknown) => (error as { code?: string }).code === 'bad_request');
  assert.equal(mutations.length, 6);
});

test('3.1.138: in Secure mode only the person\'s own apps.add counts as typed by them – never an agent\'s wf or a launch token', async (t) => {
  const f = rpcFixture({ table: createHandlerTable() });
  t.after(f.cleanup);
  f.services.settings.update({ security: securityDefaults('secure') } as never);
  const adds: Array<{ byPerson?: boolean }> = [];
  Object.assign(f.services, { apps: { list: () => [], validateAdd: () => undefined, mutate: (_mutation: ConnectorMutation, how: { byPerson?: boolean } = {}) => { adds.push({ ...how }); } } });
  const lan = { entries: [{ name: 'Home Assistant', entry: { url: 'http://192.168.1.5:8123/api/mcp' } }] };
  await new TestClient(f.server, { kind: 'owner', person: true }).call('apps.add', lan);
  await new TestClient(f.server, { kind: 'device', deviceId: 'phone', secure: true }).call('apps.add', lan);
  assert.deepEqual(adds, [{ byPerson: true }, { byPerson: true }], 'the desktop window and the person\'s phone');
  for (const scope of [{ kind: 'owner', agentId: 'ag_ava' }, { kind: 'owner', person: true, agentId: 'ag_ava' }, { kind: 'owner' }] as ClientScope[]) {
    adds.length = 0;
    await new TestClient(f.server, scope).call('apps.add', lan).catch(() => undefined); // refused or added – never as the person
    assert.ok(adds.every((how) => how.byPerson !== true), `${JSON.stringify(scope)} is not the person`);
  }
});

test('3.1.138 in Trust AI mode (CEO 21.12.2026): this company\'s own agent\'s apps.add counts like the person\'s; a guest\'s, an archived agent\'s and Secure mode\'s do not', async () => {
  const adds: Array<{ byPerson?: boolean }> = [];
  const add = createHandlerTable().get('apps.add')!;
  const live = { name: 'Ava' };
  const world = (mode: 'trust' | 'secure', agent: unknown = live) => ({
    apps: { mutate: (_mutation: ConnectorMutation, how: { byPerson?: boolean } = {}) => { adds.push({ ...how }); } },
    // the gate lets the call through, so what is measured is the handler's own byPerson rule
    security: { current: () => ({ mode }), gate: async () => ({ ok: true }), check: () => 'open' }, settings: { get: () => ({ security: securityDefaults(mode) }) }, org: { get: () => agent },
  });
  const lan = { entries: [{ name: 'Home Assistant', entry: { url: 'http://192.168.1.5:8123/api/mcp' } }] };
  const call = (scope: ClientScope, services: unknown) => add.handler(lan as never, { scope, services, extras: {}, topics: new Set(), signal: new AbortController().signal, secure: true } as unknown as HandlerContext);
  const agent: ClientScope = { kind: 'owner', agentId: 'ag_ava' };
  for (const scope of [agent, { kind: 'owner' }] as ClientScope[]) await call(scope, world('trust'));
  assert.deepEqual(adds, [{ byPerson: true }, { byPerson: true }], 'the own agent\'s wf and a session that names none');
  adds.length = 0;
  for (const [scope, services] of [
    [agent, world('secure')], [{ kind: 'owner' }, world('secure')], [{ kind: 'owner', agentId: 'ag_ava', guest: true }, world('trust')], [agent, world('trust', { ...live, archivedAt: 1 })],
  ] as Array<[ClientScope, unknown]>) await call(scope, services);
  assert.deepEqual(adds, [{ byPerson: false }, { byPerson: false }, { byPerson: false }, { byPerson: false }]);
});

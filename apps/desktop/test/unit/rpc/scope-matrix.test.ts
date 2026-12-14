// One statement per method (Einfach-Runde 2, point 20 – owner 30.11.2026: "the rules simply apply to everyone"): every
// paired phone or browser calls the ordinary owner methods; a `secure` method only over a secure transport (plain LAN
// http hears that the HTTPS address is needed); people and external agents reach only their variants; session.info
// reports exactly what the server enforces, the methods that would need a secure transport included.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import { sessionInfo } from '../../../src/runtime/rpc/handlers/session.ts';
import { allowedScope, scopeDenial } from '../../../src/runtime/rpc/table.ts';
import { mayReceive } from '../../../src/runtime/rpc/scopes.ts';
import { PREPARE_RESTART_MAIN_ONLY } from '../../../src/runtime/rpc/handlers/system.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { OWNER, TestClient, rpcFixture } from './s1-helpers.ts';

/** What travels must not be read on the way: these stay `secure` (secrets, plans and sign-ins, devices, the PC's paths and screen). */
const SECURE = ['secrets.list', 'secrets.save', 'secrets.delete', 'secrets.export', 'secrets.import', 'spend.list', 'accounts.list', 'accounts.add',
  'accounts.login', 'devices.list', 'devices.revoke', 'devices.commOnly', 'remote.connect', 'remote.qr', 'files.readPath', 'files.writePath',
  'files.listPath', 'browser.pull', 'browser.input', 'side.open', 'apps.add', 'calendar.addIcs', 'system.backup', 'system.restore',
  // what was the owner's alone until Einfach-Runde 2: the owner's phone too, over a secure transport
  'files.open', 'files.print', 'chats.delete', 'knowledge.forget', 'people.save', 'bridges.connectTelegram', 'computer.preview', 'system.install'];
/** The team's own work: every phone, over plain LAN http too. */
const PLAIN = ['chats.list', 'messages.send', 'messages.edit', 'tasks.list', 'tasks.addLine', 'todos.list', 'agents.create', 'agents.update',
  'schedules.update', 'runs.items', 'runs.cancel', 'settings.update', 'models.setPolicy', 'skills.save', 'session.info', 'rpc.methods'];

const device = (secure: boolean): ClientScope => ({ kind: 'device', deviceId: 'dev_tier', secure });
const PERSON: ClientScope = { kind: 'person', personId: 'p', deviceId: 'd', tokenId: 't', secure: true };
const EXTERNAL: ClientScope = { kind: 'external', memberId: 'm', conversationId: 'c', tokenId: 't' };
/** Typed outside the loops (TS7022). */
const OTHERS: readonly ClientScope[] = [PERSON, EXTERNAL, { kind: 'peer', deviceId: 'linked' }, { kind: 'agent', agentId: 'a', runId: 'r' }];

const PC_ONLY = ['todos.personal', 'todos.tick'];

test('only the two native owner methods are closed to secure phones', () => {
  const table = createHandlerTable();
  for (const method of SECURE) {
    const rule = table.get(method)!.rule;
    assert.equal(rule.secure, true, method);
    assert.equal(scopeDenial(rule, device(true)), undefined, `${method}: a secure phone`);
    assert.equal(scopeDenial(rule, device(false)), 'insecure', `${method}: never over plain LAN http`);
  }
  for (const method of PLAIN) assert.equal(scopeDenial(table.get(method)!.rule, device(false)), undefined, `${method}: plain LAN http too`);
  const closed = table.methods().filter((method) => scopeDenial(table.get(method)!.rule, device(true)) !== undefined);
  assert.deepEqual(closed.filter((method) => table.needOf(method) !== undefined), PC_ONLY);
  for (const method of PC_ONLY) {
    assert.equal(table.needOf(method), 'person');
    assert.equal(scopeDenial(table.get(method)!.rule, OWNER), 'scope', 'ordinary owner scope is insufficient');
  }
  // A scope without `secure` counts as plain (fail closed); a linked PC or an agent never uses the client surface.
  assert.equal(scopeDenial({ secure: true }, { kind: 'device', deviceId: 'd' }), 'insecure');
  assert.equal(scopeDenial({}, { kind: 'peer', deviceId: 'pc' }), 'scope');
  assert.equal(scopeDenial({}, { kind: 'agent', agentId: 'a', runId: 'r' }), 'scope');
});

test('people and external agents reach only their variants', () => {
  const table = createHandlerTable();
  for (const method of [...SECURE, ...PLAIN]) {
    const rule = table.get(method)!.rule;
    assert.equal(allowedScope(rule, PERSON), rule.person === 'member', `${method}: a person`);
    assert.equal(allowedScope(rule, EXTERNAL), rule.external === true, `${method}: an external agent`);
  }
  assert.equal(table.get('messages.send')!.rule.external, true);
  assert.equal(table.get('chats.list')!.rule.person, 'member');
});

test('session.info lists exactly the methods the server allows, and those it would allow over a secure transport', async (t) => {
  const table = createHandlerTable();
  const f = rpcFixture({ table });
  t.after(f.cleanup);
  const owner = await new TestClient(f.server, OWNER).call<{ kind: string; secure: boolean; allowedMethods: string[]; insecure: string[] }>('session.info');
  assert.equal(owner.kind, 'owner');
  assert.equal(owner.secure, true);
  assert.deepEqual(owner.allowedMethods, table.methods().filter(method => !PC_ONLY.includes(method)));
  assert.deepEqual(owner.insecure, []);
  for (const scope of [device(false), device(true)]) {
    const info = await new TestClient(f.server, scope).call<{ kind: string; secure: boolean; capabilities: string[]; allowedMethods: string[]; insecure: string[] }>('session.info');
    assert.equal(info.kind, 'device');
    assert.equal(info.secure, (scope as { secure?: boolean }).secure === true);
    assert.deepEqual(info.allowedMethods, table.methods().filter((method) => allowedScope(table.get(method)!.rule, scope)));
    assert.deepEqual(info.insecure, table.methods().filter((method) => scopeDenial(table.get(method)!.rule, scope) === 'insecure'));
    assert.ok(info.capabilities.includes('permissions'), 'older interfaces still find their capability list');
    assert.deepEqual(sessionInfo(table, scope), info);
  }
  const plain = sessionInfo(table, device(false));
  assert.ok(plain.insecure?.includes('secrets.list') && !plain.allowedMethods.includes('secrets.list'));
  assert.ok(plain.allowedMethods.includes('chats.list'));
});

test('apps methods and apps.changed: a phone over a secure transport, never plain LAN http, a person or another kind', async (t) => {
  const table = createHandlerTable();
  const methods = ['apps.list', 'apps.validateAdd', 'apps.add', 'apps.setEnabled', 'apps.remove', 'apps.reconnect', 'apps.setToken'];
  for (const method of methods) {
    const rule = table.get(method)!.rule;
    assert.ok(allowedScope(rule, OWNER), `${method}: owner`);
    assert.ok(allowedScope(rule, device(true)), `${method}: secure device`);
    assert.equal(scopeDenial(rule, device(false)), 'insecure', `${method}: LAN`);
    for (const scope of OTHERS) {
      assert.equal(scopeDenial(rule, scope), 'scope', `${method}: ${scope.kind}`);
    }
  }
  assert.equal(mayReceive(device(true), 'system', 'apps.changed', { id: 'app-a' }), true);
  assert.equal(mayReceive(device(false), 'system', 'apps.changed', { id: 'app-a' }), false);
  assert.equal(mayReceive(PERSON, 'system', 'apps.changed', { id: 'app-a' }), false);

  const f = rpcFixture({ table });
  t.after(f.cleanup);
  const recipients = [
    { client: new TestClient(f.server, device(true)), receives: true, label: 'secure' },
    { client: new TestClient(f.server, device(false)), receives: false, label: 'LAN' },
  ];
  for (const { client } of recipients) await client.call('events.subscribe', { topics: ['system'] });
  f.services.bus.emit('apps.changed', { id: 'app-a' });
  await new Promise<void>((resolve) => setImmediate(resolve));
  for (const recipient of recipients) assert.equal(recipient.client.events('apps.changed').length, recipient.receives ? 1 : 0, recipient.label);
});

test("system.prepareRestart answers main's own link only; the window, the CLI, an agent's wf and a phone hear that system.install is the way", async (t) => {
  const f = rpcFixture({ table: createHandlerTable() });
  t.after(f.cleanup);
  const pauses: unknown[][] = [];
  Object.assign(f.extras.system, { prepareRestart: async (...args: unknown[]) => { pauses.push(args); } });
  for (const scope of [OWNER, { kind: 'owner', agentId: 'ag_felix' }, device(true)] as ClientScope[]) {
    const refused = await new TestClient(f.server, scope).request('system.prepareRestart', { to: '0.3.9' });
    assert.equal(refused.error?.code, 'forbidden', JSON.stringify(scope));
    if (scope.kind === 'owner') assert.equal(refused.error?.message, PREPARE_RESTART_MAIN_ONLY);
  }
  assert.deepEqual(pauses, [], 'no pause: the caller keeps its turn');
  const main = new TestClient(f.server, { kind: 'owner', main: true });
  assert.deepEqual(await main.call('system.prepareRestart', { to: '0.3.9' }), { ok: true });
  assert.deepEqual(await main.call('system.prepareRestart', { cancel: true }), { ok: true });
  assert.deepEqual(pauses, [[undefined, '0.3.9'], [true, undefined]]);
});

test('a refused call on plain LAN http says that the HTTPS address is needed; the loopback-only companies.tool refuses a phone', async (t) => {
  const f = rpcFixture({ table: createHandlerTable() });
  t.after(f.cleanup);
  const insecure = await new TestClient(f.server, device(false)).request('secrets.list', {});
  assert.equal(insecure.error?.code, 'forbidden');
  assert.equal(insecure.error?.details?.needsSecure, true);
  await assert.rejects(f.server.call('secrets.list', {}, device(false)), (error: unknown) => error instanceof WorkforceError && error.code === 'forbidden');
  const tool = await new TestClient(f.server, device(true)).request('companies.tool', { name: 'files.read', agentId: 'ag_x', runId: 'run_x' });
  assert.equal(tool.error?.code, 'forbidden', "another company's channel over loopback, never a phone");
});

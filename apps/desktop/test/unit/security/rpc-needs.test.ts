// Every RPC method declares at its registration what it needs from an owner session that is not the person
// (security/rpc-needs.ts, rpc/table.ts add): the real table's declarations for representative methods, the needs that
// depend on the call, and the person's own steps in every mode or in Secure mode only.
// Owns: these assertions only. Never: runs a handler.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import { methodNeed } from './declared.ts';

test('every method of the real table carries its declaration', () => {
  const table = createHandlerTable();
  assert.deepEqual(table.methods().filter((method) => table.needOf(method) === undefined), []);
  assert.ok(table.methods().length > 250, 'the whole table');
});

test('reads and the team\'s own work are open; a change passes the switch it declares', () => {
  assert.deepEqual(methodNeed('chats.list', {}), { kind: 'open' });
  assert.deepEqual(methodNeed('tasks.update', { id: 't' }, 'ag_tom'), { kind: 'open' });
  assert.deepEqual(methodNeed('secrets.list', {}), { kind: 'open' });
  assert.deepEqual(methodNeed('secrets.save', {}), { kind: 'switch', capability: 'accounts' });
  assert.deepEqual(methodNeed('agents.create', {}), { kind: 'switch', capability: 'team' });
  assert.deepEqual(methodNeed('skills.save', {}), { kind: 'switch', capability: 'setup' });
  assert.deepEqual(methodNeed('feedback.context', { text: 'x' }), { kind: 'switch', capability: 'message' });
  assert.deepEqual(methodNeed('tasks.addLine', { text: 'x', clientId: 'c' }), { kind: 'open' }, 'the one task door: the team\'s own work');
  assert.deepEqual(methodNeed('browser.navigate', {}), { kind: 'switch', capability: 'web' });
  assert.deepEqual(methodNeed('browser.pull', {}), { kind: 'open' }, 'watching an agent\'s browser');
  assert.deepEqual(methodNeed('side.nav', {}), { kind: 'switch', capability: 'web' });
  assert.deepEqual(methodNeed('computer.stop', {}), { kind: 'open' });
});

test('needs that depend on the call: a path, an export folder, my own agent, a company\'s removal, the security section', () => {
  assert.deepEqual(methodNeed('files.readPath', { path: 'C:\\x.txt' }), { kind: 'switch', capability: 'read', path: 'C:\\x.txt' });
  assert.deepEqual(methodNeed('files.writePath', { path: 'C:\\x.txt' }), { kind: 'switch', capability: 'write', path: 'C:\\x.txt' });
  assert.deepEqual(methodNeed('chats.export', { dir: 'C:\\out' }), { kind: 'switch', capability: 'write', path: 'C:\\out' });
  assert.deepEqual(methodNeed('chats.export', {}), { kind: 'open' });
  assert.deepEqual(methodNeed('agents.update', { id: 'ag_tom' }, 'ag_tom'), { kind: 'open' }, 'my own instructions');
  assert.deepEqual(methodNeed('agents.update', { id: 'ag_ida' }, 'ag_tom'), { kind: 'switch', capability: 'setup' });
  assert.deepEqual(methodNeed('agents.setHome', { agentId: 'ag_tom' }, 'ag_tom'), { kind: 'open' });
  assert.deepEqual(methodNeed('companies.remove', {}, 'ag_tom'), { kind: 'switch', capability: 'setup' });
  assert.deepEqual(methodNeed('companies.remove', {}), { kind: 'open' }, 'another company\'s main');
  assert.deepEqual(methodNeed('settings.update', { security: {} }), { kind: 'person', always: true });
  assert.deepEqual(methodNeed('settings.update', { voice: {} }), { kind: 'switch', capability: 'setup' });
});

test('device admission is a person-only RPC in both modes; Decline keeps its previous rule', () => {
  assert.deepEqual(methodNeed('remote.decide', { accept: true }), { kind: 'person', always: true });
  assert.deepEqual(methodNeed('remote.decide', { accept: false }), { kind: 'person' });
});

test('the person\'s own steps: the security setup in every mode; what hands out power in Secure mode', () => {
  for (const method of ['security.saveTopic', 'security.answer']) assert.deepEqual(methodNeed(method, {}), { kind: 'person', always: true }, method);
  for (const method of ['secrets.export', 'companies.export', 'system.restore', 'remote.connect', 'remote.name', 'remote.confirm', 'bridges.linkOwner']) assert.deepEqual(methodNeed(method, {}), { kind: 'person' }, method);
});

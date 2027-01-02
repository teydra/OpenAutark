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
  assert.deepEqual(methodNeed('tasks.addLine', { text: 'x', clientId: 'c' }), { kind: 'open' }, 'the one task door: the team\'s own work');
  assert.deepEqual(methodNeed('browser.navigate', {}), { kind: 'switch', capability: 'web' });
  assert.deepEqual(methodNeed('browser.pull', {}), { kind: 'open' }, 'watching an agent\'s browser');
  assert.deepEqual(methodNeed('side.nav', {}), { kind: 'switch', capability: 'web' });
  assert.deepEqual(methodNeed('computer.stop', {}), { kind: 'open' });
});

test('needs that depend on the call: a path, an export folder, my own agent, a company\'s removal, the security section', () => {
  assert.deepEqual(methodNeed('files.readPath', { path: 'C:\\x.txt' }), { kind: 'switch', capability: 'read', path: 'C:\\x.txt' });
  assert.deepEqual(methodNeed('files.piecePath', { path: 'C:\\x.txt', offset: 0 }), { kind: 'switch', capability: 'read', path: 'C:\\x.txt' });
  assert.deepEqual(methodNeed('files.writePath', { path: 'C:\\x.txt' }), { kind: 'switch', capability: 'write', path: 'C:\\x.txt' });
  assert.deepEqual(methodNeed('chats.export', { dir: 'C:\\out' }), { kind: 'switch', capability: 'write', path: 'C:\\out' });
  assert.deepEqual(methodNeed('chats.export', {}), { kind: 'open' });
  const linked = { kind: 'switch', capability: 'message', ask: { verb: 'link', text: 'Google Meet', detail: "The chat's meeting link: https://meet.google.com/abc-defg-hij" } };
  assert.deepEqual(methodNeed('chats.update', { id: 'c', settings: { outsideLink: 'https://meet.google.com/abc-defg-hij' } }), linked, 'the whole call would join that meeting');
  assert.deepEqual(methodNeed('chats.create', { title: 'x', room: true, outsideLink: 'https://meet.google.com/abc-defg-hij' }), linked, 'a meeting made with its link joins it just the same');
  for (const outsideLink of [undefined, null, '']) assert.deepEqual(methodNeed('chats.create', { title: 'x', room: true, outsideLink }), { kind: 'open' });
  for (const settings of [undefined, null, { outsideLink: null }, { outsideLink: '' }, { sound: true }]) assert.deepEqual(methodNeed('chats.update', { id: 'c', title: 'x', settings }), { kind: 'open' });
  assert.deepEqual(methodNeed('agents.update', { id: 'ag_tom' }, 'ag_tom'), { kind: 'open' }, 'my own instructions');
  assert.deepEqual(methodNeed('agents.update', { id: 'ag_ida' }, 'ag_tom'), { kind: 'switch', capability: 'setup' });
  assert.deepEqual(methodNeed('agents.setHome', { agentId: 'ag_tom' }, 'ag_tom'), { kind: 'open' });
  assert.deepEqual(methodNeed('companies.remove', {}, 'ag_tom'), { kind: 'switch', capability: 'setup' });
  assert.deepEqual(methodNeed('companies.remove', {}), { kind: 'open' }, 'another company\'s main');
  assert.deepEqual(methodNeed('github.credential', { protocol: 'https', host: 'github.com' }, 'ag_tom'),
    { kind: 'switch', capability: 'accounts', ask: { text: 'GitHub sign-in for git', detail: 'git asks for your sign-in at https://github.com, to clone, pull or push.' } }, 'the ask names what it is for');
  assert.deepEqual(methodNeed('github.credential', { protocol: 'https', host: 'gitlab.com' }, 'ag_tom'), { kind: 'open' }, 'refused by itself: nobody is asked about a host that gets nothing');
  assert.deepEqual(methodNeed('settings.update', { security: {} }), { kind: 'person', always: true });
  assert.deepEqual(methodNeed('settings.update', { voice: {} }), { kind: 'switch', capability: 'setup' });
});

test('the person\'s own steps: the security setup in every mode; what hands out power in Secure mode', () => {
  for (const method of ['security.saveTopic', 'security.answer']) assert.deepEqual(methodNeed(method, {}), { kind: 'person', always: true }, method);
  // CEO 19.12.2026: whose a profile or device is – and all else in the app but the security setup – an agent's in Trust AI mode
  for (const method of ['profiles.save', 'profiles.join', 'profiles.createCompany', 'devices.give', 'devices.giveBack', 'devices.given', 'secrets.browserSources', 'secrets.browserImport', 'agents.context']) assert.deepEqual(methodNeed(method, {}), { kind: 'person' }, method);
  // CEO 01.01.2027 ("alles ist erlaubt"): the rest of the app too
  for (const method of ['moonwalk.start', 'moonwalk.stop', 'plugins.add', 'plugins.allow', 'plugins.answer', 'plugins.rate', 'cloud.start', 'cloud.remove', 'folders.end', 'spaces.archive', 'tasks.now', 'tasks.watchUrl', 'spend.list', 'splits.note', 'calls.outsideJoin']) assert.deepEqual(methodNeed(method, {}), { kind: 'person' }, method);
  assert.deepEqual(methodNeed('devices.commOnly', {}), { kind: 'person', always: true }, 'a device closed to agents: no agent opens it again');
  assert.deepEqual(methodNeed('terms.accept', {}), { kind: 'person', always: true }, 'a person agrees to the terms');
  for (const method of ['secrets.export', 'companies.export', 'system.restore', 'remote.connect', 'remote.decide', 'remote.confirm', 'remote.checkCode']) assert.deepEqual(methodNeed(method, {}), { kind: 'person' }, method);
});


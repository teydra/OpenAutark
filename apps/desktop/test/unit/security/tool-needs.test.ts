// Every Autark tool says itself what it needs from the security gate (ToolDef.needs, security/needs.ts), and the gate
// reads only that: each tool carries a declaration; representative calls get the same verdicts in Trust AI and Secure
// mode as the name-based map they replace; a connector's tool and a tool without a declaration get the safe default.
// Owns: these assertions only. Never: runs a tool.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { decide, tempFolders, type Places } from '../../../src/runtime/security/policy.ts';
import { needsOf } from '../../../src/runtime/security/tool-gate.ts';
import { appNeeds, defaultNeeds } from '../../../src/runtime/security/needs.ts';
import { appToolDefs } from '../../../src/runtime/apps/tools.ts';
import { effective, securityDefaults, type SecuritySettings } from '../../../src/shared/model/security-settings.ts';
import { realTool, realTools } from './declared.ts';

const root = path.resolve('needs-root');
const places: Places = { data: path.join(root, 'data'), workspace: path.join(root, 'Workforce'), resources: path.join(root, 'res'), temp: tempFolders(path.join(root, 'data', 'tmp')), ownApp: 'autark' };
const inWorkspace = path.join(root, 'Workforce', 'notes.md');
const outside = path.join(root, 'elsewhere', 'taxes.pdf');
const secrets = () => [{ id: 'sec_card', label: 'Visa', kind: 'text', route: 'payment', group: { id: 'g', label: 'Visa', kind: 'card' }, createdAt: 0 }] as never;

/** The verdict of each need of a call, as "switch:verdict" – what the gate goes through in turn. */
function verdicts(settings: SecuritySettings, name: string, args: Record<string, unknown>, resource?: string): string {
  const needs = needsOf(realTool(name), args, { summary: 'x', external: false, ...(resource ? { resource } : {}) }, { agentId: 'ag_a' }, secrets);
  return needs.map((need) => `${need.capability}:${decide(settings, places, { agentId: 'ag_a', ...need }).verdict}`).join(' ');
}

// [tool, arguments, the resource its description names, Trust AI verdicts, Secure verdicts] – as the name-based map decided.
const CALLS: Array<[string, Record<string, unknown>, string | undefined, string, string]> = [
  ['files.read', { path: inWorkspace }, undefined, 'read:open', 'read:open'],
  ['files.read', { path: outside }, undefined, 'read:open', 'read:ask'],
  ['files.write', { path: outside }, undefined, 'write:open', 'write:ask'],
  ['computer.screenshot', { window: 3, saveTo: outside }, 'excel', 'computer:open write:open', 'computer:ask write:ask'], // saveTo: the same write need as files.write's path
  ['computer.screenshot', { window: 3 }, 'excel', 'computer:open', 'computer:ask'],
  ['shell.exec', { command: 'npm i', cwd: path.join(root, 'Workforce') }, undefined, 'commands:open write:open', 'commands:ask write:open'],
  ['web.fetch', { url: 'https://example.com/a' }, undefined, 'web:open', 'web:ask'],
  ['web.search', { query: 'x' }, undefined, 'web:open', 'web:open'],
  ['browser.snapshot', {}, undefined, 'web:open', 'web:open'],
  ['browser.eval', { expression: '1' }, undefined, 'web:open', 'web:ask'],
  ['computer.click', {}, 'excel', 'computer:open', 'computer:ask'],
  ['phone.tap', {}, undefined, 'phone:open', 'phone:ask'],
  ['agents.create', {}, undefined, 'team:open', 'team:open'],
  ['modes.save', {}, undefined, 'setup:open', 'setup:ask'],
  ['secrets.save', {}, undefined, 'accounts:open', 'accounts:ask'],
  ['library.publish', {}, undefined, 'publish:open', 'publish:ask'],
  ['chat.read', {}, undefined, '', ''],
  ['call.show', { screen: 0 }, undefined, 'message:open computer:open', 'message:ask computer:ask'],
  ['call.show', { file: outside }, undefined, 'message:open read:open', 'message:ask read:ask'],
  ['call.show', {}, undefined, '', ''],
  ['call.outside', { action: 'join', link: 'https://meet.google.com/abc-defg-hij' }, undefined, 'message:open', 'message:ask'],
  ['call.outside', { action: 'share', screen: 0 }, undefined, 'message:open computer:open', 'message:ask computer:ask'],
  ['call.outside', { action: 'stop_sharing' }, undefined, '', ''],
  ['call.outside', { action: 'leave' }, undefined, '', ''],
  ['call.outside', { action: 'state' }, undefined, '', ''],
  ['browser.act', { text: 'secret://sec_card' }, undefined, 'money:open web:open accounts:open', 'money:closed web:open accounts:ask'],
];

test('every Autark tool carries its own declaration of what it needs', () => {
  const undeclared = realTools().filter((tool) => !tool.needs).map((tool) => tool.name);
  assert.deepEqual(undeclared, []);
});

test('representative calls: the same verdicts in Trust AI and Secure mode as before, from the declarations alone', () => {
  const trust = effective(securityDefaults('trust'));
  const secure = securityDefaults('secure');
  for (const [name, args, resource, inTrust, inSecure] of CALLS) {
    assert.equal(verdicts(trust, name, args, resource), inTrust, `${name} in Trust AI mode`);
    assert.equal(verdicts(secure, name, args, resource), inSecure, `${name} in Secure mode`);
  }
});

test('a connector tool gets the safe default: a write is a message out with its files written, a read needs nothing but its files', () => {
  const [send, search] = appToolDefs({ id: 'gmail', name: 'Gmail', enabled: true } as never, [
    { name: 'send', inputSchema: { type: 'object', properties: { to: { type: 'string' }, path: { type: 'string' } } } },
    { name: 'search', annotations: { readOnlyHint: true }, inputSchema: { type: 'object', properties: { query: { type: 'string' }, dir: { type: 'string' } } } },
  ] as never, { state: () => undefined } as never);
  assert.deepEqual(send.needs, appNeeds(false));
  const action = { summary: 'Gmail: send', resource: 'app://gmail', external: true };
  assert.deepEqual(needsOf(send, { to: 'a@b.c', path: outside }, action, { agentId: 'ag_a' }), [{ capability: 'message' }, { capability: 'write', path: outside }]);
  assert.deepEqual(needsOf(search, { query: 'x', dir: outside }, action, { agentId: 'ag_a' }), [{ capability: 'read', path: outside }]);
});

test('a tool without a declaration is judged by its category', () => {
  assert.deepEqual(defaultNeeds('secret').gate, 'accounts');
  assert.deepEqual(defaultNeeds('write_system').gate, 'setup');
  assert.deepEqual(defaultNeeds('write_system', 'app://x').gate, 'message');
  assert.equal(defaultNeeds('think').gate, undefined);
  assert.equal(defaultNeeds('delete').access, 'write');
});

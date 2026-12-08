// 08.12.2026 (Stanislaus, task 3.4.14): when the AI does not really work on its own because the company runs in Secure
// mode, it says that this is why – once per kind of step in a chat, not on every step – and the quiet "Blocked" line names
// Secure mode. Only a step Secure mode itself holds (Trust AI would let it through, or only ask where Secure refuses):
// a switch the person set to ask in both modes, and Trust AI mode, keep their text as before (security/service.ts).
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { agent, harness } from '../chat/harness.ts';
import { SettingsStore } from '../../../src/runtime/settings/service.ts';
import { secureAgainText, secureReasonText, Security, SWITCH_PLACE } from '../../../src/runtime/security/service.ts';
import { securityDefaults, type SecurityMode, type SecuritySettings } from '../../../src/shared/model/security-settings.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';

const root = path.resolve('secure-reason-root');

function setup(mode: SecurityMode, security: Partial<SecuritySettings> = {}) {
  const h = harness();
  const settings = new SettingsStore({ db: h.db, bus: h.bus, clock: h.clock, env: { locale: 'en-US', timezone: 'UTC' } });
  settings.update({ profile: { name: 'Mia' }, security: { ...securityDefaults(mode), ...security } } as never);
  const services = h.services as RuntimeServices;
  services.settings = settings;
  services.paths = { data: path.join(root, 'data'), workspace: path.join(root, 'Workforce'), resources: path.join(root, 'res'), temp: path.join(root, 'data', 'tmp') } as RuntimeServices['paths'];
  h.org.add(agent('ag_tom', 'Tom'));
  const sec = new Security({ services: () => services, waitMs: 10 }); // the person does not answer in time: the waiting text
  return { ...h, sec };
}

type Req = Parameters<Security['gate']>[0];
const step = (extra: Partial<Req>): Req => ({ agentId: 'ag_tom', capability: 'commands', summary: 'Run: npm install', fingerprint: `fp_${Math.random()}`, ...extra });
const textOf = async (sec: Security, req: Req) => { const result = await sec.gate(req); assert.equal(result.ok, false); return (result as { text: string }).text; };

function blockedLines(h: ReturnType<typeof setup>, chatId: string): string[] {
  return h.db.all<{ body: string; kind: string }>('SELECT body, kind FROM messages WHERE conversation_id = ?', [chatId]).filter((m) => m.kind === 'status' && m.body.startsWith('Blocked:')).map((m) => m.body);
}

test('Secure mode holds a step Trust AI would run: the agent gets the reason and where to switch, once per kind in a chat', async () => {
  const h = setup('secure', { commands: 'ask' });
  const chat = h.chats.create({ agentIds: ['ag_tom'], createdBy: 'human' });
  const first = await textOf(h.sec, step({ chatId: chat.id }));
  assert.ok(first.endsWith(secureReasonText('commands', 'Mia')), first);
  assert.match(first, /Secure mode/);
  assert.ok(first.includes(SWITCH_PLACE));
  const again = await textOf(h.sec, step({ chatId: chat.id, summary: 'Run: npm test' }));
  assert.ok(again.endsWith(secureAgainText('commands', 'Mia')), again);
  assert.ok(!again.includes(SWITCH_PLACE), 'told once, not on every step');
  const other = h.chats.create({ agentIds: ['ag_tom'], createdBy: 'human' });
  assert.ok((await textOf(h.sec, step({ chatId: other.id }))).endsWith(secureReasonText('commands', 'Mia')), 'another chat hears it once too');
  assert.ok((await textOf(h.sec, step({ chatId: chat.id, capability: 'web', summary: 'Open example.org' }))).endsWith(secureReasonText('web', 'Mia')), 'another kind of step in the same chat');
});

test('a switch the person set to ask in both modes, and Trust AI mode, keep their text: no Secure reason', async () => {
  const both = setup('secure', { message: 'ask' });
  const text = await textOf(both.sec, step({ capability: 'message', summary: 'Send a mail to Anna' }));
  assert.doesNotMatch(text, /Secure mode/, 'Trust AI would ask for it too');
  const trust = setup('trust', { message: 'ask' });
  assert.doesNotMatch(await textOf(trust.sec, step({ capability: 'message', summary: 'Send a mail to Anna' })), /Secure mode/);
});

test('a step Secure mode refuses outright names Secure mode in the "Blocked" line and gives the agent the reason', async () => {
  const h = setup('secure');
  const chat = h.chats.create({ agentIds: ['ag_tom'], createdBy: 'human' });
  const text = await textOf(h.sec, step({ chatId: chat.id, capability: 'money', summary: 'Pay 20 € at shop.example' }));
  assert.ok(text.includes(secureReasonText('money', 'Mia')), text);
  assert.deepEqual(blockedLines(h, chat.id), ['Blocked: Tom – "Pay 20 € at shop.example" did not run (Spending money is closed on this PC in Secure mode).']);
});

test('Autark\'s own security setup keeps its own text (it already says where it is changed), no Secure-mode reason added', async () => {
  const h = setup('secure', { write: 'all' });
  const text = await textOf(h.sec, step({ capability: 'write', summary: 'Edit security settings', path: path.join(root, 'data', 'security', 'trust', 'x.md') }));
  assert.match(text, /Settings › Security/);
  assert.doesNotMatch(text, /^.*Why: this company runs in Secure mode/m);
});

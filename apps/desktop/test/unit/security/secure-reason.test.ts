// 08.12.2026 (Stanislaus, task 3.4.14): when the AI does not really work on its own because the company runs in Secure
// mode, it says that this is why – the chat is the memory: the agent tells the person unless the chat already says so – and the quiet "Blocked" line names
// Secure mode. Only a step Secure mode itself holds (Trust AI would let it through, or only ask where Secure refuses):
// a switch the person set to ask in both modes, and Trust AI mode, keep their text as before (security/service.ts).
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { agent, harness } from '../chat/harness.ts';
import { SettingsStore } from '../../../src/runtime/settings/service.ts';
import { secureAgainText, secureReasonText, Security } from '../../../src/runtime/security/service.ts';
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
  let sec = new Security({ services: () => services, waitMs: 10 }); // the person does not answer in time: the waiting text
  return { ...h, get sec() { return sec; }, set sec(next: Security) { sec = next; } };
}

type Req = Parameters<Security['gate']>[0];
const step = (extra: Partial<Req>): Req => ({ agentId: 'ag_tom', capability: 'commands', summary: 'Run: npm install', fingerprint: `fp_${Math.random()}`, runId: 'run_1', ...extra });
const textOf = async (sec: Security, req: Req) => { const result = await sec.gate(req); assert.equal(result.ok, false); return (result as { text: string }).text; };

function blockedLines(h: ReturnType<typeof setup>, chatId: string): string[] {
  return h.db.all<{ body: string; kind: string }>('SELECT body, kind FROM messages WHERE conversation_id = ?', [chatId]).filter((m) => m.kind === 'status' && m.body.startsWith('Blocked:')).map((m) => m.body);
}

test('a request that waits: the same text as a refused step – reason and where to change it – in full the first time in a chat', async () => {
  const h = setup('secure', { commands: 'ask' });
  const chat = h.chats.create({ agentIds: ['ag_tom'], createdBy: 'human' });
  const text = await textOf(h.sec, step({ chatId: chat.id }));
  assert.ok(text.includes(secureReasonText('commands', 'Mia')), text);
  assert.match(text, /with where to change it for good: Settings › Security/, 'the answer the agent reads names the place, not only the card');
  assert.ok(text.indexOf('Secure mode') < text.indexOf('to-dos'), 'the reason comes before the sentence about the to-dos');
  assert.match(text, /also after my turn – when they tap "Allow once"/);
  assert.match(text, /that it goes on once Mia taps "Allow once" in their to-dos/);
});

// 11.12.2026 (review of the "once" rule): the short reference points at a text the agent itself got in this turn – kept per
// turn, not per chat, so a second agent in a group, or the next turn, never gets "same as above" for a sentence it never saw.
test('"once" is per turn: a second agent in the same chat and the next turn get the reason in full; the end of the turn clears it', async () => {
  const h = setup('secure', { commands: 'ask' });
  h.org.add(agent('ag_ana', 'Ana'));
  const stop = h.sec.follow();
  const group = h.chats.create({ agentIds: ['ag_tom', 'ag_ana'], createdBy: 'human' });
  const full = secureReasonText('commands', 'Mia');
  assert.ok((await textOf(h.sec, step({ chatId: group.id, runId: 'run_tom' }))).includes(full), 'Tom, first held step: in full');
  assert.ok((await textOf(h.sec, step({ chatId: group.id, runId: 'run_tom', summary: 'Run: npm test' }))).includes(secureAgainText('commands')), 'Tom again in the same turn: short');
  assert.ok((await textOf(h.sec, step({ agentId: 'ag_ana', chatId: group.id, runId: 'run_ana' }))).includes(full), 'Ana never saw Tom\'s text: in full');
  assert.ok((await textOf(h.sec, step({ chatId: group.id, runId: 'run_tom2' }))).includes(full), 'Tom\'s next turn: in full (the chat itself says whether it was told)');
  h.bus.emit('run.upserted', { id: 'run_tom', status: 'done' } as never);
  assert.ok((await textOf(h.sec, step({ chatId: group.id, runId: 'run_tom' }))).includes(full), 'the ended turn kept nothing');
  // A caller without a run (a linked PC's agent, an agent's wf) has no turn to remember in: in full each time, never "same as above" for good.
  assert.ok((await textOf(h.sec, step({ chatId: group.id, runId: undefined, summary: 'Run: ls' }))).includes(full), 'no run, first step: in full');
  assert.ok((await textOf(h.sec, step({ chatId: group.id, runId: undefined, summary: 'Run: pwd' }))).includes(full), 'no run, second step in the same chat: still in full');
  stop();
});

test('a step Secure mode refuses outright names Secure mode in the "Blocked" line and gives the agent the reason', async () => {
  const h = setup('secure');
  const chat = h.chats.create({ agentIds: ['ag_tom'], createdBy: 'human' });
  const text = await textOf(h.sec, step({ chatId: chat.id, capability: 'money', summary: 'Pay 20 € at shop.example' }));
  assert.ok(text.includes(secureReasonText('money', 'Mia')), text);
  assert.match(text, /with where to change it for good: Settings › Security/, 'a refused step has no request: Settings is the way');
  assert.deepEqual(blockedLines(h, chat.id), ['Blocked: Tom – “I want to pay for something.” This did not run (Spending money is closed on this PC in Secure mode).']);
});

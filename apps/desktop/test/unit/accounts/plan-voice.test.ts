// Calls rebuilt P4b (07.12.2026): "Live voice with my ChatGPT plan" (Account.planVoice) – off by default, only on a Codex
// plan login, kept across a fresh read (migration 130, repo) and never synced to another PC (its column is skipped); the
// engine choice offers ChatGPT Live only while it is on; a device leg that finds no live engine starts the free voice
// (VoiceCalls deps.talker), the Audio Port's leg does not; a live voice's stop reaches the devices on the 'chats' topic.
// Owns: these assertions only. Never: a real login, provider or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { topicOf } from '../../../src/shared/api/events.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { AccountRepo } from '../../../src/runtime/accounts/repo.ts';
import { TABLE } from '../../../src/runtime/devices/sync/tables.ts';
import { engineCandidates } from '../../../src/runtime/calls/voice/engine-choice.ts';
import { harness, row } from './harness.ts';

test('migration 130: accounts get plan_voice, off for every row before it', () => {
  const db = new Db(':memory:');
  migrate(db, { until: 129 });
  db.run("INSERT INTO accounts (id, provider, label, auth, state, priority, enabled, detected, created_at) VALUES ('acc_old', 'codex', 'Codex', 'cli', 'ok', 0, 1, 0, 1)");
  migrate(db);
  assert.equal(db.get<{ plan_voice: number }>("SELECT plan_voice FROM accounts WHERE id = 'acc_old'")!.plan_voice, 0);
  const repo = new AccountRepo(db);
  assert.equal(repo.get('acc_old')!.planVoice, undefined, 'off by default');
  repo.save({ ...repo.get('acc_old')!, planVoice: true });
  assert.equal(new AccountRepo(db).get('acc_old')!.planVoice, true, 'a fresh read keeps it');
});

test('accounts.update planVoice: a Codex plan login only; false takes it away; the column never travels', () => {
  const h = harness();
  h.repo.save(row('acc_plan', { provider: 'codex', auth: 'cli', label: 'Codex' }));
  h.repo.save(row('acc_key', { provider: 'openai', auth: 'api_key', label: 'OpenAI key' }));
  assert.equal(h.service.update('acc_plan', { planVoice: true }).planVoice, true);
  assert.equal(h.repo.get('acc_plan')!.planVoice, true);
  assert.throws(() => h.service.update('acc_key', { planVoice: true }), /Only a Codex \(ChatGPT\) plan login can speak in calls/);
  assert.equal(h.service.update('acc_plan', { planVoice: false }).planVoice, undefined);
  assert.equal(h.service.update('acc_plan', { label: 'Codex 2' }).planVoice, undefined, 'another change leaves it as it is');
  const accounts = TABLE.get('accounts');
  assert.ok(accounts?.skip?.includes('plan_voice'), 'each PC decides for itself');
});

test('engine choice: ChatGPT Live only on a plan login with the switch on', () => {
  const plan = row('acc_plan', { provider: 'codex', auth: 'cli', label: 'Codex', home: '/codex' });
  const input = (planVoice: boolean) => ({ accounts: [{ ...plan, ...(planVoice ? { planVoice: true as const } : {}) }], realtime: 'off' as const, mayBill: () => false, liveOn: () => 0 });
  const off = engineCandidates(input(false))[0].offer;
  assert.equal(off.available, false);
  assert.match(off.why ?? '', /Live voice with my ChatGPT plan/);
  assert.equal(engineCandidates(input(true))[0].offer.available, true);
});

test('calls.voiceControl goes to every chat-capable device (the leg checks its call)', () => {
  assert.equal(topicOf('calls.voiceControl', { callId: 'call_1', event: { type: 'autark.output_cut', on: true } }), 'chats');
});

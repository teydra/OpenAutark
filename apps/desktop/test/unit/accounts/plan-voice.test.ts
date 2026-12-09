// Calls rebuilt P4b (07.12.2026): "Live voice with my ChatGPT plan" (Account.planVoice) – only on a Codex plan login, on by
// default since 09.12.2026 (migration 134: every existing and every new plan login, an off stays off), kept across a fresh read (migration 130, repo) and never synced to another PC (its column is skipped); the
// engine choice offers ChatGPT Live only while it is on; a device leg that finds no live engine starts the free voice
// (VoiceCalls deps.talker), the Audio Port's leg does not; a live voice's stop reaches the devices on the 'chats' topic.
// Owns: these assertions only. Never: a real login, provider or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { topicOf } from '../../../src/shared/api/events.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { sql as creditOwner } from '../../../src/runtime/db/migrations/137-credit-owner.ts';
import { sql as prepaidOnlyColumn } from '../../../src/runtime/db/migrations/136-account-prepaid-only.ts';
import { AccountRepo } from '../../../src/runtime/accounts/repo.ts';
import { TABLE } from '../../../src/runtime/devices/sync/tables.ts';
import { engineCandidates } from '../../../src/runtime/calls/voice/engine-choice.ts';
import { harness, row } from './harness.ts';
import { canPlanVoice } from '../../../src/shared/model/plan-voice.ts';
import type { AccountAuth, ProviderId } from '../../../src/shared/model/providers.ts';

test('migration 130: accounts get plan_voice, off for every row before it', () => {
  const db = new Db(':memory:');
  migrate(db, { until: 129 });
  db.run("INSERT INTO accounts (id, provider, label, auth, state, priority, enabled, detected, created_at) VALUES ('acc_old', 'codex', 'Codex', 'cli', 'ok', 0, 1, 0, 1)");
  migrate(db, { until: 133 });
  assert.equal(db.get<{ plan_voice: number }>("SELECT plan_voice FROM accounts WHERE id = 'acc_old'")!.plan_voice, 0);
  db.exec(prepaidOnlyColumn); // the repo writes the later column too (136 prepaid_only); 134 would switch the voice on
  db.exec(creditOwner);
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
  assert.throws(() => h.service.update('acc_key', { planVoice: true }), /Only a ChatGPT plan login can speak in calls/);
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

const INSERT = "INSERT INTO accounts (id, provider, label, auth, state, priority, enabled, detected, created_at) VALUES (?, ?, ?, ?, 'ok', 0, 1, 0, 1)";
const voiceOf = (db: Db, id: string) => db.get<{ plan_voice: number }>('SELECT plan_voice FROM accounts WHERE id = ?', [id])!.plan_voice;

test('migration 134: every ChatGPT plan login that exists turns on, nothing else does', () => {
  const db = new Db(':memory:');
  migrate(db, { until: 133 });
  db.run(INSERT, ['acc_plan', 'codex', 'Codex', 'cli']);
  db.run(INSERT, ['acc_codex_key', 'codex', 'Codex key', 'api_key']);
  db.run(INSERT, ['acc_openai', 'openai', 'OpenAI key', 'api_key']);
  migrate(db);
  assert.equal(voiceOf(db, 'acc_plan'), 1);
  assert.equal(voiceOf(db, 'acc_codex_key'), 0, 'an API key never speaks with the plan voice');
  assert.equal(voiceOf(db, 'acc_openai'), 0);
});

test('a new ChatGPT plan login starts on – added here or arriving from another PC without the column', () => {
  const db = new Db(':memory:');
  migrate(db);
  const repo = new AccountRepo(db);
  const added = repo.save(row('acc_new', { provider: 'codex', auth: 'cli', label: 'Codex' }));
  assert.equal(added.planVoice, true, 'the account handed back is the stored one');
  db.run(INSERT, ['acc_synced', 'codex', 'Codex', 'cli']); // devices/sync/tables.ts skips plan_voice: the column's default
  assert.equal(voiceOf(db, 'acc_synced'), 1);
  assert.equal(repo.save(row('acc_key', { provider: 'openai', auth: 'api_key', label: 'Key' })).planVoice, undefined);
});

test('an off stays off: later saves and the next start keep it', () => {
  const h = harness();
  h.repo.save(row('acc_plan', { provider: 'codex', auth: 'cli', label: 'Codex' }));
  assert.equal(h.repo.get('acc_plan')!.planVoice, true, 'on by default');
  assert.equal(h.service.update('acc_plan', { planVoice: false }).planVoice, undefined);
  h.service.update('acc_plan', { label: 'Codex 2' });
  h.repo.save({ ...h.repo.get('acc_plan')! });
  assert.equal(new AccountRepo(h.db).get('acc_plan')!.planVoice, undefined, 'a later save (an upsert) does not turn it on again');
  migrate(h.db);
  assert.equal(new AccountRepo(h.db).get('acc_plan')!.planVoice, undefined, 'the next start does not either');
});

test('migration 134 and its trigger say the same as canPlanVoice for every provider × auth pair (Vera 09.12.)', () => {
  const providers: ProviderId[] = ['codex', 'claude', 'openai', 'anthropic', 'antigravity', 'gemini-cli', 'ollama'];
  const auths: AccountAuth[] = ['cli', 'api_key', 'env', 'local', 'none'];
  const pairs = providers.flatMap((provider) => auths.map((auth) => ({ provider, auth })));
  const insert = (db: Db, id: string, pair: { provider: ProviderId; auth: AccountAuth }) =>
    db.run('INSERT INTO accounts (id, provider, label, auth, state, priority, enabled, detected, created_at) VALUES (?, ?, ?, ?, \'ok\', 0, 1, 0, 1)', [id, pair.provider, pair.provider, pair.auth]);
  const db = new Db(':memory:');
  migrate(db, { until: 133 });
  pairs.forEach((pair, i) => insert(db, `before_${i}`, pair)); // there before 134: its one-time turn-on
  migrate(db);
  pairs.forEach((pair, i) => insert(db, `after_${i}`, pair)); // new or synced later: the trigger
  for (const [when, prefix] of [['existing', 'before'], ['new', 'after']] as const) {
    pairs.forEach((pair, i) => {
      const got = db.get<{ plan_voice: number }>('SELECT plan_voice FROM accounts WHERE id = ?', [`${prefix}_${i}`])!.plan_voice;
      assert.equal(got, Number(canPlanVoice(pair)), `${when} ${pair.provider}/${pair.auth}`);
    });
  }
});

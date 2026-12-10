// #504, owner 10.12.2026: in Trust AI mode an agent confirms credit-only use itself (accounts.credit_only), the row and
// the security log name who; Secure mode, a guest from elsewhere and an unknown agent are refused. Real SQLite and the
// real account service; made-up keys only, no request is sent.
// Owns: these assertions. Never: a real key or network.

import { randomBytes, randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CREDIT_MESSAGES_URL } from '../../../src/runtime/accounts/credit-owner.ts';
import { readSecurityChanges } from '../../../src/runtime/settings/security-log.ts';
import { personOnlyText } from '../../../src/runtime/security/rpc-guard.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { guestContext } from '../../../src/runtime/tools/guest.ts';
import { builtinTools } from '../../../src/runtime/tools/builtin/index.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import { creditApprovedLine } from '../../../src/ui/settings/credit-approval.ts';
import { harness, row } from './harness.ts';

const ID = 'credit-account';
const SLOT = 'credit-slot';
const tool = builtinTools().find((item) => item.name === 'accounts.credit_only')!;

function world(options: { credits?: boolean } = {}) {
  const h = harness();
  const key = randomUUID();
  h.vault.set(SLOT, key);
  h.db.run("INSERT INTO secrets (id, label, kind, cipher, created_at) VALUES (?, ?, 'api_key', ?, 1)", [SLOT, SLOT, randomBytes(32)]);
  h.repo.save(row(ID, { provider: 'anthropic', label: 'hello', secretId: `secret://${SLOT}`, credits: options.credits ?? true }));
  let mode = 'trust';
  const services = {
    accounts: h.service, settings: { get: () => ({ security: { mode }, profile: { name: 'Stan' } }) },
    org: { get: (id: string) => (id === 'ag_ben' ? { id, name: 'Ben' } : undefined) },
  };
  const ctx = (extra: Partial<ToolContext> = {}) => ({ agent: { id: 'ag_ben', name: 'Ben' }, services, ...extra }) as unknown as ToolContext;
  const run = async (approve: boolean, context = ctx()) => {
    const out = await tool.run({ id: ID, approve }, context);
    return { failed: out.isError === true, text: out.content.map((part) => ('text' in part ? part.text : '')).join('') };
  };
  const account = () => h.service.get(ID)!;
  const send = () => h.service.creditOwner.request(account(), key, CREDIT_MESSAGES_URL);
  const log = () => readSecurityChanges(new KvRepo(h.db)).filter((entry) => entry.field === 'accounts.creditOnly');
  return { ...h, ctx, run, account, send, log, setMode: (next: string) => { mode = next; } };
}

test('the tool says what the agent checks before it approves', () => {
  assert.match(tool.description, /no payment card, auto-reload off/);
  assert.match(tool.description, /does not enforce credit-only/);
  assert.equal(tool.needs?.gate, 'accounts');
});

test('a Trust AI agent approves in one call, the request passes, the row and the security log name it', async () => {
  const h = world();
  assert.equal(tool.refusedNow?.(h.ctx()), undefined);
  const done = await h.run(true);
  assert.equal(done.failed, false, done.text);
  assert.equal(h.account().prepaidOnly, true);
  assert.equal(typeof h.send(), 'function');
  assert.deepEqual(h.account().prepaidApproval, { by: 'agent', name: 'Ben', at: h.clock.now() });
  assert.match(creditApprovedLine(h.account().prepaidApproval), /^Credit-only approved by Ben \(agent\), .+\. Counts on all your PCs\.$/);
  assert.deepEqual(h.log().map((entry) => [entry.by, entry.from, entry.to]),
    [[{ kind: 'agent', id: 'ag_ben', name: 'Ben' }, 'hello: not approved', 'hello: approved for credit-only use']]);
  const approved = h.account();
  h.clock.advance(1000);
  assert.equal((await h.run(false)).failed, false);
  assert.equal(h.account().prepaidOnly, undefined);
  assert.equal(h.account().prepaidApproval, undefined);
  assert.throws(() => h.service.creditOwner.request(approved, h.vault.get(SLOT)!, CREDIT_MESSAGES_URL), { code: 'forbidden' });
  assert.deepEqual(h.log().map((entry) => entry.to), ['hello: not approved', 'hello: approved for credit-only use']);
  assert.equal(h.log()[0].by.name, 'Ben');
});

test('Secure mode, a guest from elsewhere and an unknown agent are refused and nothing is approved', async () => {
  const h = world();
  h.setMode('secure');
  const sentence = 'In Secure mode only Stan confirms credit-only use, in Settings › Models.';
  assert.equal(tool.refusedNow?.(h.ctx()), sentence, 'refused before the gate: no approval request is made');
  assert.deepEqual(await h.run(true), { failed: true, text: sentence });
  assert.equal(personOnlyText('accounts.creditApproval', 'Stan'), sentence);
  h.setMode('trust');
  for (const guest of [{ fromCompany: 'Other GmbH' }, { fromPc: 'laptop' }]) {
    assert.ok(tool.refusedNow?.(h.ctx(guest)));
    assert.equal((await h.run(true, h.ctx(guest))).failed, true);
  }
  await assert.rejects(async () => tool.run({ id: ID, approve: true }, h.ctx({ agent: { id: 'ag_gone' } as ToolContext['agent'] })), { code: 'forbidden' });
  assert.equal(h.account().prepaidOnly, undefined);
  assert.equal(h.log().length, 0);
});

test('a call from another company on this PC is marked as one', () => {
  const services = { devices: { self: () => ({ id: 'dev_self' }) }, runs: {}, log: { warn: () => undefined } } as never;
  const call = { name: 'accounts.credit_only', args: {}, agentId: 'ag_ben', runId: 'run_1' };
  assert.equal(guestContext(services, call, { kind: 'company', id: 'c2', name: 'Other GmbH' }, new AbortController().signal).fromCompany, 'Other GmbH');
});

test('a key whose plan credits are off gets them with the approval, and keeps them off when it fails', async () => {
  const h = world({ credits: false });
  h.env.HTTPS_PROXY = 'https://proxy.invalid';
  const failed = await h.run(true);
  assert.equal(failed.failed, true);
  assert.equal(h.account().credits, undefined);
  assert.equal(h.account().prepaidOnly, undefined);
  delete h.env.HTTPS_PROXY;
  const done = await h.run(true);
  assert.equal(done.failed, false, done.text);
  assert.match(done.text, /switched its plan credits on/);
  assert.equal(h.account().credits, true);
  assert.equal(h.account().prepaidOnly, true);
});

test('only a direct Anthropic key can be approved', async () => {
  const h = world();
  h.repo.save({ ...h.account(), baseUrl: 'https://proxy.invalid/v1' });
  assert.equal((await h.run(true)).failed, true);
  assert.equal(h.account().prepaidOnly, undefined);
});

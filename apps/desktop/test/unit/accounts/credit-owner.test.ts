// #504: real SQLite, real RPC guards and the Anthropic engine; generated dummy credentials and mock transport only.
import { randomBytes, randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CREDIT_MESSAGES_URL } from '../../../src/runtime/accounts/credit-owner.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { AnthropicEngine } from '../../../src/runtime/engines/http/anthropic.ts';
import type { FetchFn } from '../../../src/runtime/engines/http/common.ts';
import { register } from '../../../src/runtime/rpc/handlers/providers.ts';
import { HandlerTable, secureScope, type HandlerContext } from '../../../src/runtime/rpc/table.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import type { Account } from '../../../src/shared/model/providers.ts';
import { turnInput } from '../engines/fakes.ts';
import { harness, row } from './harness.ts';

const id = 'credit-account';
const secret = 'credit-slot';
const linked = 'linked-credit-account';
const ME = { kind: 'person', name: 'Owner' } as const;

function world(db?: Db) {
  const h = harness({ db });
  const putVault = (replace = false) => {
    const key = randomUUID();
    const cipher = randomBytes(32);
    h.vault.set(secret, key);
    if (replace) h.db.run('UPDATE secrets SET cipher = ? WHERE id = ?', [cipher, secret]);
    else h.db.run("INSERT INTO secrets (id, label, kind, cipher, created_at) VALUES (?, ?, 'api_key', ?, 1)", [secret, secret, cipher]);
  };
  if (!db) {
    putVault();
    h.repo.save(row(id, { provider: 'anthropic', secretId: `secret://${secret}`, credits: true, baseUrl: 'https://api.anthropic.com/v1' }));
  }
  const owner = h.service.creditOwner;
  const approve = async () => owner.approve(id, ME);
  const engine = (fetch: FetchFn, apiKey = (account: Account) => h.service.apiKey(account.id)) => new AnthropicEngine({
    apiKey, fetch, creditRequest: (account, key, url) => owner.request(account, key, url),
  });
  const snapshot = () => h.service.get(id)!;
  return { ...h, putVault, approve, owner, engine, snapshot };
}

test('migration ignores an ordinary grant from a pre-release build; updates and Account payloads cannot grant', () => {
  const db = new Db(':memory:');
  // Simulate the never-shipped draft that still accepted an ordinary update.
  migrate(db, { until: 135 });
  db.exec('ALTER TABLE accounts ADD COLUMN prepaid_only INTEGER NOT NULL DEFAULT 0');
  db.run("UPDATE meta SET value = '136' WHERE key = 'schema'");
  db.run("INSERT INTO accounts (id, provider, label, auth, state, priority, enabled, detected, created_at, credits, prepaid_only) VALUES (?, 'anthropic', 'API', 'api_key', 'ok', 0, 1, 0, 1, 1, 1)", [id]);
  const h = world(db);
  assert.equal(h.snapshot().prepaidOnly, undefined);
  assert.equal(h.repo.save({ ...h.snapshot(), prepaidOnly: true }).prepaidOnly, undefined);
  const patch = { label: 'API renamed', prepaidOnly: true };
  assert.throws(() => h.service.update(id, patch), { code: 'bad_request' });
});

test('RPC: the person in every mode, a named agent only in Trust AI, a session without a name never', async () => {
  const h = world();
  const table = new HandlerTable();
  register(table);
  let mode = 'trust';
  const context = (scope: ClientScope) => ({
    scope, secure: secureScope(scope), signal: new AbortController().signal, services: {
      accounts: h.service, security: { current: () => ({ mode }) },
      settings: { get: () => ({ security: { mode }, profile: { name: 'Stan' } }) },
      org: { get: (agentId: string) => (agentId === 'ag_ben' ? { id: agentId, name: 'Ben' } : agentId === 'ag_old' ? { id: agentId, name: 'Old', archivedAt: 1 } : undefined) },
    },
  }) as unknown as HandlerContext;
  const handler = table.get('accounts.creditApproval')!.handler;
  const refused = async (scope: ClientScope, message?: RegExp) => assert.rejects(async () => handler({ id, action: 'prepare' }, context(scope)),
    (error: { code?: string; message: string }) => error.code === 'forbidden' && (message === undefined || message.test(error.message)));
  const ben: ClientScope = { kind: 'owner', agentId: 'ag_ben' };
  for (const scope of [{ kind: 'owner' }, { kind: 'owner', agentId: 'ag_gone' }, { kind: 'owner', agentId: 'ag_old' },
    { kind: 'owner', agentId: 'ag_ben', person: true }, { kind: 'owner', agentId: 'ag_ben', main: true },
    { kind: 'device', secure: false }] as ClientScope[]) await refused(scope);
  mode = 'secure';
  await refused(ben, /In Secure mode only Stan confirms credit-only use, in Settings › Models\./);
  await refused({ kind: 'owner' });
  const owner = context({ kind: 'owner', person: true });
  assert.throws(() => table.get('accounts.update')!.handler({ id, prepaidOnly: true } as never, owner), { code: 'bad_request' });
  const prepared = await handler({ id, action: 'prepare' }, owner) as { confirmation: string };
  assert.equal(h.snapshot().prepaidOnly, undefined);
  await handler({ id, action: 'confirm', confirmation: prepared.confirmation }, owner);
  assert.equal(h.snapshot().prepaidOnly, true);
  assert.equal(h.snapshot().prepaidApproval?.by, 'person');
  await assert.rejects(async () => handler({ id, action: 'confirm', confirmation: prepared.confirmation }, owner), { code: 'forbidden' });
  await handler({ id, action: 'revoke' }, owner);
  assert.equal(h.snapshot().prepaidOnly, undefined);
  mode = 'trust'; // the agent's own wf
  const mine = await handler({ id, action: 'prepare' }, context(ben)) as { confirmation: string };
  await handler({ id, action: 'confirm', confirmation: mine.confirmation }, context(ben));
  assert.deepEqual(h.snapshot().prepaidApproval, { by: 'agent', name: 'Ben', at: h.clock.now() });
});

test('current bytes are checked at the final URL and rotated or edited approvals never return', async () => {
  const h = world();
  await h.approve();
  const input = turnInput({ account: h.snapshot() }).input;
  let sent = 0;
  const engine = h.engine(async () => { sent++; return new Response(); });
  const wrongKey = h.engine(async () => { sent++; return new Response(); }, async () => randomUUID());
  assert.equal((await wrongKey.run(input)).stop, 'error');
  const assertBlocked = async () => { assert.equal((await engine.run(input)).error?.code, 'forbidden'); assert.equal(sent, 0); };
  h.service.update(id, { enabled: false });
  await assertBlocked();
  h.repo.save({ ...h.snapshot(), enabled: true, state: 'ok' });
  h.env.HTTPS_PROXY = 'https://proxy.invalid';
  await assertBlocked();
  delete h.env.HTTPS_PROXY;
  h.putVault(true);
  await assertBlocked();
  assert.equal(h.snapshot().prepaidOnly, undefined);

  await h.approve();
  const before = h.snapshot();
  h.repo.save({ ...before, baseUrl: 'https://proxy.invalid/v1' });
  assert.throws(() => h.owner.prepare(id), { code: 'bad_request' });
  h.repo.save(before); // settings relay reverting to the old connection doesn't regrant it
  assert.equal(h.snapshot().prepaidOnly, undefined);
  await assertBlocked();
  await h.approve();
  h.repo.remove(id);
  h.repo.save(before); // same id recreated/imported
  assert.equal(h.snapshot().prepaidOnly, undefined);
  await assertBlocked();
  await h.approve();
  h.owner.revoke(id);
  await assertBlocked();
});

test('a rotation or revocation before confirmation never approves', async () => {
  const h = world();
  const old = h.owner.prepare(id).confirmation;
  h.putVault(true);
  await assert.rejects(h.owner.confirm(id, old, ME), { code: 'forbidden' });
  const pending = h.approve();
  h.owner.revoke(id); // while key resolution yields
  await assert.rejects(pending, { code: 'forbidden' });
  assert.equal(h.snapshot().prepaidOnly, undefined);
});

for (const reason of ['revocation', 'rotation']) test(`${reason} between requests sends no stale second POST`, async () => {
  const h = world();
  await h.approve();
  let sent = 0, dispatched = 0;
  const engine = h.engine(async (url, init) => {
    assert.equal(url, CREDIT_MESSAGES_URL);
    assert.equal(init.redirect, 'error');
    sent++;
    return new Response('data: {"type":"message_delta","delta":{"stop_reason":"pause_turn"}}\n\n');
  });
  const result = await engine.run(turnInput({ account: h.snapshot(), beforeDispatch: () => {
    if (++dispatched !== 2) return;
    if (reason === 'revocation') h.owner.revoke(id);
    else h.putVault(true);
  } }).input);
  assert.equal(result.error?.code, 'forbidden');
  assert.equal(sent, 1);
});

test('a provider refusal holds durably, also by handle alias; owner alone can reconfirm', async () => {
  const h = world();
  await h.approve();
  const preparedBeforeExhaustion = h.owner.prepare(id).confirmation;
  h.repo.save(row(linked, { provider: 'anthropic', secretId: secret }));
  let sent = 0;
  const engine = h.engine(async () => {
    sent++;
    return Response.json({ type: 'error', error: { type: 'invalid_request_error', message: 'Your credit balance is too low' } }, { status: 400 });
  });
  const result = await engine.run(turnInput({ account: h.snapshot() }).input);
  assert.match(result.error?.message ?? '', /Check the balance/);
  assert.equal(h.snapshot().prepaidCreditHeld, true);
  assert.equal(h.repo.get(linked)?.prepaidCreditHeld, true);
  await assert.rejects(h.owner.confirm(id, preparedBeforeExhaustion, ME), { code: 'forbidden' });
  h.service.update(id, { enabled: false, credits: false });
  h.repo.save({ ...h.snapshot(), state: 'ok', enabled: true, credits: true });
  const restarted = world(h.db);
  assert.equal(restarted.snapshot().prepaidCreditHeld, true);
  assert.equal((await engine.run(turnInput({ account: h.repo.get(linked)! }).input)).error?.code, 'forbidden');
  assert.equal((await engine.run(turnInput({ account: restarted.snapshot() }).input)).error?.code, 'forbidden');
  assert.equal(sent, 1);
  restarted.vault.set(secret, h.vault.get(secret)!);
  await restarted.approve();
  assert.equal(h.snapshot().prepaidCreditHeld, undefined);
  assert.equal(h.repo.get(linked)?.prepaidCreditHeld, undefined);
});

test('a late exhaustion response cannot affect a newly approved credential', async () => {
  const h = world();
  await h.approve();
  const engine = h.engine(async () => {
    h.putVault(true);
    await h.approve();
    return Response.json({ error: { type: 'invalid_request_error', message: 'Your credit balance is too low' } }, { status: 400 });
  });
  await engine.run(turnInput({ account: h.snapshot() }).input);
  assert.equal(h.snapshot().prepaidOnly, true);
  assert.equal(h.snapshot().prepaidCreditHeld, undefined);
});

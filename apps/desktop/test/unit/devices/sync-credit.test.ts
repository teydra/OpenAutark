// #504, one owner approval for every PC of the company (devices/sync/kinds/credit.ts): linked PCs on the rig's fake mesh,
// each with its own sealing keychain, vault and account service; made-up keys only, no request leaves the process.
// Owns: these assertions. Never: a real key, channel or keychain.

import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CREDIT_MESSAGES_URL } from '../../../src/runtime/accounts/credit-owner.ts';
import { AccountRepo } from '../../../src/runtime/accounts/repo.ts';
import { forgetCreditApproval } from '../../../src/runtime/portability/machine-bound.ts';
import { SecretVault } from '../../../src/runtime/secrets/service.ts';
import { readSecurityChanges } from '../../../src/runtime/settings/security-log.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { harness, row } from '../accounts/harness.ts';
import { fakeHost } from './fakes.ts';
import { link, makePc, Net, settle } from './sync-net.ts';

const ID = 'credit-account';
const KEY = 'sk-ant-test-0000000000000001';
const OTHER = 'sk-ant-test-0000000000000002';

/** A keychain that seals anew at every write, as the real ones do. */
function sealingHost() {
  const host = fakeHost();
  const plain = host.decrypt;
  const seal = host.encrypt;
  host.encrypt = async (value: string) => Buffer.concat([Buffer.from(`${randomUUID()}|`), await seal(value)]);
  host.decrypt = async (cipher: Uint8Array) => plain(Buffer.from(cipher).subarray(37));
  return host;
}

function pcWith(net: Net, id: string) {
  const pc = makePc(net, id);
  const host = sealingHost();
  const log = pc.h.services.log;
  const vault = new SecretVault({ db: pc.h.db, host, clock: pc.h.clock, log });
  const accounts = harness({
    db: pc.h.db, bus: pc.h.bus,
    secrets: {
      save: async (input) => ({ id: (await vault.save(input)).id }),
      read: async (secret: string) => { try { return await vault.use(secret, 'system'); } catch { return undefined; } },
      remove: (secret: string) => vault.remove(secret),
      has: (secret: string) => Boolean(pc.h.db.get('SELECT 1 FROM secrets WHERE id = ?', [secret])),
    },
  });
  vault.observe(() => pc.h.bus.emit('secrets.changed', {}));
  Object.assign(pc.h.services, { secrets: vault, accounts: accounts.service, host });
  pc.restart();
  const owner = accounts.service.creditOwner;
  const account = () => accounts.service.get(ID);
  return Object.assign(pc, {
    vault, owner, account, accounts: accounts.service, host,
    approved: () => account()?.prepaidOnly === true,
    approve: async () => owner.approve(ID, { kind: 'person', name: 'Owner' }),
    /** The last check before a request; throws when this PC may not send it. */
    send: () => owner.request(account()!, KEY, CREDIT_MESSAGES_URL),
  });
}
type CreditPc = ReturnType<typeof pcWith>;

const rounds = async () => { for (let i = 0; i < 4; i++) await settle(); };

/** The key and its credit account, made on one PC. */
async function seed(pc: CreditPc): Promise<string> {
  const key = await pc.vault.save({ label: 'Anthropic key', kind: 'api_key', value: KEY });
  new AccountRepo(pc.h.db).save(row(ID, { provider: 'anthropic', secretId: `secret://${key.id}`, credits: true, baseUrl: 'https://api.anthropic.com/v1' }));
  pc.h.bus.emit('account.upserted', pc.account()!);
  return key.id;
}

/** Two linked PCs that both hold the account and its key. */
async function two() {
  const net = new Net();
  const a = pcWith(net, 'dev_a');
  const b = pcWith(net, 'dev_b');
  link(a, b);
  const secret = await seed(a);
  await rounds();
  assert.equal(await b.vault.use(secret, 'ag_test'), KEY, 'the key travelled');
  assert.equal(b.approved(), false);
  return { net, a, b, secret };
}

test('one approval counts on every PC of the company, on one linked later too', async () => {
  const { net, a, b } = await two();
  await a.approve();
  await rounds();
  assert.equal(b.approved(), true);
  assert.equal(typeof b.send(), 'function', 'B may send with it');
  const c = pcWith(net, 'dev_c');
  link(a, c);
  await rounds();
  assert.equal(c.approved(), true, 'a PC that joins gets the approval with the key');
  assert.equal(typeof c.send(), 'function');
  for (const pc of [a, b, c]) assert.ok(!JSON.stringify([pc.h.db.all('SELECT * FROM kv'), pc.h.db.all('SELECT * FROM sync_units'), pc.h.db.all('SELECT * FROM account_credit_grant')]).includes(KEY));
});

test('removing the approval on any PC removes it everywhere, also for a PC linked later', async () => {
  const { net, a, b } = await two();
  await a.approve();
  await rounds();
  const stale = b.account()!;
  b.owner.revoke(ID);
  await rounds();
  assert.equal(a.approved(), false);
  assert.equal(b.approved(), false);
  assert.throws(() => a.owner.request(stale, KEY, CREDIT_MESSAGES_URL), { code: 'forbidden' });
  const c = pcWith(net, 'dev_c');
  link(a, c);
  await rounds();
  assert.equal(c.approved(), false);
  await b.approve();
  await rounds();
  for (const pc of [a, b, c]) assert.equal(pc.approved(), true, 'the next owner click counts everywhere again');
});

test('a different key behind the same handle is not approved on that PC', async () => {
  const { a, b, secret } = await two();
  // B's keychain entry resolves to another key (no change event, so the vault sync does not even out the two).
  b.h.db.run('UPDATE secrets SET cipher = ? WHERE id = ?', [await b.host.encrypt(OTHER), secret]);
  await a.approve();
  await rounds();
  assert.equal(a.approved(), true);
  assert.equal(b.approved(), false);
  b.h.bus.emit('secrets.changed', {});
  await rounds();
  assert.equal(b.approved(), false);
  assert.equal(a.approved(), true, 'and A keeps its own');
});

test('a replaced key invalidates the approval on every PC and the old one does not bring it back', async () => {
  const { a, b, secret } = await two();
  await a.approve();
  await rounds();
  await a.vault.save({ id: secret, label: 'Anthropic key', kind: 'api_key', value: OTHER });
  await rounds();
  assert.equal(a.approved(), false);
  assert.equal(b.approved(), false);
  await a.vault.save({ id: secret, label: 'Anthropic key', kind: 'api_key', value: KEY });
  await rounds();
  assert.equal(a.approved(), false);
  assert.equal(b.approved(), false);
});

test('renaming the key on one PC keeps the approval: the same value is not sealed anew on the others', async () => {
  const { a, b, secret } = await two();
  await a.approve();
  await rounds();
  await a.vault.save({ id: secret, label: 'Anthropic credits key', kind: 'api_key' });
  await rounds();
  assert.equal(b.vault.list().find((info) => info.id === secret)?.label, 'Anthropic credits key');
  assert.equal(a.approved(), true);
  assert.equal(b.approved(), true);
});

test('switching plan credits off or removing the account on one PC withdraws the approval everywhere', async () => {
  for (const how of ['off', 'remove']) {
    const { a, b } = await two();
    await a.approve();
    await rounds();
    if (how === 'off') a.accounts.update(ID, { credits: false }); else await a.accounts.remove(ID);
    await rounds();
    assert.equal(b.approved(), false, how);
    assert.equal(b.h.db.get<{ fingerprint: string | null }>('SELECT fingerprint FROM account_credit_grant WHERE account_id = ?', [ID])?.fingerprint, null, how);
  }
});

test('a hold on one PC stays until the owner confirms again, on any PC', async () => {
  const { a, b } = await two();
  await a.approve();
  await rounds();
  b.send()!(); // the provider refused B: no credits left
  assert.equal(b.account()!.prepaidCreditHeld, true);
  b.h.bus.emit('account.upserted', b.account()!);
  await rounds();
  assert.equal(b.account()!.prepaidCreditHeld, true);
  await a.approve();
  await rounds();
  assert.equal(b.account()!.prepaidCreditHeld, undefined);
  assert.equal(typeof b.send(), 'function');
});

test("a member's PC gets no approval and none is taken from it", async () => {
  const { net, a } = await two();
  const e = pcWith(net, 'dev_e');
  link(a, e, 'per_lena000001');
  await rounds();
  await a.approve();
  await rounds();
  assert.equal(e.h.db.get('SELECT 1 FROM account_credit_grant'), undefined);
  const forged = { units: [{ k: 'credit-grants', id: ID, v: `${e.device.user}.${e.device.n}.999`, at: e.h.clock.now() + 60_000, s: { secretId: 'x', revision: randomUUID(), salt: null, fingerprint: null } }] };
  await a.handlers.get('sync.units')!(forged, 'dev_e');
  assert.equal(a.approved(), true);
});

test('a restored or imported copy carries no approval, and keeps a hold', async () => {
  const { a } = await two();
  await a.approve();
  await rounds();
  a.send()!();
  forgetCreditApproval(a.h.db.raw);
  assert.equal(a.h.db.get('SELECT 1 FROM account_credit_grant'), undefined);
  assert.equal(a.h.db.get("SELECT 1 FROM sync_units WHERE kind = 'credit-grants'"), undefined);
  assert.equal(a.approved(), false);
  assert.equal(a.account()!.prepaidCreditHeld, true);
});

test("a Trust AI agent's approval names it on every PC, in Settings and the security log", async () => {
  const { a, b } = await two();
  const ben = { kind: 'agent', id: 'ag_ben', name: 'Ben' } as const;
  await a.owner.approve(ID, ben);
  await rounds();
  const said = { by: 'agent', name: 'Ben', at: a.account()!.prepaidApproval!.at };
  assert.deepEqual(a.account()!.prepaidApproval, said);
  assert.deepEqual(b.account()!.prepaidApproval, said);
  const lines = () => readSecurityChanges(new KvRepo(b.h.db)).filter((entry) => entry.field === 'accounts.creditOnly');
  assert.deepEqual(lines().map((entry) => [entry.by, entry.at]), [[ben, said.at]]);
  b.h.bus.emit('secrets.changed', {});
  await rounds();
  assert.equal(lines().length, 1, 'taken once, logged once');
  a.owner.revoke(ID, ben);
  await rounds();
  assert.equal(b.approved(), false);
  assert.deepEqual(lines().map((entry) => entry.to.split(': ')[1]), ['not approved', 'approved for credit-only use']);
});

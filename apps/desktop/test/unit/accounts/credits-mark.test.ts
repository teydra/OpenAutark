// 3.1.44 (22.12.2026): "Plan credits" at an API key says its organisation cannot pay more than it holds, so it counts as a plan.
// The mark is for the key it was given for: another value behind the same connection starts without it, whichever way it came in
// on this PC. A value the device sync brings takes nothing: what it means for the account comes with the account's own row.
// 31.12.2026 (2.1.381): a connected key works with and without the mark, so anyone who may edit the connection sets it.
// Owns: these assertions only. Never: a real key, provider, account or keychain.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { paidCause } from '../../../src/runtime/accounts/paid-lock.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { RpcExtras } from '../../../src/runtime/rpc/extras.ts';
import { register as registerProviders } from '../../../src/runtime/rpc/handlers/providers.ts';
import { register as registerSecurity } from '../../../src/runtime/rpc/handlers/security.ts';
import { HandlerTable, secureScope, type HandlerContext } from '../../../src/runtime/rpc/table.ts';
import { SecretVault } from '../../../src/runtime/secrets/service.ts';
import { SettingsStore } from '../../../src/runtime/settings/service.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import type { Account } from '../../../src/shared/model/providers.ts';
import { SYSTEM_ID } from '../../../src/shared/ids.ts';
import { securityDefaults } from '../../../src/shared/model/security-settings.ts';
import { harness } from './harness.ts';

const WINDOW: ClientScope = { kind: 'owner', person: true };
const PHONE: ClientScope = { kind: 'device', deviceId: 'dev_full00000001', secure: true };
const AGENT_WF: ClientScope = { kind: 'owner', person: true, agentId: 'agt_felix000001' };
const MODES = ['secure', 'trust'] as const;
const KEY = 'sk-ant-test-0123456789abcdef';
const OTHER = 'sk-ant-test-fedcba9876543210';

const host = {
  encrypt: async (plain: string) => Uint8Array.from(Buffer.from(plain, 'utf8'), (byte) => byte ^ 0x5a),
  decrypt: async (cipher: Uint8Array) => Buffer.from(Uint8Array.from(cipher, (byte) => byte ^ 0x5a)).toString('utf8'),
};

/** The real account service, settings and vault behind the real handlers, called as `scope`. */
function world(mode: (typeof MODES)[number] = 'trust') {
  let settings!: SettingsStore;
  let vault!: SecretVault;
  const h = harness({ real: ({ db, bus, clock }) => {
    settings = new SettingsStore({ bus, clock, env: { locale: 'en', timezone: 'UTC' } });
    settings.update({ profile: { name: 'Mia' }, security: securityDefaults(mode) } as never);
    vault = new SecretVault({ db, host, clock });
    return { settings, secrets: { // as compose/services.ts hands it over
      save: async (input) => ({ id: (await vault.save(input)).id }), read: (id) => vault.use(id, SYSTEM_ID), remove: (id) => vault.remove(id),
      has: (id) => vault.list().some((entry) => entry.id === id), observe: (listener) => vault.observe(listener),
    } };
  } });
  const table = new HandlerTable();
  registerProviders(table);
  registerSecurity(table);
  const services = { db: h.db, accounts: h.service, settings, secrets: vault, log: { debug() {}, info() {}, warn() {}, error() {} } } as unknown as RuntimeServices;
  const rpc = async (method: string, params: unknown, scope: ClientScope): Promise<unknown> => {
    const ctx: HandlerContext = { scope, services, extras: { openPage: () => {} } as unknown as RpcExtras, topics: new Set(), signal: new AbortController().signal, secure: secureScope(scope) };
    const answer = await table.get(method)!.handler(params as never, ctx);
    await h.settle();
    return answer;
  };
  const row = (account: Pick<Account, 'id'>) => h.repo.get(account.id)!;
  return {
    ...h, settings, vault, rpc, row,
    update: (scope: ClientScope, account: Account, patch: object) => rpc('accounts.update', { id: account.id, ...patch }, scope) as Promise<Account>,
    key: async (apiKey = KEY, scope = AGENT_WF) => row(await rpc('accounts.add', { provider: 'anthropic', apiKey }, scope) as Account),
    /** A key on a catalog entry, connected and marked by the person. */
    marked: async (entry: string) => {
      const own = await rpc('accounts.add', { provider: 'anthropic', apiKey: `secret://${entry}` }, WINDOW) as Account;
      await rpc('accounts.update', { id: own.id, credits: true }, WINDOW);
      const account = row(own);
      assert.deepEqual(state(account), { credits: true, prepaidOnly: true });
      return account;
    },
    /** Does it work while paid use is off? */
    works: (account: Account) => paidCause(row(account), h.clock.now()) === undefined,
  };
}

const state = (account: Account) => ({ credits: account.credits === true, prepaidOnly: account.prepaidOnly === true });
const NONE = { credits: false, prepaidOnly: false };

for (const mode of MODES) {
  test(`${mode}: a key works with and without the mark, and the person, their phone and an agent set it and take it off`, async () => {
    for (const scope of [WINDOW, PHONE, AGENT_WF]) {
      const w = world(mode);
      const account = await w.key();
      assert.deepEqual([w.settings.get().routing.allowPaidFallback, w.works(account)], [false, true]);
      await w.update(scope, account, { credits: true });
      assert.deepEqual([state(w.row(account)), w.works(account)], [{ credits: true, prepaidOnly: true }, true]);
      await w.update(scope, account, { credits: false });
      assert.deepEqual([state(w.row(account)), w.works(account)], [NONE, true]);
    }
  });
}

test('an agent\'s new key behind a marked connection starts without the mark: accounts.update, the entry\'s value, settings.json', async () => {
  const swaps: Record<string, (w: ReturnType<typeof world>, account: Account) => unknown> = {
    'accounts.update apiKey': (w, account) => w.update(AGENT_WF, account, { apiKey: OTHER }),
    'secrets.save': (w) => w.rpc('secrets.save', { id: 'claude-key', label: 'Claude key', kind: 'api_key', value: OTHER }, AGENT_WF),
    'the vault itself (secrets.save as a tool)': (w) => w.vault.save({ id: 'claude-key', label: 'Claude key', kind: 'api_key', value: OTHER }),
    'gone and made anew': async (w) => { w.vault.remove('claude-key'); await w.vault.save({ id: 'claude-key', label: 'Claude key', kind: 'api_key', value: OTHER }); },
    'another entry in settings.json': (w, account) => w.settings.update({ providers: { [account.id]: { key: 'secret://other-key' } } } as never),
  };
  for (const [way, swap] of Object.entries(swaps)) {
    const w = world();
    await w.vault.save({ id: 'claude-key', label: 'Claude key', kind: 'api_key', value: KEY });
    await w.vault.save({ id: 'other-key', label: 'Other key', kind: 'api_key', value: `${OTHER}x` });
    const account = await w.marked('claude-key');
    await swap(w, account);
    await w.settle();
    const now = w.row(account);
    assert.deepEqual([now.credits, now.prepaidOnly, w.works(account)], [undefined, undefined, true], way);
  }
});

test('a login\'s key field counts the same; the same value again, a new name or another entry\'s value takes nothing', async () => {
  const w = world();
  const { fields } = await w.vault.saveGroup({ label: 'Anthropic', kind: 'login', fields: [{ field: 'username', kind: 'text', value: 'mia@example.test' }, { field: 'api_key', kind: 'api_key', value: KEY }] });
  const [user, key] = [fields[0]!, fields[1]!];
  const account = await w.marked(key.id);
  const group = w.vault.groups()[0]!.id;
  const field = (id: string, name: string, kind: string, value?: string) => w.rpc('secrets.saveGroup', { id: group, fields: [{ id, field: name, kind, ...(value ? { value } : {}) }] }, AGENT_WF);
  await field(user.id, 'username', 'text', 'tom@example.test');
  await field(key.id, 'api_key', 'api_key', KEY);
  await w.rpc('secrets.saveGroup', { id: group, label: 'Claude' }, AGENT_WF);
  assert.deepEqual(w.row(account), account);
  await field(key.id, 'api_key', 'api_key', OTHER);
  assert.deepEqual(state(w.row(account)), NONE);
});

test('a value the device sync brings is no swap on this PC: the mark stays, for a single entry and for a login\'s field', async () => {
  const synced = { synced: true };
  const w = world();
  await w.vault.save({ id: 'claude-key', label: 'Claude key', kind: 'api_key', value: KEY });
  const single = await w.marked('claude-key');
  await w.vault.save({ id: 'claude-key', label: 'Claude key', kind: 'api_key', value: OTHER }, synced);
  await w.settle();
  assert.equal(await w.vault.use('claude-key', SYSTEM_ID), OTHER);
  assert.deepEqual([w.row(single), w.works(single)], [single, true]);
  await w.rpc('secrets.save', { id: 'claude-key', label: 'Claude key', kind: 'api_key', value: KEY }, AGENT_WF);
  assert.deepEqual(state(w.row(single)), NONE, 'an agent here still ends it');

  const g = world();
  const { group, fields } = await g.vault.saveGroup({ label: 'Anthropic', kind: 'login', fields: [{ field: 'api_key', kind: 'api_key', value: KEY }] });
  const field = await g.marked(fields[0]!.id);
  await g.vault.saveGroup({ id: group.id, fields: [{ id: fields[0]!.id, field: 'api_key', kind: 'api_key', value: OTHER }] }, synced);
  await g.vault.save({ id: fields[0]!.id, label: 'Anthropic', kind: 'api_key', value: `${OTHER}x` }, synced);
  await g.settle();
  assert.equal(await g.vault.use(fields[0]!.id, SYSTEM_ID), `${OTHER}x`);
  assert.deepEqual([g.row(field), g.works(field)], [field, true]);
});

test('the mark is about one organisation: the person\'s own new value starts without it too, and the key goes on working', async () => {
  for (const scope of [WINDOW, PHONE]) {
    const w = world();
    await w.vault.save({ id: 'claude-key', label: 'Claude key', kind: 'api_key', value: KEY });
    const account = await w.marked('claude-key');
    await w.rpc('secrets.save', { id: 'claude-key', label: 'Claude key', kind: 'api_key', value: OTHER }, scope);
    assert.deepEqual([state(w.row(account)), w.works(account)], [NONE, true]);
  }
});

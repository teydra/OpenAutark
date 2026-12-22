// 3.1.44 (22.12.2026): "Plan credits" at an API key frees it of the paid lock, so while paid use is off only a person sets
// that mark, in Secure and in Trust AI mode; an agent hears where the switch is and what it can prepare. Taking the mark off is
// everyone's, a key marked before stays marked, and with paid use on nothing changed. The mark and the person's yes are for the
// value they were given for: another value behind the same connection starts without them, whichever way it came in on this PC. A value
// the device sync brings takes nothing: what it means for the account comes with the account's own row.
// Owns: these assertions only. Never: a real key, provider, account or keychain.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { workCause } from '../../../src/runtime/accounts/paid-lock.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { RpcExtras } from '../../../src/runtime/rpc/extras.ts';
import { register as registerProviders } from '../../../src/runtime/rpc/handlers/providers.ts';
import { register as registerSecurity } from '../../../src/runtime/rpc/handlers/security.ts';
import { HandlerTable, secureScope, type HandlerContext } from '../../../src/runtime/rpc/table.ts';
import { SecretVault } from '../../../src/runtime/secrets/service.ts';
import { settingsTools } from '../../../src/runtime/settings/pages-tool.ts';
import { SettingsStore } from '../../../src/runtime/settings/service.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import type { Account } from '../../../src/shared/model/providers.ts';
import { SYSTEM_ID } from '../../../src/shared/ids.ts';
import { securityDefaults } from '../../../src/shared/model/security-settings.ts';
import { harness } from './harness.ts';

const WINDOW: ClientScope = { kind: 'owner', person: true };
const PHONE: ClientScope = { kind: 'device', deviceId: 'dev_full00000001', secure: true };
const AGENT_WF: ClientScope = { kind: 'owner', person: true, agentId: 'agt_felix000001' };
const SCRIPT: ClientScope = { kind: 'owner' };
const MCP: ClientScope = { kind: 'agent', agentId: 'agt_felix000001', runId: 'run_1' };
const MODES = ['secure', 'trust'] as const;
const KEY = 'sk-ant-test-0123456789abcdef';
const OTHER = 'sk-ant-test-fedcba9876543210';
const REFUSED = /Paid use is off, .*so only Mia sets it: Settings › Models, the switch "Plan credits" at the key\. What I can do is prepare it: look in the provider's Console .* Nothing was changed\./;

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
    /** A key an agent connected: it waits for the person. */
    key: async (apiKey = KEY, scope = AGENT_WF) => row(await rpc('accounts.add', { provider: 'anthropic', apiKey }, scope) as Account),
    /** A key on a catalog entry, connected and marked by the person. */
    marked: async (entry: string) => {
      const own = await rpc('accounts.add', { provider: 'anthropic', apiKey: `secret://${entry}` }, WINDOW) as Account;
      await rpc('accounts.update', { id: own.id, credits: true }, WINDOW);
      const account = row(own);
      assert.deepEqual(state(account), { credits: true, prepaidOnly: true, yes: true });
      return account;
    },
    /** Does the agents' own work run on it while paid use is off? */
    works: (account: Account) => workCause(row(account), h.clock.now()) === undefined,
  };
}

const state = (account: Account) => ({ credits: account.credits === true, prepaidOnly: account.prepaidOnly === true, yes: account.personKey !== undefined });
const NONE = { credits: false, prepaidOnly: false, yes: false };

for (const mode of MODES) {
  test(`${mode}: while paid use is off an agent or a script cannot mark a key as plan credits, by no route; it hears who can and what it can prepare`, async () => {
    for (const scope of [AGENT_WF, SCRIPT, MCP]) {
      const w = world(mode);
      const account = await w.key();
      await assert.rejects(w.update(scope, account, { credits: true }), REFUSED, scope.kind);
      await assert.rejects(w.update(scope, account, { credits: true, label: 'Research', enabled: false }), REFUSED);
      await assert.rejects(w.update(scope, account, { credits: true, apiKey: OTHER }), REFUSED);
      assert.deepEqual(w.row(account), account, 'nothing of a refused call was done');
      assert.equal(w.works(account), false);
    }
    const w = world(mode);
    const account = await w.key();
    const change = settingsTools({ call: (method, params, scope) => w.rpc(method, params, scope) }).find((tool) => tool.name === 'settings.change')!;
    const tom = { agent: { id: 'ag_tom', name: 'Tom' }, runId: 'run_1', signal: new AbortController().signal } as unknown as ToolContext;
    await assert.rejects(async () => change.run({ call: { method: 'accounts.update', params: { id: account.id, credits: true } } }, tom), REFUSED);
    assert.equal(w.works(account), false);
  });

  test(`${mode}: the person marks it, in the window and on the phone; off is an agent's to say; a key marked before stays so`, async () => {
    for (const scope of [WINDOW, PHONE]) {
      const w = world(mode);
      const account = await w.key();
      await w.update(scope, account, { credits: true });
      assert.deepEqual([w.row(account).prepaidOnly, w.works(account)], [true, true]);
      await w.update(AGENT_WF, account, { credits: true, label: 'Research' });
      assert.deepEqual([w.row(account).label, w.row(account).credits], ['Research', true], 'said again about a marked key it opens nothing new');
      await assert.rejects(w.update(AGENT_WF, account, { credits: true, apiKey: OTHER }), REFUSED, 'with another key it would');
      assert.equal(w.row(account).credits, true);
      await w.update(AGENT_WF, account, { credits: false });
      assert.deepEqual([w.row(account).credits, w.works(account)], [undefined, false]);
      await assert.rejects(w.update(AGENT_WF, account, { credits: true }), REFUSED, 'off is a no from then on');
    }
  });

  test(`${mode}: with paid use on an agent sets the mark as before; switched off again, the mark stays`, async () => {
    const w = world(mode);
    const account = await w.key();
    w.settings.update({ routing: { allowPaidFallback: true } } as never);
    await w.update(AGENT_WF, account, { credits: true });
    w.settings.update({ routing: { allowPaidFallback: false } } as never);
    assert.deepEqual([w.row(account).credits, w.works(account)], [true, true]);
  });
}

test('an agent\'s new key behind a marked connection starts without the mark and the yes: accounts.update, the entry\'s value, settings.json', async () => {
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
    assert.deepEqual([now.credits, now.prepaidOnly, w.works(account)], [undefined, undefined, false], way);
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

test('a value the device sync brings is no swap on this PC: the mark and the person\'s yes stay, for a single entry and for a login\'s field', async () => {
  const synced = { synced: true };
  const w = world();
  await w.vault.save({ id: 'claude-key', label: 'Claude key', kind: 'api_key', value: KEY });
  const single = await w.marked('claude-key');
  await w.vault.save({ id: 'claude-key', label: 'Claude key', kind: 'api_key', value: OTHER }, synced);
  await w.settle();
  assert.equal(await w.vault.use('claude-key', SYSTEM_ID), OTHER);
  assert.deepEqual([w.row(single), w.works(single)], [single, true]);
  await w.rpc('secrets.save', { id: 'claude-key', label: 'Claude key', kind: 'api_key', value: KEY }, AGENT_WF);
  assert.deepEqual(state(w.row(single)), NONE, 'an agent here still ends both');

  const g = world();
  const { group, fields } = await g.vault.saveGroup({ label: 'Anthropic', kind: 'login', fields: [{ field: 'api_key', kind: 'api_key', value: KEY }] });
  const field = await g.marked(fields[0]!.id);
  await g.vault.saveGroup({ id: group.id, fields: [{ id: fields[0]!.id, field: 'api_key', kind: 'api_key', value: OTHER }] }, synced);
  await g.vault.save({ id: fields[0]!.id, label: 'Anthropic', kind: 'api_key', value: `${OTHER}x` }, synced);
  await g.settle();
  assert.equal(await g.vault.use(fields[0]!.id, SYSTEM_ID), `${OTHER}x`);
  assert.deepEqual([g.row(field), g.works(field)], [field, true]);
});

test('the person\'s own new value keeps their yes to the key; the credits mark is about one organisation and starts anew', async () => {
  for (const scope of [WINDOW, PHONE]) {
    const w = world();
    await w.vault.save({ id: 'claude-key', label: 'Claude key', kind: 'api_key', value: KEY });
    const account = await w.marked('claude-key');
    await w.rpc('secrets.save', { id: 'claude-key', label: 'Claude key', kind: 'api_key', value: OTHER }, scope);
    assert.deepEqual(state(w.row(account)), { credits: false, prepaidOnly: false, yes: true });
    assert.equal(w.works(account), true);
    await w.rpc('secrets.save', { id: 'claude-key', label: 'Claude key', kind: 'api_key', value: KEY }, AGENT_WF);
    assert.deepEqual([state(w.row(account)), w.works(account)], [NONE, false], 'an agent\'s value after it is not theirs');
  }
});

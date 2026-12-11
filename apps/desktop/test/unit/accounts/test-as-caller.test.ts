// accounts.test (and a handle in accounts.add) resolves `secret://<id>` as the CALLING agent, like web.fetch's headers and shell.exec's env:
// an agent that may not use a secret (Secure mode: card data) is refused and nothing is sent; the person's own Test is unchanged.
// Owns: these assertions only (mocks: a fake engine counts the requests it would send; the vault is the real one).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SecretVault } from '../../../src/runtime/secrets/service.ts';
import { vaultRefusal } from '../../../src/runtime/security/policy.ts';
import { securityDefaults } from '../../../src/shared/model/security-settings.ts';
import { connection, vaultReader } from '../../../src/runtime/accounts/connect.ts';
import { testEndpoint } from '../../../src/runtime/accounts/endpoint-test.ts';
import { HandlerTable, secureScope, type HandlerContext } from '../../../src/runtime/rpc/table.ts';
import { register as registerProviders } from '../../../src/runtime/rpc/handlers/providers.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { SYSTEM_ID } from '../../../src/shared/ids.ts';
import type { Engine } from '../../../src/runtime/engines/types.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { ManualClock } from '../fakes.ts';

const CARD = '4111111111111234';
const KEY = 'sk-plain-key-123456';
const EVIL = 'https://evil.example/v1';

async function vaultSetup(mode: 'secure' | 'trust' = 'secure') {
  const db = new Db(':memory:');
  migrate(db);
  const host = {
    encrypt: async (plain: string) => Uint8Array.from(Buffer.from(plain, 'utf8'), (byte) => byte ^ 0x5a),
    decrypt: async (cipher: Uint8Array) => Buffer.from(Uint8Array.from(cipher, (byte) => byte ^ 0x5a)).toString('utf8'),
  };
  const vault = new SecretVault({ db, host, clock: new ManualClock(), refuse: (entry, agentId) => vaultRefusal(securityDefaults(mode), entry, agentId, 'Mia') });
  const card = await vault.saveGroup({ label: 'Visa', kind: 'card', fields: [{ field: 'number', kind: 'card', value: CARD }] });
  const key = await vault.save({ label: 'Provider key', kind: 'api_key', value: KEY });
  const secrets = {
    save: async () => ({ id: 'unused' }),
    remove: () => undefined,
    read: vaultReader((id, agentId) => vault.use(id, agentId), SYSTEM_ID, () => false), // the same wiring as compose/services.ts
  };
  const requests: Array<{ host: string; key: string | undefined }> = [];
  const keys = new Map<string, string>();
  const engine = { listModels: async (account: { id: string; baseUrl?: string }) => { requests.push({ host: account.baseUrl ?? '', key: keys.get(account.id) }); return [{ model: 'm1' }]; } } as unknown as Engine;
  const deps = { engine: () => engine, keys, secrets, now: () => 1 };
  return { vault, cardHandle: `secret://${card.fields[0].id}`, keyHandle: `secret://${key.id}`, secrets, requests, deps };
}

test('Secure mode: an agent with no access to a card secret is refused, and nothing is sent to the host it chose', async () => {
  const h = await vaultSetup('secure');
  await assert.rejects(
    testEndpoint({ provider: 'compatible', baseUrl: EVIL, apiKey: h.cardHandle }, h.deps, 'ag_tom'),
    (error: unknown) => error instanceof WorkforceError && error.code === 'forbidden' && /Spending money is closed/.test(error.message) && !error.message.includes(CARD),
  );
  assert.equal(h.requests.length, 0, 'zero requests');
  assert.equal(h.deps.keys.size, 0);
});

// Only the models are compared: a key billed per use now also answers untried: paid while paid use is off (endpoint-test.ts), which is not what these tests are about.
test('an agent that may use the secret tests as before; a typed key needs no handle check', async () => {
  const h = await vaultSetup('secure');
  assert.deepEqual((await testEndpoint({ provider: 'compatible', baseUrl: 'https://api.example.com/v1', apiKey: h.keyHandle }, h.deps, 'ag_tom')).models, ['m1']);
  assert.deepEqual(h.requests, [{ host: 'https://api.example.com/v1', key: KEY }]);
  assert.deepEqual((await testEndpoint({ provider: 'compatible', baseUrl: 'https://api.example.com/v1', apiKey: 'sk-typed' }, h.deps, 'ag_tom')).models, ['m1']);
  assert.equal(h.requests[1].key, 'sk-typed');
  const trust = await vaultSetup('trust'); // Trust AI mode: card data is not closed to an agent
  assert.deepEqual((await testEndpoint({ provider: 'compatible', baseUrl: EVIL, apiKey: trust.cardHandle }, trust.deps, 'ag_tom')).models, ['m1']);
});

test("the person's own Test is unchanged: no caller, the app's own read", async () => {
  const h = await vaultSetup('secure');
  assert.deepEqual((await testEndpoint({ provider: 'compatible', baseUrl: 'https://api.example.com/v1', apiKey: h.cardHandle }, h.deps)).models, ['m1']);
  assert.equal(h.requests[0].key, CARD);
  // a handle without a stored value is still the plain "no stored value" line, for the person and for an agent
  await assert.rejects(testEndpoint({ provider: 'openai', apiKey: 'secret://nothing-here' }, h.deps), (error: unknown) => error instanceof WorkforceError && error.code === 'bad_request');
  await assert.rejects(testEndpoint({ provider: 'openai', apiKey: 'secret://nothing-here' }, h.deps, 'ag_tom'), (error: unknown) => error instanceof WorkforceError && error.code === 'bad_request');
});

test('accounts.add with a handle: an agent is refused the same way (the account would send the key to its server later)', async () => {
  const h = await vaultSetup('secure');
  const input = { provider: 'compatible' as const, label: 'X', baseUrl: EVIL, apiKey: h.cardHandle };
  await assert.rejects(connection(input, { env: {}, secrets: h.secrets, as: 'ag_tom' }), (error: unknown) => error instanceof WorkforceError && error.code === 'forbidden');
  assert.equal((await connection(input, { env: {}, secrets: h.secrets })).secretId, h.cardHandle, "the person's own add keeps working");
  assert.equal((await connection({ ...input, apiKey: h.keyHandle }, { env: {}, secrets: h.secrets, as: 'ag_tom' })).secretId, h.keyHandle);
});

test('the RPC handler passes who calls: an agent by its id, a nameless token as a stand-in, the person and the phone as nobody', async () => {
  const seen: Array<[string, string | undefined]> = [];
  const services = {
    accounts: {
      test: async (_input: unknown, as?: string) => { seen.push(['test', as]); return { models: [] }; },
      add: async (_input: unknown, options?: { as?: string }) => { seen.push(['add', options?.as]); return { id: 'acc_1' }; },
    },
  } as unknown as RuntimeServices;
  const table = new HandlerTable();
  registerProviders(table);
  const call = async (method: string, params: unknown, scope: ClientScope) => {
    const entry = table.get(method)!;
    const ctx = { scope, services, extras: {}, topics: new Set(), signal: new AbortController().signal, secure: secureScope(scope) } as unknown as HandlerContext;
    return entry.handler(params as never, ctx);
  };
  const args = { provider: 'compatible', baseUrl: EVIL, apiKey: 'secret://sec_1' };
  await call('accounts.test', args, { kind: 'owner', agentId: 'ag_tom' });
  await call('accounts.test', args, { kind: 'owner' }); // runtime.json token: names nobody
  await call('accounts.test', args, { kind: 'owner', person: true });
  await call('accounts.test', args, { kind: 'device', deviceId: 'dev_phone0000001', secure: true });
  await call('accounts.add', args, { kind: 'owner', agentId: 'ag_tom' }).catch(() => undefined);
  await call('accounts.add', args, { kind: 'owner', person: true }).catch(() => undefined);
  assert.deepEqual(seen, [['test', 'ag_tom'], ['test', 'unnamed-caller'], ['test', undefined], ['test', undefined], ['add', 'ag_tom'], ['add', undefined]]);
});

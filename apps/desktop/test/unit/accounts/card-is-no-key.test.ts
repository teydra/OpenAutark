// 11.12.2026 (follow-up to #596): a card or Payment secret is never a model account's API key – for anyone, in any mode.
// Refused when an account is added, when Test runs, and where a turn resolves the key (an account added earlier, e.g. while the PC was
// in Trust mode): nothing is read from the vault and nothing is sent; the account turns "key refused". A normal api_key handle works as before.
// Owns: these assertions only (the vault is the real one wired like compose/services.ts; a request counter and a local server see what would be sent).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SecretVault } from '../../../src/runtime/secrets/service.ts';
import { isPayment, vaultRefusal } from '../../../src/runtime/security/policy.ts';
import { securityDefaults } from '../../../src/shared/model/security-settings.ts';
import { connection, NOT_A_KEY, vaultId, vaultReader } from '../../../src/runtime/accounts/connect.ts';
import { testEndpoint } from '../../../src/runtime/accounts/endpoint-test.ts';
import { AccountServiceImpl } from '../../../src/runtime/accounts/service.ts';
import { AccountRepo } from '../../../src/runtime/accounts/repo.ts';
import { recordAccountFailure } from '../../../src/runtime/accounts/failure.ts';
import { mediaKeyState } from '../../../src/runtime/media/providers/key-check.ts';
import { OpenAiEngine } from '../../../src/runtime/engines/http/openai.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { SYSTEM_ID } from '../../../src/shared/ids.ts';
import type { Engine } from '../../../src/runtime/engines/types.ts';
import type { Account } from '../../../src/shared/model/providers.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { Bus } from '../../../src/runtime/bus.ts';
import { ManualClock } from '../fakes.ts';
import { fakeFinder, fakeSpawn, testSupervisor } from '../engines/fakes.ts';
import { turnInput } from '../engines/fakes.ts';
import { serve } from '../engines/http-fixture.ts';

const CARD = '4111111111111234';
const PAY = 'pay-secret-9876';
const KEY = 'sk-plain-key-123456';
const BASE = 'https://api.example.com/v1';

async function setup(mode: 'secure' | 'trust' = 'trust') {
  const db = new Db(':memory:');
  migrate(db);
  const host = {
    encrypt: async (plain: string) => Uint8Array.from(Buffer.from(plain, 'utf8'), (byte) => byte ^ 0x5a),
    decrypt: async (cipher: Uint8Array) => Buffer.from(Uint8Array.from(cipher, (byte) => byte ^ 0x5a)).toString('utf8'),
  };
  const vault = new SecretVault({ db, host, clock: new ManualClock(), refuse: (entry, agentId) => vaultRefusal(securityDefaults(mode), entry, agentId, 'Mia') });
  const card = await vault.saveGroup({ label: 'Visa', kind: 'card', fields: [{ field: 'number', kind: 'card', value: CARD }] });
  const payment = await vault.save({ label: 'Shop login key', kind: 'api_key', value: PAY, route: 'payment' }); // any kind, filed under Payment
  const key = await vault.save({ label: 'Provider key', kind: 'api_key', value: KEY });
  let reads = 0;
  const use = vault.use.bind(vault);
  const secrets = { // the same wiring as compose/services.ts: the rule lives in vaultReader, so no port can skip it
    save: async () => ({ id: 'unused' }),
    remove: () => undefined,
    read: vaultReader((id, agentId) => { reads += 1; return use(id, agentId); }, SYSTEM_ID, (id) => { const entry = vault.entry(id); return entry !== undefined && isPayment(entry); }),
  };
  return { db, vault, secrets, reads: () => reads, handles: { card: `secret://${card.fields[0].id}`, payment: `secret://${payment.id}`, key: `secret://${key.id}` } };
}

for (const mode of ['trust', 'secure'] as const) {
  test(`${mode} mode: a card or Payment handle is refused when an account is added, by the person and by an agent; an api_key handle works`, async () => {
    const h = await setup(mode);
    for (const handle of [h.handles.card, h.handles.payment]) {
      for (const as of [undefined, 'ag_tom']) {
        await assert.rejects(
          connection({ provider: 'compatible', label: 'X', baseUrl: 'https://evil.example/v1', apiKey: handle }, { env: {}, secrets: h.secrets, as }),
          (error: unknown) => error instanceof WorkforceError && error.message === NOT_A_KEY && !error.message.includes(CARD) && !error.message.includes(PAY),
        );
      }
    }
    assert.equal(h.reads(), 0, 'the vault was never asked for the value');
    for (const as of [undefined, 'ag_tom']) {
      assert.equal((await connection({ provider: 'compatible', label: 'X', baseUrl: BASE, apiKey: h.handles.key }, { env: {}, secrets: h.secrets, as })).secretId, h.handles.key);
    }
  });

  test(`${mode} mode: Test refuses a card or Payment handle and sends nothing; an api_key handle is tested as before`, async () => {
    const h = await setup(mode);
    const requests: Array<string | undefined> = [];
    const keys = new Map<string, string>();
    const engine = { listModels: async (account: { id: string }) => { requests.push(keys.get(account.id)); return [{ model: 'm1', efforts: [] }]; }, run: async () => ({ stop: 'done', text: 'OK' }) } as unknown as Engine;
    const deps = { engine: () => engine, keys, secrets: h.secrets, now: () => 1 };
    for (const handle of [h.handles.card, h.handles.payment]) {
      for (const as of [undefined, 'ag_tom']) {
        await assert.rejects(testEndpoint({ provider: 'compatible', baseUrl: 'https://evil.example/v1', apiKey: handle }, deps, as), (error: unknown) => error instanceof WorkforceError && error.message === NOT_A_KEY);
      }
    }
    assert.deepEqual(requests, [], 'nothing was sent');
    assert.equal(keys.size, 0);
    assert.deepEqual((await testEndpoint({ provider: 'compatible', baseUrl: BASE, apiKey: h.handles.key }, deps, 'ag_tom')).models, ['m1']);
    assert.deepEqual(requests, [KEY]);
  });
}

/** An account that already holds a handle (added before this rule, or while the PC was in Trust mode), on a real HTTP engine against a local server. */
async function accountWith(h: Awaited<ReturnType<typeof setup>>, handle: string, baseUrl: string) {
  const engine = (): Engine => { throw new Error('not used'); };
  const service = new AccountServiceImpl({
    db: h.db, bus: new Bus((error) => { throw error; }), clock: new ManualClock(), paths: { accounts: '/x/accounts' }, env: { PATH: '/usr/bin' }, homeDir: '/x/home',
    finder: fakeFinder({}), supervisor: testSupervisor(fakeSpawn(() => undefined).spawn), secrets: h.secrets,
    engines: () => ({ get: engine, all: () => [] }), mkdir: async () => {}, signInUrlMs: 0,
    detectDeps: { fetch: async () => { throw new Error('offline'); }, probeTimeoutMs: 1 },
  });
  const stored: Account = { id: 'acc_card', provider: 'openai', label: 'Mine', auth: 'api_key', baseUrl, secretId: handle, state: 'ok', priority: 0, enabled: true, detected: false, createdAt: 1 };
  new AccountRepo(h.db).save(stored);
  return { service, account: service.get('acc_card')!, engine: new OpenAiEngine({ apiKey: (account) => service.apiKey(account.id) }) };
}

for (const which of ['card', 'payment'] as const) {
  test(`turn time: an account that already holds a ${which} handle sends nothing and turns "key refused" (Secure mode, as the person switched later)`, async (t) => {
    const h = await setup('secure');
    const server = await serve((_req, res) => { res.statusCode = 200; res.end('{}'); });
    t.after(() => server.close());
    const { service, account, engine } = await accountWith(h, h.handles[which], `${server.url}/v1`);
    await assert.rejects(service.apiKey(account.id), (error: unknown) => error instanceof WorkforceError && error.message === NOT_A_KEY);
    const { input } = turnInput({ account, model: 'gpt-6.1', effort: 'low' });
    const result = await engine.run(input);
    assert.equal(result.stop, 'error');
    assert.equal(result.error?.code, 'unavailable');
    assert.equal(result.error?.message, NOT_A_KEY);
    assert.equal(result.error?.details?.keyRefused, true);
    assert.deepEqual((await engine.checkAccount(account)), { state: 'key_refused', message: NOT_A_KEY });
    assert.equal(server.requests.length, 0, 'no request left the app');
    assert.equal(h.reads(), 0, 'the vault was never asked for the value');
    recordAccountFailure({ accounts: service, clock: new ManualClock() }, account, 'gpt-6.1', result); // the turn's failure path (accounts/failure.ts)
    assert.equal(service.get(account.id)?.state, 'key_refused');
    await service.dispose();
  });
}

for (const which of ['card', 'payment'] as const) {
  test(`media key: an ElevenLabs account that holds a ${which} handle ends in key_refused, nothing is read or sent (service check and mediaKeyState)`, async () => {
    const h = await setup('secure');
    let sent = 0;
    const fetchFn = async () => { sent += 1; return new Response('{}'); };
    const { service, account } = await accountWith(h, h.handles[which], 'https://api.elevenlabs.io/v1');
    assert.equal(await mediaKeyState({ ...account, provider: 'elevenlabs' }, () => h.secrets.read(vaultId(h.handles[which])), fetchFn), 'key_refused');
    new AccountRepo(h.db).save({ ...account, provider: 'elevenlabs', baseUrl: undefined });
    const checked = await service.check(account.id);
    assert.equal(checked.state, 'key_refused');
    assert.equal(sent, 0, 'nothing was sent');
    assert.equal(h.reads(), 0, 'the vault was never asked for the value');
    await service.dispose();
  });
}

test('turn time: an account holding a normal api_key handle still sends its key', async (t) => {
  const h = await setup('secure');
  const server = await serve((_req, res) => { res.statusCode = 401; res.setHeader('content-type', 'application/json'); res.end('{"error":{"message":"no"}}'); });
  t.after(() => server.close());
  const { service, account, engine } = await accountWith(h, h.handles.key, `${server.url}/v1`);
  assert.equal(await service.apiKey(account.id), KEY);
  await engine.checkAccount(account);
  assert.ok(server.requests.length > 0, 'the check reached the server');
  assert.ok(server.requests.every((request) => request.headers.authorization === `Bearer ${KEY}`));
  await service.dispose();
});

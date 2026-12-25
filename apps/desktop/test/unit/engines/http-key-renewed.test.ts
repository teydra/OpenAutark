// 25.12.2026 (6.1.45): a key that is renewed while a turn runs (engines/http/base.ts). Until then the key was read once per
// turn, so a turn that outlasted it was refused (401) and its connection marked "key refused". Now every request after the
// first carries the key the connection holds at that moment; the first one still reads it once. A read that fails or gives
// nothing leaves the turn on the key it has, and every key the turn sent stays out of what it says. Whether a running turn
// may take the new key is the connection's word (accounts/new-key.ts sameUse): the same address and entry, and the approval it began with.
// Owns: these assertions only. Never: the network beyond loopback.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { keyReader, sameUse } from '../../../src/runtime/accounts/new-key.ts';
import { CompatibleEngine } from '../../../src/runtime/engines/http/compatible.ts';
import { SecretVault } from '../../../src/runtime/secrets/service.ts';
import { SettingsStore } from '../../../src/runtime/settings/service.ts';
import { SYSTEM_ID } from '../../../src/shared/ids.ts';
import type { Account } from '../../../src/shared/model/providers.ts';
import { harness, row } from '../accounts/harness.ts';
import { account, turnInput } from './fakes.ts';
import { sendJson, sendSse, serve } from './http-fixture.ts';

const OLD = 'sk-old-0123456789';
const NEW = 'sk-new-0123456789';

const chunk = (delta: Record<string, unknown>, finish: string | null = null) => ({ id: 'cc_1', object: 'chat.completion.chunk', created: 1, model: 'm', choices: [{ index: 0, delta, finish_reason: finish }] });
const call = (id: string) => [chunk({ tool_calls: [{ index: 0, id, type: 'function', function: { name: 'tasks__create', arguments: '{"title":"X"}' } }] }), chunk({}, 'tool_calls'), '[DONE]'];

/** A turn of two tool rounds and an answer that names both keys; `during` runs inside each tool call. */
async function turn(t: TestContext, apiKey: (account: Account, running?: boolean) => Promise<string | undefined>, during: (round: number) => void | Promise<void>, valid: (key: string) => boolean = () => true,
  connection: (baseUrl: string) => Account = (baseUrl) => account({ provider: 'compatible', auth: 'api_key', baseUrl })) {
  const server = await serve((req, res, index) => {
    if (!valid(String(req.headers.authorization).replace('Bearer ', ''))) sendJson(res, 401, { error: { message: 'Expired key' } });
    else if (index < 2) sendSse(res, call(`call_${index}`));
    else sendSse(res, [chunk({ content: `Used ${OLD} ` }), chunk({ content: `and ${NEW}.` }, 'stop'), '[DONE]']);
  });
  t.after(() => server.close());
  let round = 0;
  const { input, events } = turnInput({
    account: connection(`${server.url}/v1`), model: 'm',
    callTool: async () => { await during(round++); return { content: [{ type: 'text', text: 'created' }] }; },
  });
  const result = await new CompatibleEngine({ apiKey }).run(input);
  const said = events.filter((event: any) => event.type === 'text').map((event: any) => event.delta).join('');
  return { result, said, sent: server.hits('/v1/chat/completions').map((request) => request.headers.authorization) };
}

test('a key renewed during a turn is on the very next request, also when the old one has ended; neither key is ever said', async (t) => {
  let key = OLD;
  const asked: boolean[] = [];
  const { result, said, sent } = await turn(t, async (_account, running) => { asked.push(running === true); return key; }, (round) => { if (round === 0) key = NEW; }, (sentKey) => sentKey === key);
  assert.equal(result.stop, 'done', JSON.stringify(result.error));
  assert.deepEqual(sent, [`Bearer ${OLD}`, `Bearer ${NEW}`, `Bearer ${NEW}`]);
  assert.deepEqual(asked, [false, true, true], 'read once before the first request, and again before each later one');
  for (const text of [result.text, said]) {
    assert.doesNotMatch(text, /sk-(old|new)-/);
    assert.match(text, /^Used \[redacted\] and \[redacted\]\.$/);
  }
});

for (const [name, read] of [
  ['fails', async () => { throw new Error('the vault is locked'); }],
  ['gives nothing', async () => undefined],
] as const) {
  test(`a read during the turn that ${name} leaves the turn on the key it has`, async (t) => {
    const { result, sent } = await turn(t, async (_account, running) => (running ? read() : OLD), () => {});
    assert.equal(result.stop, 'done', JSON.stringify(result.error));
    assert.deepEqual(sent, [`Bearer ${OLD}`, `Bearer ${OLD}`, `Bearer ${OLD}`]);
  });
}

test('a turn stopped while its key is read again sends nothing more', async (t) => {
  const server = await serve((_req, res, index) => sendSse(res, call(`call_${index}`)));
  t.after(() => server.close());
  const stop = new AbortController();
  const { input } = turnInput({ account: account({ provider: 'compatible', auth: 'api_key', baseUrl: `${server.url}/v1` }), model: 'm', signal: stop.signal });
  const result = await new CompatibleEngine({ apiKey: async (_account, running) => { if (running) stop.abort(); return OLD; } }).run(input);
  assert.notEqual(result.stop, 'done');
  assert.equal(server.requests.length, 1);
});

const host = {
  encrypt: async (plain: string) => Uint8Array.from(Buffer.from(plain, 'utf8'), (byte) => byte ^ 0x5a),
  decrypt: async (cipher: Uint8Array) => Buffer.from(Uint8Array.from(cipher, (byte) => byte ^ 0x5a)).toString('utf8'),
};

for (const approved of [true, false]) {
  test(`with the real account service and vault, a key saved during the turn ${approved ? 'whose yes was kept is taken' : 'that nobody approved is not'}`, async (t) => {
    let vault!: SecretVault;
    const h = harness({ real: ({ db, bus, clock }) => {
      vault = new SecretVault({ db, host, clock });
      return { settings: new SettingsStore({ bus, clock, env: { locale: 'en', timezone: 'UTC' } }), secrets: { // as compose/services.ts hands it over
        save: async (input) => ({ id: (await vault.save(input)).id }), read: (id) => vault.use(id, SYSTEM_ID), remove: (id) => vault.remove(id),
        has: (id) => vault.list().some((entry) => entry.id === id), observe: (listener) => vault.observe(listener),
      } };
    } });
    const put = (value: string) => vault.save({ id: 'server-key', label: 'Server key', kind: 'api_key', value });
    await put(OLD);
    const { result, sent } = await turn(t, keyReader(h.service), async (round) => {
      if (round > 0) return;
      await put(NEW); // the vault takes the person's yes off the connection
      if (approved) h.service.keyByPerson('acc_1', true); // as a plugin that renews its own login does
    }, () => true, (baseUrl) => {
      h.repo.save(row('acc_1', { provider: 'compatible', baseUrl, secretId: 'secret://server-key', personKey: 'server-key' }));
      return h.repo.get('acc_1')!;
    });
    const next = approved ? NEW : OLD;
    assert.equal(result.stop, 'done', JSON.stringify(result.error));
    assert.deepEqual(sent, [`Bearer ${OLD}`, `Bearer ${next}`, `Bearer ${next}`]);
    assert.equal(h.repo.get('acc_1')!.personKey, approved ? 'server-key' : undefined);
    assert.equal(await keyReader(h.service)(h.repo.get('acc_1')!), NEW, 'the next turn reads the entry as it is');
  });
}

test('a running turn takes the new key only at the same address, from the same entry and with the approval it began with', () => {
  const began: Account = { id: 'acc_1', provider: 'compatible', label: 'Mine', auth: 'api_key', baseUrl: 'https://one.example/v1', secretId: 'secret://sec_1', state: 'ok', priority: 0, enabled: true, detected: false, createdAt: 1 };
  const yes: Account = { ...began, personKey: 'sec_1' };
  assert.equal(sameUse(began, { ...began, state: 'cooling', label: 'Renamed' }), true, 'its state and name say nothing about the key');
  assert.equal(sameUse(began, { ...began, secretId: 'sec_1' }), true, 'the same entry, written without its scheme');
  assert.equal(sameUse(began, { ...began, secretId: 'sec_2' }), false, 'a key put in its place counts from the next turn');
  const fromEnv: Account = { ...began, auth: 'env', secretId: undefined, envVar: 'ONE_KEY' };
  assert.equal(sameUse(fromEnv, fromEnv), true);
  assert.equal(sameUse(fromEnv, { ...fromEnv, envVar: 'TWO_KEY' }), false, 'another variable is another key');
  assert.equal(sameUse(began, { ...began, baseUrl: 'https://two.example/v1' }), false, 'never a new server\'s key to the old server');
  assert.equal(sameUse(began, { ...began, provider: 'openai' }), false);
  assert.equal(sameUse(began, { ...began, auth: 'none' }), false);
  assert.equal(sameUse(began, undefined), false, 'the connection is gone');
  assert.equal(sameUse(yes, yes), true, 'the person\'s yes still stands');
  assert.equal(sameUse(yes, { ...yes, secretId: 'sec_2', personKey: 'sec_2' }), false, 'also when the person entered the other key');
  assert.equal(sameUse(yes, began), false, 'somebody else swapped the key: their yes is gone');
  assert.equal(sameUse(yes, { ...yes, secretId: 'sec_2' }), false, 'the yes was for another key');
  assert.equal(sameUse({ ...began, credits: true, prepaidOnly: true }, { ...began, credits: true }), false, 'the prepaid mark ended with the old key');
});

test('a value that names another maker than the turn\'s address stays away from it: the value was changed first, the address comes next', async () => {
  const at: Account = { id: 'acc_1', provider: 'compatible', label: 'Mine', auth: 'api_key', baseUrl: 'https://api.groq.com/openai/v1', secretId: 'secret://sec_1', state: 'ok', priority: 0, enabled: true, detected: false, createdAt: 1 };
  let key = 'gsk_first';
  const read = keyReader({ get: () => at, apiKey: async () => key });
  key = 'gsk_second';
  assert.equal(await read(at, true), 'gsk_second');
  key = 'sk-ant-other';
  assert.equal(await read(at, true), undefined);
});

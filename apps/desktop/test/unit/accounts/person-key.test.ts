// 2.1.112 (review, 22.12.2026): only a key a person entered here pays for the agents' own work while paid use is off. The
// methods behind it are open to agents (a grant in Secure mode, everything in Trust AI), so the account keeps whose key it
// is: the person's add, replacement or switching on is the yes for exactly that key, their switching off takes it back, and
// nothing an agent, settings.json or an update does makes one.
// Owns: these assertions only. Never: a real key, provider or account.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { paidCause, workCause } from '../../../src/runtime/accounts/paid-lock.ts';
import { AccountRepo } from '../../../src/runtime/accounts/repo.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import type { RpcExtras } from '../../../src/runtime/rpc/extras.ts';
import { register as registerProviders } from '../../../src/runtime/rpc/handlers/providers.ts';
import { HandlerTable, secureScope, type HandlerContext } from '../../../src/runtime/rpc/table.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import { keyWaits } from '../../../src/shared/model/charge.ts';
import type { Account } from '../../../src/shared/model/providers.ts';
import { harness, row } from './harness.ts';

const WINDOW: ClientScope = { kind: 'owner', person: true };
const PHONE: ClientScope = { kind: 'device', deviceId: 'dev_full00000001', secure: true };
const AGENT_WF: ClientScope = { kind: 'owner', person: true, agentId: 'agt_felix000001' };
const SCRIPT: ClientScope = { kind: 'owner' };
const MCP: ClientScope = { kind: 'agent', agentId: 'agt_felix000001', runId: 'run_1' };
const KEY = 'sk-ant-test-0123456789abcdef';
const OTHER = 'sk-ant-test-fedcba9876543210';

/** The real account service behind the real handlers, called as `scope` in this decision mode. */
function world(mode: 'trust' | 'secure' = 'trust', env: NodeJS.ProcessEnv = {}) {
  const h = harness({ env });
  const table = new HandlerTable();
  registerProviders(table);
  const services = { accounts: h.service, settings: { get: () => ({ security: { mode } }) } } as unknown as RuntimeServices;
  const call = async (scope: ClientScope, method: string, params: object): Promise<Account> => {
    const ctx: HandlerContext = { scope, services, extras: { openPage: () => {} } as unknown as RpcExtras, topics: new Set(), signal: new AbortController().signal, secure: secureScope(scope) };
    const answer = await table.get(method)!.handler(params as never, ctx) as Account;
    await h.settle();
    return h.repo.get(answer.id)!;
  };
  /** Does the agents' own work run on it while paid use is off? */
  const works = (account: Account) => workCause(h.repo.get(account.id), h.clock.now()) === undefined;
  return { ...h, call, works };
}

for (const mode of ['trust', 'secure'] as const) {
  test(`${mode}: a key the person enters runs agents, in the window and on the phone; one an agent or a script connects waits for them`, async () => {
    for (const scope of [WINDOW, PHONE]) {
      const w = world(mode);
      const own = await w.call(scope, 'accounts.add', { provider: 'anthropic', apiKey: KEY });
      assert.equal(w.works(own), true, 'entering it was the yes');
      assert.equal(paidCause(own, w.clock.now()), 'pay_per_use', 'pictures, video and speech keep the lock');
    }
    for (const scope of [AGENT_WF, SCRIPT, MCP]) {
      const w = world(mode);
      const added = await w.call(scope, 'accounts.add', { provider: 'anthropic', apiKey: KEY });
      assert.equal(w.works(added), false, `${scope.kind}: nobody agreed to its bill`);
      assert.equal(w.works(await w.call(scope, 'accounts.update', { id: added.id, enabled: false })), false);
      assert.equal(w.works(await w.call(scope, 'accounts.update', { id: added.id, enabled: true })), false, 'nor by switching it off and on itself');
      assert.equal(w.works(await w.call(scope, 'accounts.update', { id: added.id, apiKey: OTHER })), false);
      assert.equal(w.works(await w.call(WINDOW, 'accounts.update', { id: added.id, enabled: true })), true, 'the person\'s one click');
    }
  });
}

test('a key variable of this PC: an agent that names it opens nothing, the person who picks it does', async () => {
  const w = world('trust', { ANTHROPIC_API_KEY: KEY });
  const agents = await w.call(AGENT_WF, 'accounts.add', { provider: 'anthropic', envVar: 'ANTHROPIC_API_KEY' });
  assert.equal(agents.auth, 'env');
  assert.equal(w.works(agents), false);
  const picked = await w.call(WINDOW, 'accounts.add', { provider: 'anthropic', envVar: 'ANTHROPIC_API_KEY' });
  assert.equal(picked.id, agents.id, 'the same connection');
  assert.equal(w.works(picked), true);
});

test('the yes is for that key: an agent\'s swap ends it, the person\'s own replacement gives it again', async () => {
  const w = world();
  const own = await w.call(WINDOW, 'accounts.add', { provider: 'anthropic', apiKey: KEY });
  await w.call(AGENT_WF, 'accounts.update', { id: own.id, label: 'Research', priority: 3 });
  assert.equal(w.works(own), true, 'a name or a place in the order changes nothing');
  await w.call(AGENT_WF, 'accounts.update', { id: own.id, apiKey: OTHER });
  assert.equal(w.works(own), false, 'another account may stand behind that key');
  await w.call(WINDOW, 'accounts.update', { id: own.id, apiKey: KEY });
  assert.equal(w.works(own), true);
});

test('the person\'s off takes the yes back: an agent that switches the key on again gets no work out of it; an agent\'s own pause leaves the yes', async () => {
  const w = world();
  const own = await w.call(WINDOW, 'accounts.add', { provider: 'anthropic', apiKey: KEY });
  await w.call(AGENT_WF, 'accounts.update', { id: own.id, enabled: false });
  await w.call(AGENT_WF, 'accounts.update', { id: own.id, enabled: true });
  assert.equal(w.works(own), true);
  await w.call(WINDOW, 'accounts.update', { id: own.id, enabled: false });
  await w.call(AGENT_WF, 'accounts.update', { id: own.id, enabled: true });
  assert.equal(w.works(own), false);
  w.service.update(own.id, { enabled: false }); // the agents' own tool (tools/builtin/account-steer.ts) reaches the service directly
  w.service.update(own.id, { enabled: true });
  assert.equal(w.works(own), false);
  await w.call(WINDOW, 'accounts.update', { id: own.id, enabled: true });
  assert.equal(w.works(own), true);
});

test('a key from before the update: kept and switched on as it was, no agent runs on it until the person says so – nobody recorded who entered it', () => {
  const db = new Db(':memory:');
  migrate(db, { until: 152 });
  db.run("INSERT INTO accounts (id, provider, label, auth, secret_id, state, priority, enabled, detected, created_at) VALUES ('acc_old', 'anthropic', 'Anthropic', 'api_key', 'sec_old', 'ok', 0, 1, 0, 1)");
  migrate(db);
  const old = new AccountRepo(db).get('acc_old')!;
  assert.deepEqual([old.enabled, old.state, old.secretId], [true, 'ok', 'sec_old'], 'pictures and voice go on as before');
  assert.equal(workCause(old, 2), 'pay_per_use');
});

test('"Let agents use it" after an agent\'s step: the phone asks for another tap before saving the person\'s yes', async () => {
  const w = world();
  const added = await w.call(AGENT_WF, 'accounts.add', { provider: 'anthropic', apiKey: KEY });
  assert.equal(keyWaits(added), true);
  w.upserts.length = 0;
  const yes = { id: added.id, enabled: true };
  await assert.rejects(w.call({ ...PHONE, agentTap: true }, 'accounts.update', yes), {
    code: 'forbidden', message: /Try again 10 seconds after the agent stops, or use your PC\./,
  });
  assert.deepEqual(w.upserts, [], 'no save, even of the same value');
  assert.deepEqual(w.repo.get(added.id), added);
  assert.equal(w.works(added), false);
  assert.equal(keyWaits(await w.call(PHONE, 'accounts.update', yes)), false);
  assert.equal(w.works(added), true);
});

test('the phone still switches and edits a key after an agent\'s step without saying yes for the person', async () => {
  const w = world();
  const { id } = await w.call(AGENT_WF, 'accounts.add', { provider: 'anthropic', apiKey: KEY });
  const after = { ...PHONE, agentTap: true as const };
  assert.equal((await w.call(after, 'accounts.update', { id, enabled: false })).enabled, false);
  assert.equal(keyWaits(await w.call(after, 'accounts.update', { id, enabled: true })), true);
  const edited = await w.call(after, 'accounts.update', { id, enabled: true, label: 'Research' });
  assert.equal(edited.label, 'Research');
  const replaced = await w.call(after, 'accounts.update', { id, enabled: true, apiKey: OTHER });
  assert.notEqual(replaced.secretId, edited.secretId);
  assert.equal(keyWaits(replaced), true);
});

test('Settings offers "Let agents use it" at exactly the keys that wait for the person: one click ends it', async () => {
  const w = world();
  const added = await w.call(AGENT_WF, 'accounts.add', { provider: 'anthropic', apiKey: KEY });
  assert.equal(keyWaits(added), true);
  assert.equal(keyWaits(await w.call(WINDOW, 'accounts.update', { id: added.id, enabled: true })), false);
  const key = (provider: Account['provider'], patch: Partial<Account> = {}) => row('acc_key', { provider, auth: 'api_key', secretId: 'sec_1', ...patch });
  assert.equal(keyWaits(key('openai')), true, 'a key from before the update');
  assert.equal(keyWaits(key('openai', { personKey: 'sec_1' })), false);
  assert.equal(keyWaits(key('openai', { enabled: false })), false, 'switched off: On is the click');
  assert.equal(keyWaits(key('openai', { credits: true })), false, 'plan credits are paid already');
  assert.equal(keyWaits(key('elevenlabs')), false, 'no agent runs on a voice key');
  assert.equal(keyWaits(row('acc_plan', { provider: 'codex', auth: 'cli', plan: 'pro' })), false);
});

test('a plan takes no mark, and a key whose entry changes in settings.json loses it', async () => {
  const w = world();
  w.repo.save(row('acc_plan', { provider: 'codex', auth: 'cli', plan: 'pro' }));
  const plan = await w.call(WINDOW, 'accounts.update', { id: 'acc_plan', enabled: true });
  assert.equal('personKey' in plan, false);
  const own = await w.call(WINDOW, 'accounts.add', { provider: 'anthropic', apiKey: KEY });
  w.repo.save({ ...own, secretId: 'secret://sec_9' }); // what provider-file.ts sync does when the file names another entry
  assert.equal(w.works(own), false);
  w.repo.save({ ...own, secretId: `secret://${own.secretId!.replace(/^secret:\/\//, '')}` });
  assert.equal(w.works(own), true, 'the same entry, written as its handle');
});

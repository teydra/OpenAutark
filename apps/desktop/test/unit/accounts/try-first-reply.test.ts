// accounts.try {firstReply: true} (08.12.2026, first setup's last card): the turn runs on the account and model the
// router picks for the Manager – not the account's cheapest – for plan logins, an API key and a local server, and the
// answer names that model with its time. A key runs only where settings allow paid use; a failure is the plain reason.
// Owns: nothing in production. Never runs a real engine or router (scripted services; one temp folder, removed).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import * as path from 'node:path';
import { mkdtemp, rm } from 'node:fs/promises';
import { HandlerTable, secureScope, type HandlerContext } from '../../../src/runtime/rpc/table.ts';
import { register as registerProviders } from '../../../src/runtime/rpc/handlers/providers.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { RpcExtras } from '../../../src/runtime/rpc/extras.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';

const OWNER: ClientScope = { kind: 'owner' };
const MANAGER = { id: 'ag_manager000001', name: 'Manager', template: 'manager', mode: 'manager', createdAt: 1 };

interface Case { provider: string; auth: string; engine: string; routed: string; name: string }

const CODEX: Case = { provider: 'codex', auth: 'cli', engine: 'codex', routed: 'gpt-big', name: 'GPT Big' };
const CLAUDE: Case = { provider: 'claude', auth: 'cli', engine: 'claude', routed: 'claude-big', name: 'Claude Big' };
const KEY: Case = { provider: 'openai', auth: 'api_key', engine: 'http', routed: 'key-big', name: 'Key Big' };
const LOCAL: Case = { provider: 'ollama', auth: 'local', engine: 'http', routed: 'local-big', name: 'Local Big' };

async function rig(kind: Case, options: { paid?: boolean; route?: Error; result?: object } = {}) {
  const table = new HandlerTable();
  registerProviders(table);
  const temp = await mkdtemp(path.join(os.tmpdir(), 'wf-first-reply-'));
  let now = 1_000;
  const account = {
    id: 'acc_first0000001', provider: kind.provider, label: 'Mine', auth: kind.auth, state: 'ok', priority: 0, enabled: true, detected: false, createdAt: 1,
    limits: { readAt: 1_000, windows: [{ name: '5h', windowMinutes: 300, usedPercent: 10, resetsAt: 999_999 }] },
  };
  const entry = (model: string, name: string, relCost: number) => ({ id: `${kind.provider}:${model}`, provider: kind.provider, model, name, engine: kind.engine, efforts: ['low', 'high'], caps: {}, tier: 'strong', relCost, strengths: {}, available: true, accounts: [account.id] });
  const runs: Array<[string, string, string]> = [];
  const asked: string[] = [];
  const services = {
    accounts: { get: (id: string) => (id === account.id ? account : undefined), markLimited: () => {}, markUnavailable: () => false, updateLimits: () => {} },
    catalog: { list: () => [entry('small', 'Small', 0.1), entry(kind.routed, kind.name, 1)] },
    engines: { get: () => ({
      listModels: async () => [],
      run: async (input: { account: { id: string }; model: string; effort: string }) => { runs.push([input.account.id, input.model, input.effort]); now += 3_000; return options.result ?? { text: 'OK', stop: 'done' }; },
    }) },
    org: { list: () => [MANAGER] },
    modes: { get: (key: string) => ({ key }) },
    router: { route: async (request: { agent: { id: string } }) => {
      asked.push(request.agent.id);
      if (options.route) throw options.route;
      return { modelId: `${kind.provider}:${kind.routed}`, engine: kind.engine, accountId: account.id, effort: 'high' };
    } },
    settings: { get: () => ({ routing: { allowPaidFallback: options.paid === true } }) },
    paths: { temp },
    clock: { now: () => now },
    notifications: { notify: () => {} },
  } as unknown as RuntimeServices;
  const ctx: HandlerContext = { scope: OWNER, services, extras: {} as RpcExtras, topics: new Set(), signal: new AbortController().signal, secure: secureScope(OWNER) };
  const call = async (): Promise<any> => table.get('accounts.try')!.handler({ firstReply: true } as never, ctx);
  return { call, runs, asked, account, done: () => rm(temp, { recursive: true, force: true }) };
}

for (const [title, kind, paid] of [['a ChatGPT plan', CODEX, false], ['a Claude plan', CLAUDE, false], ['an API key with paid use on', KEY, true], ['a local server', LOCAL, false]] as const) {
  test(`first reply on ${title}: the Manager's routed model answers – its display name and the time`, async () => {
    const r = await rig(kind, { paid });
    try {
      assert.deepEqual(await r.call(), { ok: true, ms: 3_000, model: `${kind.provider}:${kind.routed}`, name: kind.name });
      assert.deepEqual(r.asked, [MANAGER.id], 'routed as the Manager');
      assert.deepEqual(r.runs, [[r.account.id, kind.routed, 'low']], 'the routed model, not the cheaper one, at a light effort');
    } finally { await r.done(); }
  });
}

test('first reply: an API key with paid use off runs no turn', async () => {
  const r = await rig(KEY);
  try {
    const answer = await r.call();
    assert.deepEqual([answer.ok, answer.reason, r.runs.length], [false, 'paid', 0]);
  } finally { await r.done(); }
});

test('first reply: no route or a failed turn is the plain reason, never a throw', async () => {
  const none = await rig(CODEX, { route: new WorkforceError('unavailable', 'No AI model is connected.') });
  const signedOut = await rig(CLAUDE, { result: { text: '', stop: 'error', error: { code: 'unauthorized', message: 'Not logged in' } } });
  try {
    assert.deepEqual(await none.call(), { ok: false, reason: 'error', message: 'No AI model is connected.' });
    assert.equal(none.runs.length, 0);
    const answer = await signedOut.call();
    assert.equal(answer.ok, false);
    assert.equal(typeof answer.message, 'string');
  } finally { await none.done(); await signedOut.done(); }
});

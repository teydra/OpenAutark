// AF-024 (Autark-Plus, adapted): Google logins. Gemini CLI accounts side by side, each with its own GEMINI_CLI_HOME, and
// the next one takes over when one used up its day; a refused sign-in reaches the person; installs; daily quota texts;
// Google Antigravity's launch and how its hub tools are recognised.
// Owns: nothing in production. Never starts a real CLI or installer, signs in anywhere or uses the network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { AccountServiceImpl } from '../../../src/runtime/accounts/service.ts';
import { recordAccountFailure } from '../../../src/runtime/accounts/failure.ts';
import { GEMINI_NEEDS_NODE, installCli } from '../../../src/runtime/accounts/install.ts';
import { loginDir, onePerPc, readNote, writeNote } from '../../../src/runtime/accounts/cli-homes.ts';
import type { ExecutableFinder } from '../../../src/runtime/accounts/executables.ts';
import { ACP_PROVIDERS, ACP_SIGN_IN_MS, GEMINI_PERSONAL_SIGN_IN_GONE, acpArgs, acpHomeEnv, signInMethod, signInRefusal, startAuthentication } from '../../../src/runtime/engines/acp/providers.ts';
import { signInStopped } from '../../../src/shared/model/providers.ts';
import { INITIALIZE_TIMEOUT_MS } from '../../../src/runtime/engines/acp/protocol.ts';
import { hubToolOf } from '../../../src/runtime/engines/acp/updates.ts';
import { createEngineRegistry, type EngineRegistry } from '../../../src/runtime/engines/registry.ts';
import { limitFromText, nextPacificMidnight, quotaOf } from '../../../src/runtime/engines/quota-wait.ts';
import { HttpEngineError, postJson } from '../../../src/runtime/engines/http/common.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { Bus } from '../../../src/runtime/bus.ts';
import type { SpawnFn } from '../../../src/runtime/system/supervisor.ts';
import { windowLabel, dailyLines } from '../../../src/ui/lib/limits.ts';
import { ManualClock } from '../fakes.ts';
import { acpAgent, fakeFinder, fakeSpawn, testSupervisor, tick, type SpawnCall } from '../engines/fakes.ts';

const DATA = path.resolve('fake-data');
const PATHS = { accounts: path.join(DATA, 'accounts'), data: DATA, temp: path.join(DATA, 'tmp') };
const METHODS = [{ id: 'gemini-api-key', name: 'Use Gemini API key' }, { id: 'oauth-personal', name: 'Log in with Google' }];
const MODELS = { configOptions: [{ id: 'model', name: 'Model', category: 'model', type: 'select', currentValue: 'gemini-3.8-flash',
  options: [{ value: 'gemini-4-argon', name: 'Gemini 4 Argon' }, { value: 'gemini-3.8-flash', name: 'Gemini 3.8 Flash' }] }] };

/** The account service over a scripted Gemini CLI; `refusal`: what authenticate answers instead of signing in. */
function service(refusal?: string, { paths = PATHS, mkdir = async (_dir: string): Promise<void> => {}, authenticated = (_home: string): string | undefined => refusal } = {}) {
  const db = new Db(':memory:');
  migrate(db);
  const signedIn = new Set<string>(); // by GEMINI_CLI_HOME
  let home = '';
  const homes: Array<string | undefined> = [];
  const gemini = acpAgent({
    init: { authMethods: METHODS }, session: MODELS,
    handle: (msg, reply, child) => {
      if (msg.method === 'session/new' && !signedIn.has(home)) { reply.error(-32000, 'Authentication required'); return true; }
      if (msg.method !== 'authenticate') return false;
      const no = authenticated(home);
      if (no) child.send({ jsonrpc: '2.0', id: msg.id, error: { code: -32603, message: 'Internal error', data: { details: no } } });
      else { signedIn.add(home); reply.result({}); }
      return true;
    },
  });
  const help = fakeSpawn((call) => setImmediate(() => { call.child.stdout.write('  --acp  Start in ACP mode\n'); setImmediate(() => call.child.exit(0)); }));
  const spawn: SpawnFn = (command, args, options) => {
    if (!args.includes('--acp')) return help.spawn(command, args, options);
    home = options.env?.GEMINI_CLI_HOME ?? '';
    homes.push(options.env?.GEMINI_CLI_HOME);
    return gemini.spawn(command, args, options);
  };
  const supervisor = testSupervisor(spawn);
  const finder = fakeFinder({ gemini: '/bin/gemini' });
  const refused: Array<{ id: string; message: string }> = [];
  const bus = new Bus((error) => { throw error; });
  bus.on('account.sign_in_failed', (event) => refused.push(event));
  let registry: EngineRegistry | undefined;
  const clock = new ManualClock();
  const accounts = new AccountServiceImpl({
    db, bus, clock, paths, env: { PATH: '/usr/bin' }, finder, supervisor, version: '1.0.0',
    engines: () => registry!, mkdir,
    secrets: { save: async () => ({ id: 'none' }), read: async () => undefined, remove: () => {} },
    detectDeps: { fetch: async () => { throw new Error('offline'); }, probeTimeoutMs: 1 },
  });
  registry = createEngineRegistry({ supervisor, finder, paths: PATHS, version: '1.0.0', apiKey: async () => undefined, acp: accounts.acpLaunch });
  const settle = async () => { for (let i = 0; i < 30; i++) await tick(); await accounts.monitor.idle(); };
  const close = async () => { await accounts.dispose(); await registry!.dispose(); };
  return { accounts, clock, homes, refused, settle, close };
}

const limit = (message: string, now: number) => ({ stop: 'limit' as const, text: '', error: limitFromText(message, now) });

test('gemini: two added accounts have homes of their own, and the second takes over when the first used up its day', async () => {
  const h = service();
  const first = await h.accounts.add({ provider: 'gemini-cli' });
  await h.settle();
  const second = await h.accounts.add({ provider: 'gemini-cli' });
  await h.settle();
  assert.notEqual(first.id, second.id);
  assert.deepEqual([first.home, second.home], [path.join(PATHS.accounts, 'gemini-cli', first.id), path.join(PATHS.accounts, 'gemini-cli', second.id)]);
  assert.ok(h.homes.includes(first.home) && h.homes.includes(second.home), 'each sign-in ran in its own GEMINI_CLI_HOME');
  assert.deepEqual([h.accounts.get(first.id)?.state, h.accounts.get(second.id)?.state], ['ok', 'ok']);
  const ids = (model?: string) => h.accounts.candidates('acp', model).map((account) => account.id).sort();
  assert.deepEqual(ids('gemini-4-argon'), [first.id, second.id].sort());

  const deps = { accounts: h.accounts, clock: h.clock };
  // the model's own daily quota: only that model leaves the first account
  recordAccountFailure(deps, h.accounts.get(first.id)!, 'gemini-4-argon', limit('You have exhausted your daily quota on this model.', h.clock.now()));
  assert.deepEqual(ids('gemini-4-argon'), [second.id]);
  assert.deepEqual(ids('gemini-3.8-flash'), [first.id, second.id].sort(), 'the first account serves its other models');
  assert.equal(h.accounts.get(first.id)?.state, 'ok');
  // the account's daily quota: the whole account waits until the reset
  recordAccountFailure(deps, h.accounts.get(first.id)!, 'gemini-3.8-flash', limit('You have exhausted your daily quota.', h.clock.now()));
  assert.deepEqual(ids('gemini-3.8-flash'), [second.id]);
  const cooling = h.accounts.get(first.id)!;
  assert.deepEqual([cooling.state, cooling.coolingUntil], ['cooling', nextPacificMidnight(h.clock.now())]);
  assert.equal(dailyLines(cooling.limits, h.clock.now()).length, 2, 'both show with their reset');
  assert.deepEqual([windowLabel('1d'), windowLabel('1d-gemini-4-argon')], ['Daily', 'Daily · gemini-4-argon']);
  await h.close();
});

/** Which of `asked` the account can still run after the provider's daily quota "on this model" for `exhausted`. */
async function freeAfterDaily(exhausted: string, asked: string[]): Promise<string[]> {
  const h = service();
  const added = await h.accounts.add({ provider: 'gemini-cli' });
  await h.settle();
  const spent = limit('You have exhausted your daily quota on this model.', h.clock.now());
  recordAccountFailure({ accounts: h.accounts, clock: h.clock }, h.accounts.get(added.id)!, exhausted, spent);
  const free = asked.filter((model) => h.accounts.candidates('acp', model).length > 0);
  await h.close();
  return free;
}

test('quota: a daily quota on a model leaves one whose id extends it free', async () => {
  const both = ['gemini-2.5-flash', 'gemini-2.5-flash-lite'];
  assert.deepEqual(await freeAfterDaily(both[0], both), [both[1]]);
  assert.deepEqual(await freeAfterDaily(both[1], both), [both[0]]);
});

test('quota: a daily quota holds the model under every name it goes by', async () => {
  const names = ['gemini-2.5-flash', 'models/gemini-2.5-flash', 'google/Gemini-2.5-Flash'];
  for (const exhausted of names) assert.deepEqual(await freeAfterDaily(exhausted, names), [], exhausted);
});

test('gemini: Google\'s refusal of a personal account reaches the person in words', async () => {
  const h = service('This client is no longer supported for Gemini Code Assist for individuals. UNSUPPORTED_CLIENT');
  const added = await h.accounts.add({ provider: 'gemini-cli' });
  await h.settle();
  assert.deepEqual(h.refused, [{ id: added.id, message: GEMINI_PERSONAL_SIGN_IN_GONE }]);
  assert.equal(h.accounts.get(added.id)?.state, 'needs_login');
  assert.equal(signInRefusal(ACP_PROVIDERS.antigravity, 'Your  account is\nnot eligible.'), 'Google Antigravity refused the sign-in: Your account is not eligible.');
  await h.close();
});

test('gemini: the documented Code Assist license refusal gets a distinct next step', async () => {
  const h = service("You must be a named user on your organization's\nGemini Code Assist Standard edition subscription to use this service.");
  try {
    const added = await h.accounts.add({ provider: 'gemini-cli' });
    await h.settle();
    assert.equal(h.refused[0]?.id, added.id);
    assert.match(h.refused[0].message, /^If you use Gemini CLI on your own, remove GOOGLE_CLOUD_PROJECT.*ask your Google Cloud admin for a Gemini Code Assist license\.$/);
    assert.equal(h.accounts.get(added.id)?.state, 'needs_login');
  } finally { await h.close(); }
});

test('Gemini CLI: the project requirement is not confused with a missing license', () => {
  const message = 'This account requires setting the GOOGLE_CLOUD_PROJECT or GOOGLE_CLOUD_PROJECT_ID env var.';
  const text = signInRefusal(ACP_PROVIDERS['gemini-cli'], message);
  assert.match(text, /set GOOGLE_CLOUD_PROJECT to its project ID/);
  assert.doesNotMatch(text, /missing.*license/i);
});

test('Antigravity: only an explicit age refusal gets age guidance', () => {
  const spec = ACP_PROVIDERS.antigravity;
  const text = signInRefusal(spec, 'Why is my age unverified?');
  assert.match(text, /18 or older.*verify your age with Google/);
  assert.match(signInRefusal(spec, 'Antigravity is unavailable to users under 18.'), /18 or older/);
  assert.equal(signInRefusal(spec, 'Your account is not eligible.'), 'Google Antigravity refused the sign-in: Your account is not eligible.');
  assert.equal(signInRefusal(spec, 'Internal error'), 'Google Antigravity refused the sign-in: Internal error');
});

test('gemini: homes and login folders – an own home holds .gemini, the login of this PC is one per PC', () => {
  const home = path.resolve('u');
  assert.equal(loginDir({ provider: 'gemini-cli', home: path.resolve('h') }, {}, home), path.resolve('h', '.gemini'));
  assert.equal(loginDir({ provider: 'gemini-cli' }, {}, home), path.join(home, '.gemini'));
  assert.equal(loginDir({ provider: 'codex', home: path.resolve('h') }, {}, home), path.resolve('h'));
  assert.deepEqual([onePerPc('gemini-cli', false), onePerPc('gemini-cli', true), onePerPc('antigravity', false), onePerPc('codex', false)], [true, false, true, false]);
  assert.deepEqual(acpHomeEnv({ provider: 'gemini-cli', home: '/h' }), { GEMINI_CLI_HOME: '/h', GEMINI_FORCE_ENCRYPTED_FILE_STORAGE: 'false' },
    'its token stays in that folder, never in one keychain entry for all');
  assert.deepEqual(acpHomeEnv({ provider: 'gemini-cli' }), {});
});

function installer(found: Record<string, string>, installs: string) {
  const map: Record<string, string> = { ...found };
  const finder = { find: async (id: string) => (map[id] ? { command: map[id], prefixArgs: [], path: map[id] } : null), clear: () => {} } as unknown as ExecutableFinder;
  const { spawn, calls } = fakeSpawn((call: SpawnCall) => { map[installs] = `/bin/${installs}`; setImmediate(() => call.child.exit(0)); });
  return { finder, calls, supervisor: testSupervisor(spawn) };
}

test('install: Gemini CLI through npm, and a clear word when Node.js is missing', async () => {
  const none = installer({}, 'gemini');
  await assert.rejects(installCli('gemini-cli', { supervisor: none.supervisor, finder: none.finder, platform: 'linux', env: {} }), { message: GEMINI_NEEDS_NODE });
  assert.equal(none.calls.length, 0);
  const npm = installer({ npm: '/bin/npm' }, 'gemini');
  assert.equal(await installCli('gemini-cli', { supervisor: npm.supervisor, finder: npm.finder, platform: 'linux', env: {} }), true);
  assert.deepEqual([npm.calls[0].command, npm.calls[0].args], ['/bin/npm', ['install', '-g', '@google/gemini-cli@latest']]);
});

test('install: Google Antigravity by its official installer', async () => {
  const unix = installer({}, 'agy');
  assert.equal(await installCli('antigravity', { supervisor: unix.supervisor, finder: unix.finder, platform: 'linux', env: {} }), true);
  assert.match(unix.calls[0].args.join(' '), /antigravity\.google\/cli\/install\.sh/);
  const windows = installer({}, 'agy');
  await installCli('antigravity', { supervisor: windows.supervisor, finder: windows.finder, platform: 'win32', env: {} });
  assert.match(windows.calls[0].args.join(' '), /antigravity\.google\/cli\/install\.ps1/);
});

test('antigravity: `agy acp --process-per-session`, the Google sign-in, and a slow start gets time', () => {
  const agy = ACP_PROVIDERS.antigravity;
  assert.deepEqual(acpArgs(agy, ''), ['acp', '--process-per-session'], 'without it the agent takes no HTTP MCP server');
  assert.equal(signInMethod(agy, [{ id: 'oauth-business', name: 'Business' }, { id: 'oauth-personal', name: 'Log in with Google' }])?.id, 'oauth-personal');
  assert.equal(INITIALIZE_TIMEOUT_MS, 90_000);
});

test('antigravity: its hub tools by the exact name and title only', () => {
  const call = (name: string, title: string, kind = 'other') => hubToolOf({ name, title, kind });
  assert.equal(call('mcp_workforce_tasks__add', 'Run mcp_workforce_tasks__add'), 'tasks.add');
  assert.equal(call('run_command', 'Run mcp_workforce_tasks__add'), undefined, 'a title that merely says it');
  assert.equal(call('mcp_workforce_tasks__add', 'Run rm -rf /'), undefined);
  assert.equal(call('mcp_other_tasks__add', 'Run mcp_other_tasks__add'), undefined);
  assert.equal(call('mcp_workforce_tasks__add', 'Run mcp_workforce_tasks__add', 'execute'), undefined);
});

test('quota: a daily one waits until midnight Pacific, a short retry stays short', () => {
  const now = Date.parse('2026-12-07T20:00:00Z'); // 12:00 in Los Angeles
  assert.equal(nextPacificMidnight(now), Date.parse('2026-12-08T08:00:00Z'));
  const daily = limitFromText('{"quotaId":"GenerateRequestsPerDayPerProjectPerModel-FreeTier","retryDelay":"39s"}', now);
  assert.deepEqual([daily.code, daily.retryAfterMs, quotaOf(daily.details)], ['rate_limited', 12 * 3_600_000, { daily: true, perModel: true, resetsAt: now + 12 * 3_600_000 }]);
  const minute = limitFromText('Resource exhausted. Please retry in 1m30s.', now);
  assert.deepEqual([minute.retryAfterMs, minute.details], [90_000, undefined]);
  assert.deepEqual([limitFromText('Too many requests', now).retryAfterMs], [undefined]);
});

test('quota: a Gemini API 429 hands over the wait and the daily flag, never the body', async () => {
  const body = '{"error":{"status":"RESOURCE_EXHAUSTED","details":[{"quotaId":"GenerateRequestsPerDayPerProjectPerModel"},{"retryDelay":"12s"}]},"secret":"do-not-copy"}';
  const fetchFn = async () => new Response(body, { status: 429 });
  await assert.rejects(postJson(fetchFn, 'https://example.test/v1', {}, {}, new AbortController().signal), (error: unknown) => {
    assert.ok(error instanceof HttpEngineError);
    assert.equal(error.data.code, 'rate_limited');
    assert.equal(quotaOf(error.data.details)?.perModel, true);
    assert.ok((error.data.retryAfterMs ?? 0) > 0);
    assert.doesNotMatch(JSON.stringify(error.data), /do-not-copy|RESOURCE_EXHAUSTED/);
    return true;
  });
});

test('antigravity: a Google sign-in nobody finished says how long it waited, like Codex and Claude (Vera 08.12.2026)', async () => {
  const methods = [{ id: 'oauth-personal', name: 'Log in with Google' }];
  for (const [answer, end] of [
    ['timeout', { ok: false, message: signInStopped(ACP_SIGN_IN_MS) }],
    [false, { ok: false }],
    [true, { ok: true }],
  ] as const) {
    const port = { authMethods: async () => methods, authenticate: async () => answer };
    const { done } = await startAuthentication(port, { id: 'acc_g', provider: 'antigravity' } as never, ACP_PROVIDERS.antigravity);
    assert.deepEqual(await done, end, String(answer));
  }
  assert.equal(signInStopped(ACP_SIGN_IN_MS), 'Sign-in stopped after waiting 5 minutes. Press Start again and use the new link – an older link no longer works.');
});
test('gemini: a sign-in at the PC says whose plan it is, and only a new login makes it the person\'s own', async (t) => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'gemini-signer-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  let step: (home: string) => string | undefined = () => undefined;
  const h = service(undefined, { paths: { accounts: path.join(root, 'accounts'), data: root, temp: path.join(root, 'tmp') }, mkdir: async (dir) => { mkdirSync(dir, { recursive: true }); }, authenticated: (home) => step(home) });
  t.after(() => h.close());
  const write = (home: string, refresh: string, token = 'a') => {
    mkdirSync(path.join(home, '.gemini'), { recursive: true });
    writeFileSync(path.join(home, '.gemini', 'oauth_creds.json'), JSON.stringify({ access_token: token, refresh_token: refresh, expiry_date: 1_793_900_000_000 }));
  };
  const seen: Array<string | undefined> = [];
  step = (home) => { seen.push(readNote(home).signer); write(home, 'lena'); return undefined; };
  const plan = await h.accounts.add({ provider: 'gemini-cli' });
  await h.settle();
  const home = plan.home!;
  assert.deepEqual([seen, readNote(home).signer], [['open'], 'own'], 'while it runs it is nobody\'s, then hers');

  const again = async (before: 'own' | 'other', next: typeof step) => {
    writeNote(home, { signer: before });
    step = next;
    await h.accounts.login(plan.id, { fresh: true });
    await h.settle();
    return readNote(home).signer;
  };
  write(home, 'max');
  assert.equal(await again('other', () => undefined), 'other', 'it used the login that was here: still the colleague\'s');
  assert.equal(await again('other', () => { write(home, 'max', 'a-renewed-one'); return undefined; }), 'other', 'it renewed that login: still the colleague\'s');
  assert.equal(await again('own', () => 'Access denied'), 'own', 'refused: what was here stays');
  assert.equal(await again('own', () => { write(home, 'somebody'); return 'Access denied'; }), 'unclear', 'refused, but another login lies there');
  assert.equal(await again('other', () => { write(home, 'lena-again'); return undefined; }), 'own');
});

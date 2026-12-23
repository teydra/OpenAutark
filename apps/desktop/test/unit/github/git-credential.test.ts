// 2.1.101: git in an agent's shell reaches private repositories with the GitHub sign-in stored in Autark. The helper reads git's
// question strictly and answers with an ephemeral header (wf-cli/git-credential.ts); only an agent's shell gets the token, for
// https://github.com alone, past the gate of the security mode (rpc/handlers/github-git.ts); git learns of the helper through its
// own variables, behind what they already hold (engines/git-signin.ts, wf-shim.ts, registry.ts for Codex).
// Real git against a stand-in for github.com: apps/android/tools/phonepc/git.mjs.
// Owns: these assertions only. Never: a real token, GitHub, or the person's git configuration.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { GITHUB_HELPER_KEY, gitConfigVars, withGitSignIn } from '../../../src/runtime/engines/git-signin.ts';
import { agentEnv, shimDir } from '../../../src/runtime/engines/wf-shim.ts';
import { NO_GITHUB, register } from '../../../src/runtime/rpc/handlers/github-git.ts';
import { HandlerTable } from '../../../src/runtime/rpc/table.ts';
import { SecretVault } from '../../../src/runtime/secrets/service.ts';
import type { GateRequest } from '../../../src/runtime/security/service.ts';
import { gitQuestion } from '../../../src/runtime/wf-cli/git-credential.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import { GITHUB_SECRET_ID, isGitHubGit } from '../../../src/shared/model/github.ts';
import { plainSentence } from '../../../src/shared/text/permission-words.ts';
import { fakeRuntime, fault, wf } from '../cli/fake-runtime.ts';
import { ManualClock } from '../fakes.ts';
import { TestClient, rpcFixture } from '../rpc/s1-helpers.ts';

const TOKEN = 'gho_stand_in_token_of_this_test';
const ASK = { protocol: 'https', host: 'github.com' };
const question = (lines: string[]) => `${lines.join('\n')}\n\n`;
const NEW_GIT = question(['capability[]=authtype', 'capability[]=state', 'protocol=https', 'host=github.com']);

test('the sign-in is for https://github.com alone: no http, port, subdomain or lookalike', () => {
  assert.equal(isGitHubGit('https', 'github.com'), true);
  assert.equal(isGitHubGit('https', 'GitHub.com'), true);
  for (const [protocol, host] of [
    ['http', 'github.com'], ['ssh', 'github.com'], ['', 'github.com'], [undefined, 'github.com'], ['https', undefined], ['https', ''],
    ['https', 'github.com.evil.example'], ['https', 'evil-github.com'], ['https', 'api.github.com'], ['https', 'gist.github.com'], ['https', 'github.com:8443'],
    ['https', 'github.com.'], ['https', 'github.com/x'], ['https', 'x@github.com'], ['https', 'g\u0456thub.com'], ['https', ' github.com'], ['https', 'github.com\n'],
  ]) assert.equal(isGitHubGit(protocol, host), false, `${protocol}://${host}`);
});

test('git\'s question is read strictly: what git would not write is refused, never guessed at', () => {
  assert.deepEqual(gitQuestion(NEW_GIT), { ...ASK, capabilities: ['authtype', 'state'] });
  assert.deepEqual(gitQuestion(question(['protocol=https', 'host=github.com', 'path=a=b', 'wwwauth[]=Basic realm="GitHub"'])), { ...ASK, capabilities: [] });
  assert.equal(gitQuestion('protocol=https\nhost=github.com\n\nhost=evil.example\n').host, 'github.com', 'nothing after the empty line counts');
  for (const odd of [
    '', '\n', 'protocol=https\n\n', 'host=github.com\n\n', 'protocol=https\nhost=\n\n', 'protocol\nhost=github.com\n\n', '=x\nprotocol=https\nhost=github.com\n\n',
    'protocol=https\nhost=evil.example\nhost=github.com\n\n', // CVE-2020-5260: a line break in the address became a second host
    'protocol=https\nhost=github.com\r\n\n', 'protocol=https\nhost=github.com\rx\n\n', 'protocol=https\nhost=github.com\0x\n\n', // CVE-2024-52006
  ]) assert.throws(() => gitQuestion(odd), /form Autark does not know/, JSON.stringify(odd));
});

test('wf git-credential get: a ready header for this one request, and git\'s user name and password never', async (t) => {
  const runtime = await fakeRuntime({ 'github.credential': () => ({ token: TOKEN }) });
  t.after(() => runtime.stop());
  const got = await wf(['git-credential', 'get'], { runtime, stdin: NEW_GIT });
  assert.equal(got.code, 0, got.err);
  assert.deepEqual(got.out.split('\n'), ['capability[]=authtype', 'authtype=Basic', `credential=${Buffer.from(`x-access-token:${TOKEN}`).toString('base64')}`, 'ephemeral=1', '', '']);
  assert.deepEqual(runtime.calls, [{ method: 'github.credential', params: ASK }]);
});

test('wf git-credential: nothing for another address or an old git, and the runtime is not even asked', async (t) => {
  const runtime = await fakeRuntime({ 'github.credential': () => ({ token: TOKEN }) });
  t.after(() => runtime.stop());
  const refused = async (lines: string[], why: RegExp) => {
    const got = await wf(['git-credential', 'get'], { runtime, stdin: question(lines) });
    assert.notEqual(got.code, 0, lines.join(' '));
    assert.equal(got.out, '', lines.join(' '));
    assert.match(got.err, why);
  };
  for (const host of ['evil.example', 'github.com.evil.example', 'github.com:8443']) await refused(['capability[]=authtype', 'protocol=https', `host=${host}`], /https:\/\/github\.com only/);
  await refused(['capability[]=authtype', 'protocol=http', 'host=github.com'], /https:\/\/github\.com only/);
  await refused(['protocol=https', 'host=github.com'], /too old .* git 2\.46/);
  assert.deepEqual(runtime.calls, []);
});

test('wf git-credential: a refusal is one sentence and no answer; store and erase need no runtime; the help does not list it', async (t) => {
  const runtime = await fakeRuntime({ 'github.credential': () => { throw fault('not_found', NO_GITHUB); } });
  t.after(() => runtime.stop());
  const none = await wf(['git-credential', 'get'], { runtime, stdin: NEW_GIT });
  assert.deepEqual([none.code, none.out, none.err], [4, '', `wf: ${NO_GITHUB}\n`]);
  for (const action of ['store', 'erase']) assert.deepEqual(await wf(['git-credential', action], { info: null, stdin: NEW_GIT }), { code: 0, out: '', err: '', reads: [] }, action);
  assert.equal((await wf(['git-credential', 'list'], { runtime })).code, 2);
  assert.ok(!(await wf(['help'])).out.includes('git-credential'));
});

/** The real method behind the real RPC gate, over a real vault; `answer` is what the security mode says to the ask. */
async function rig(answer: 'open' | 'refused' = 'open', token: string | undefined = TOKEN) {
  const table = new HandlerTable();
  register(table);
  const f = rpcFixture({ table });
  const db = new Db(':memory:');
  migrate(db);
  const flip = (bytes: Uint8Array) => Uint8Array.from(bytes, (byte) => byte ^ 0x5a);
  const secrets = new SecretVault({ db, clock: new ManualClock(), host: { encrypt: async (plain: string) => flip(Buffer.from(plain)), decrypt: async (cipher: Uint8Array) => Buffer.from(flip(cipher)).toString() } });
  if (token) await secrets.save({ id: GITHUB_SECRET_ID, label: 'GitHub sign-in', kind: 'token', value: token });
  const asked: GateRequest[] = [];
  const security = {
    current: () => ({ mode: answer === 'open' ? 'trust' : 'secure' }),
    check: () => (answer === 'open' ? 'open' : 'ask'),
    gate: async (req: GateRequest) => { asked.push(req); return answer === 'open' ? { ok: true as const } : { ok: false as const, text: 'The person did not allow it.' }; },
  };
  Object.assign(f.services, { secrets, security });
  const call = (scope: ClientScope, params: unknown = ASK) => new TestClient(f.server, scope).call<{ token: string }>('github.credential', params);
  return { f, call, asked };
}
const AGENT: ClientScope = { kind: 'owner', agentId: 'ag_tom' };

test('github.credential: an agent\'s shell gets the stored token, after the sign-ins\' switch', async (t) => {
  const { f, call, asked } = await rig();
  t.after(f.cleanup);
  assert.deepEqual(await call(AGENT), { token: TOKEN });
  assert.deepEqual(asked.map((one) => one.capability), ['accounts']);
  await assert.rejects(call(AGENT, { protocol: 'https', host: 'github.com.evil.example' }), /https:\/\/github\.com only/);
  await assert.rejects(call(AGENT, { protocol: 'http', host: 'github.com' }), /https:\/\/github\.com only/);
});

test('github.credential: a refused ask gives no token, and the ask says what it is for', async (t) => {
  const { f, call, asked } = await rig('refused');
  t.after(f.cleanup);
  await assert.rejects(call(AGENT), (error: Error) => /did not allow/.test(error.message) && !JSON.stringify(error).includes(TOKEN));
  assert.equal(asked.length, 1);
  assert.equal(plainSentence({ capability: 'accounts', ...asked[0]!.ask }), 'I want to use your GitHub sign-in for git.');
  assert.match(asked[0]!.ask?.detail ?? '', /https:\/\/github\.com/);
});

test('github.credential: the window, the launch token, a phone, a guest agent and another PC get nothing', async (t) => {
  const { f, call } = await rig();
  t.after(f.cleanup);
  const others: ClientScope[] = [
    { kind: 'owner', person: true }, { kind: 'owner' }, { kind: 'owner', main: true }, { kind: 'owner', agentId: 'ag_tom', guest: true, agentName: 'Tom' },
    { kind: 'device', deviceId: 'dev_phone', secure: true }, { kind: 'device', deviceId: 'dev_phone' }, { kind: 'peer', deviceId: 'pc2' } as ClientScope,
    { kind: 'person', personId: 'p', deviceId: 'd', tokenId: 't', secure: true },
  ];
  for (const scope of others) await assert.rejects(call(scope), (error: Error) => !JSON.stringify(error).includes(TOKEN), JSON.stringify(scope));
});

test('github.credential: without a sign-in one plain sentence says where to get it; a damaged one is not handed out', async (t) => {
  const none = await rig('open', '');
  const broken = await rig('open', 'gho_two\nhost=evil.example');
  t.after(() => { none.f.cleanup(); broken.f.cleanup(); });
  await assert.rejects(none.call(AGENT), { message: NO_GITHUB });
  await assert.rejects(broken.call(AGENT), /damaged/);
});

test('withGitSignIn stands behind the configuration the environment carries, once, and holds no token', () => {
  const value = `!'/data/it'\\''s/wf' git-credential`;
  const first = withGitSignIn({ PATH: '/bin' }, '/data/it\'s/wf');
  assert.deepEqual(first, { PATH: '/bin', GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: GITHUB_HELPER_KEY, GIT_CONFIG_VALUE_0: value });
  assert.deepEqual(withGitSignIn(first, '/data/it\'s/wf'), first, 'a second time changes nothing');
  const inherited = { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'safe.directory', GIT_CONFIG_VALUE_0: '*' };
  assert.deepEqual(withGitSignIn(inherited, 'C:\\Data\\bin\\wf'), { ...inherited, GIT_CONFIG_COUNT: '2', GIT_CONFIG_KEY_1: GITHUB_HELPER_KEY, GIT_CONFIG_VALUE_1: `!'C:/Data/bin/wf' git-credential` });
  assert.deepEqual(withGitSignIn({ GIT_CONFIG_COUNT: 'many' }, '/wf'), { GIT_CONFIG_COUNT: 'many' }, 'git\'s own complaint, not a new one');
  assert.deepEqual(gitConfigVars({ ...first, HOME: '/root', GIT_CONFIG_GLOBAL: '/x', SECRET: 's' }), { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: GITHUB_HELPER_KEY, GIT_CONFIG_VALUE_0: value });
});

test('the agents\' env names the helper once wf is there; without wf git stays as it was', (t) => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'wf-git-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const [data, entry] = [path.join(root, 'data'), path.join(root, 'app', 'wf.mjs')];
  mkdirSync(path.dirname(entry), { recursive: true });
  assert.equal(agentEnv(data, { entry, env: {}, platform: 'linux' }).GIT_CONFIG_COUNT, undefined);
  writeFileSync(entry, '');
  const env = agentEnv(data, { entry, env: {}, platform: 'linux', agent: 'ag_tom' });
  assert.deepEqual([env.GIT_CONFIG_COUNT, env.GIT_CONFIG_KEY_0], ['1', GITHUB_HELPER_KEY]);
  assert.equal(env.GIT_CONFIG_VALUE_0, `!'${path.join(shimDir(data), 'wf').replaceAll('\\', '/')}' git-credential`);
});

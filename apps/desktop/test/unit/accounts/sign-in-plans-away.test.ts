// 2.1.110 (Stanislaus 22.12.2026), the other plans: a person who only holds the phone signs in to Kimi Code, Grok Build, Copilot
// CLI, Antigravity and Gemini CLI. Covered, each with the lines its real CLI printed on 22.12.2026 (codes made up): the page that
// holds its code comes back as `confirm`, Copilot's as a page and a code or – where the phone can take the answer – as one that
// returns here, Antigravity's too, Gemini's page out of the middle of its protocol with the code pasted back; no window and no
// browser on this PC, the account's own home, a wrong code, a refusal in its own words; and that at the PC all stays as it was.
// Owns: nothing in production. Never starts a real CLI (scripted children, a listener of its own on 127.0.0.1).

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { SignIns } from '../../../src/runtime/accounts/sign-in.ts';
import { FLOWS } from '../../../src/runtime/accounts/sign-in-flows.ts';
import { noWindowsPrograms, RETURN_FLOWS } from '../../../src/runtime/accounts/sign-in-return.ts';
import { ACP_PROVIDERS, GEMINI_PERSONAL_SIGN_IN_GONE } from '../../../src/runtime/engines/acp/providers.ts';
import { Supervisor } from '../../../src/runtime/system/supervisor.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import type { Account, ProviderId } from '../../../src/shared/model/providers.ts';
import { account, fakeFinder, fakeOs, fakeSpawn, tick, type FakeChild, type SpawnCall } from '../engines/fakes.ts';

const STATE = 'Hq3sYw0rPzXn6TtKcV1mBd';
const KIMI = 'https://www.kimi.ai/code/authorize_device?user_code=K1M2-N3P4';
const GROK = 'https://accounts.x.ai/oauth2/device?user_code=GR0K-C0DE';
const GOOGLE = 'https://accounts.google.com/o/oauth2/v2/auth?redirect_uri=https%3A%2F%2Fcodeassist.google.com%2Fauthcode&client_id=g1&state=hidden';
const NO_BROWSER = process.platform === 'win32' ? 'C:\\Windows\\System32\\where.exe' : process.platform === 'darwin' ? '/usr/bin/true' : '/bin/true';
const ended = (error: unknown) => error instanceof WorkforceError && error.code === 'not_found' && error.message === 'The sign-in ended – start it again.';

/** SignIns with scripted CLIs that print what `print` writes; `h.state` is what the account check finds. */
function rig(print: (call: SpawnCall) => void = () => {}, options: { urlWaitMs?: number; env?: NodeJS.ProcessEnv } = {}) {
  const logged: unknown[] = [];
  const failed: string[] = [];
  const folders: string[] = [];
  const { spawn, calls } = fakeSpawn(print);
  const log = Object.fromEntries(['debug', 'info', 'warn', 'error'].map((level) => [level, (...args: unknown[]) => { logged.push([level, ...args]); }])) as never;
  const supervisor = new Supervisor({ spawn, os: fakeOs(), killTree: async (pid) => { calls.find((call) => call.child.pid === pid)?.child.exit(null as never); }, log });
  const h = { state: 'needs_login' as Account['state'], calls, logged, failed, folders, service: undefined as unknown as SignIns };
  h.service = new SignIns({
    finder: fakeFinder({ kimi: '/bin/kimi', grok: '/bin/grok', copilot: '/bin/copilot', agy: '/bin/agy', gemini: '/bin/gemini' }), supervisor, env: options.env ?? {}, now: () => 0, urlWaitMs: options.urlWaitMs ?? 2_000, log,
    label: (provider) => provider, check: async () => {}, state: () => h.state, failed: (_id, message) => { failed.push(message); },
    cwd: '/engine', agentRoot: '/agents', mkdir: async (dir) => { folders.push(dir); }, terminal: { platform: 'win32' },
  });
  return h;
}

const later = (stream: NodeJS.WritableStream, ...chunks: string[]) => setImmediate(() => { for (const chunk of chunks) stream.write(chunk); });

/** A CLI's own listener, whose first request ends it with `exit`. */
async function listener(t: TestContext, taken: (url: string) => void): Promise<{ port: number; seen: string[] }> {
  const seen: string[] = [];
  const server = http.createServer((request, response) => { seen.push(request.url ?? ''); response.end('You can close this window.'); taken(request.url ?? ''); });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  return { port: (server.address() as AddressInfo).port, seen };
}

test('every plan CLI has a sign-in for the phone, and none of them needs a code where the CLI has a way without', () => {
  for (const provider of ['codex', 'claude', ...Object.keys(ACP_PROVIDERS)] as ProviderId[]) assert.ok(FLOWS[provider]?.away.args.length, provider);
  assert.deepEqual(Object.keys(RETURN_FLOWS).sort(), ['antigravity', 'claude', 'codex', 'copilot']);
});

test('Kimi Code and Grok Build: the page holds its code – the person only confirms; no window, the account\'s own home', async () => {
  const plans: Array<[ProviderId, string[], string, string, string]> = [
    ['kimi-cli', ['login'], KIMI, 'KIMI_CODE_HOME', `Open this page to sign in:\n  ${KIMI}\nWaiting for authorization...\n`],
    ['grok-cli', ['login', '--device-auth'], GROK, 'GROK_HOME', `To sign in, open:\n\n  ${GROK}\n\nand confirm this code: GR0K-C0DE\n`],
  ];
  for (const [provider, args, url, home, text] of plans) {
    const h = rig((call) => { later(call.child.stdout, text); });
    const plan = account({ id: 'acc_1', provider, home: '/data/accounts/x/acc_1' });
    // Whether the phone could take an answer makes no difference: such a page has none.
    assert.deepEqual(await h.service.login(plan, true, true, true, { returns: true, device: 'dev_1' }), { started: true, url, confirm: true }, provider);
    const [call] = h.calls;
    assert.equal(h.calls.length, 1, 'the CLI itself, no terminal window');
    assert.deepEqual([call.command, call.args], [`/bin/${provider.split('-')[0]}`, args]);
    assert.deepEqual(call.options.stdio, ['ignore', 'pipe', 'pipe']);
    assert.equal(call.options.env?.[home], '/data/accounts/x/acc_1');
    assert.equal(call.options.env?.BROWSER, NO_BROWSER);
    assert.deepEqual(h.service.pending('dev_1'), { id: 'acc_1', url, confirm: true }, 'a reloaded page finds it again');
    await assert.rejects(h.service.code('acc_1', 'K1M2-N3P4'), ended, 'it takes no code');

    h.state = 'ok'; // confirmed in the phone's browser: the CLI saves its sign-in and ends
    call.child.exit(0);
    for (let i = 0; i < 5; i += 1) await tick();
    assert.equal(h.service.busy('acc_1'), false);
    assert.deepEqual(h.failed, []);
    assert.match(JSON.stringify(h.logged), /"result":"ok"/);
    assert.ok(!/user_code|K1M2|GR0K/.test(JSON.stringify(h.logged)), 'neither the page nor its code is logged');
    await h.service.dispose();
  }
});

test('Copilot CLI: confirming is enough where the phone takes the page\'s answer, else its page and a code; its own empty folder', async (t) => {
  const cli = await listener(t, () => { h.state = 'ok'; h.calls[0].child.exit(0); });
  const page = `https://github.com/login/oauth/authorize?client_id=c1&redirect_uri=${encodeURIComponent(`http://127.0.0.1:${cli.port}/callback`)}&state=${STATE}`;
  const h = rig((call) => {
    if (call.args.includes('--web-flow')) later(call.child.stdout, `Opening ${page} in your browser...\n`);
    if (call.args.includes('--device-code')) later(call.child.stdout, 'To authenticate, visit https://github.com/login/device and enter code AB12-CD34\nWaiting for authorization...\n');
  });
  const copilot = account({ id: 'acc_c', provider: 'copilot' });
  assert.deepEqual(await h.service.login(copilot, true, true, true, { returns: true }), { started: true, url: page, returns: true });
  assert.deepEqual(h.calls[0].args, ['login', '--web-flow']);
  assert.match(String(h.calls[0].options.cwd), /agent-sign-in/, 'an agent CLI starts in a folder of its own');
  assert.equal(h.folders.length, 1);
  assert.deepEqual(await h.service.returned('acc_c', `code=c&state=${STATE}`), { ok: true });
  assert.deepEqual(cli.seen, [`/callback?code=c&state=${STATE}`]);
  assert.deepEqual(await h.service.returned('acc_c', `code=c&state=${STATE}`), { ok: true }, 'asked again after a lost connection');

  h.state = 'needs_login';
  assert.deepEqual(await h.service.login(copilot, true, true, true), { started: true, url: 'https://github.com/login/device', code: 'AB12-CD34' });
  assert.deepEqual(h.calls[1].args, ['login', '--device-code']);
  assert.ok(!/AB12|authorize/.test(JSON.stringify(h.logged)));
  await h.service.dispose();
});

test('Antigravity: confirming is enough; a CLI that ends without its page gets the way with a code, pasted back', async (t) => {
  const cli = await listener(t, () => { h.state = 'ok'; h.calls[0].child.exit(0); });
  const page = `https://accounts.google.com/o/oauth2/auth?client_id=g1&redirect_uri=${encodeURIComponent(`http://localhost:${cli.port}/auth/callback`)}&response_type=code&state=${STATE}`;
  const paste = 'https://accounts.google.com/o/oauth2/auth?client_id=g1&redirect_uri=https%3A%2F%2Fantigravity.google%2Foauth-callback&state=hidden';
  let listens = true;
  const h = rig((call) => {
    if (call.args.includes('--no-browser')) {
      later(call.child.stdout, `Visit this URL to sign in:\n${paste}\n\nPaste the authorization code (or full callback URL) and press Enter:\n`);
      call.child.onLine = (line, child) => { h.state = line === '4/good' ? 'ok' : 'needs_login'; child.exit(line === '4/good' ? 0 : 1); };
    } else if (listens) later(call.child.stdout, `Opening your browser. If it does not open, visit:\n${page}\n`);
    else setImmediate(() => call.child.exit(1));
  });
  const google = account({ id: 'acc_g', provider: 'antigravity' });
  assert.deepEqual(await h.service.login(google, true, true, true, { returns: true }), { started: true, url: page, returns: true });
  assert.deepEqual([h.calls[0].command, h.calls[0].args], ['/bin/agy', ['login']]);
  assert.equal(h.calls[0].options.env?.GOOGLE_GENAI_USE_VERTEXAI, ACP_PROVIDERS.antigravity.env?.GOOGLE_GENAI_USE_VERTEXAI, 'the switches its agent runs with');
  if (process.platform === 'linux') assert.equal(h.calls[0].options.env?.DISPLAY, ':0', 'without a display it would ask for a code');
  assert.deepEqual(await h.service.returned('acc_g', `code=4%2Fc&scope=email&state=${STATE}`), { ok: true });
  assert.deepEqual(cli.seen, [`/auth/callback?code=4%2Fc&scope=email&state=${STATE}`]);

  listens = false;
  h.state = 'needs_login';
  assert.deepEqual(await h.service.login(google, true, true, true, { returns: true }), { started: true, url: paste, paste: true }, 'in the same call');
  assert.deepEqual(h.calls.slice(1).map((call) => call.args), [['login'], ['login', '--no-browser']]);
  assert.deepEqual(await h.service.code('acc_g', 'wrong'), { ok: false });
  assert.deepEqual(await h.service.login(google, true, true, true), { started: true, url: paste, paste: true });
  assert.deepEqual(await h.service.code('acc_g', ' 4/good '), { ok: true });
  assert.ok(!JSON.stringify(h.logged).includes('4/good'));
  await h.service.dispose();
});

type Request = { id?: number; method?: string; params?: { methodId?: string } };
/** Gemini CLI's agent: its page and its prompt stand between the protocol's lines; `took` answers the pasted code. */
const gemini = (took: (code: string, child: FakeChild) => void) => (call: SpawnCall) => {
  call.child.onLine = (line: Request | string, child) => {
    if (typeof line === 'string') return took(line, child);
    if (line.method === 'initialize') child.send({ jsonrpc: '2.0', id: line.id, result: { protocolVersion: 1, authMethods: [{ id: 'gemini-api-key', name: 'API key' }, { id: 'oauth-personal', name: 'Log in with Google' }] } });
    if (line.method === 'authenticate') child.stdout.write(`\nPlease visit the following URL to authorize the application:\n\n${GOOGLE}\n\nEnter the authorization code: `);
  };
};

test('Gemini CLI: its page comes out of the protocol, the pasted code goes in, and its answer on the prompt\'s own line counts', async () => {
  const h = rig(gemini((code, child) => { if (code === '4/good') { h.state = 'ok'; child.send({ jsonrpc: '2.0', id: 2, result: {} }); } }));
  const plan = account({ id: 'acc_m', provider: 'gemini-cli', home: '/data/accounts/gemini-cli/acc_m' });
  assert.deepEqual(await h.service.login(plan, true, true, true, { returns: true, device: 'dev_1' }), { started: true, url: GOOGLE, paste: true });
  const [call] = h.calls;
  assert.deepEqual([call.command, call.args], ['/bin/gemini', ['--experimental-acp']]);
  assert.equal(call.options.env?.NO_BROWSER, 'true');
  assert.equal(call.options.env?.GEMINI_CLI_HOME, '/data/accounts/gemini-cli/acc_m');
  assert.equal(call.options.env?.GOOGLE_GENAI_USE_GCA, ACP_PROVIDERS['gemini-cli'].env?.GOOGLE_GENAI_USE_GCA, 'Google\'s sign-in, never a key');
  assert.deepEqual((call.child.lines as Request[]).map((line) => line.method), ['initialize', 'authenticate']);
  assert.equal((call.child.lines as Request[])[1].params?.methodId, 'oauth-personal');
  assert.deepEqual(h.service.pending('dev_1'), { id: 'acc_m', url: GOOGLE, paste: true });
  call.child.stdin.once('end', () => { call.child.exit(0); });
  assert.deepEqual(await h.service.code('acc_m', ' 4/good '), { ok: true });
  assert.deepEqual(h.failed, []);
  assert.ok(!/4\/good|oauth2/.test(JSON.stringify(h.logged)));
  await h.service.dispose();
});

test('Gemini CLI: a second page means the code was wrong – the sign-in ends; a refusal is told in the person\'s words', async () => {
  const wrong = rig((call) => { gemini((_code, child) => { child.stdout.write(`Failed to authenticate with authorization code: invalid_grant\n\n${GOOGLE}&again=1\n\nEnter the authorization code: `); })(call); call.child.stdin.once('end', () => { call.child.exit(0); }); });
  const plan = account({ id: 'acc_m', provider: 'gemini-cli' });
  await wrong.service.login(plan, true, true, true);
  assert.deepEqual(await wrong.service.code('acc_m', 'bad'), { ok: false });
  assert.equal(wrong.service.busy('acc_m'), false, 'nothing is left running');
  await wrong.service.dispose();

  const refused = rig((call) => { gemini((_code, child) => { child.send({ jsonrpc: '2.0', id: 2, error: { code: -32000, message: 'This client is no longer supported for Gemini Code Assist for individuals.' } }); })(call); call.child.stdin.once('end', () => { call.child.exit(0); }); });
  await refused.service.login(plan, true, true, true);
  assert.deepEqual(await refused.service.code('acc_m', '4/good'), { ok: false });
  await tick();
  assert.deepEqual(refused.failed, [GEMINI_PERSONAL_SIGN_IN_GONE]);
  await refused.service.dispose();

  const silent = rig((call) => { call.child.onLine = (line: Request, child) => { child.send({ jsonrpc: '2.0', id: line.id, result: { protocolVersion: 1, authMethods: [] } }); }; });
  await assert.rejects(silent.service.login(plan, true, true, true), (error: unknown) => error instanceof WorkforceError && error.message === 'gemini-cli did not open its sign-in page. Try again.', 'no Google sign-in on offer');
  assert.deepEqual(silent.failed, [], 'the call itself said why');
  await silent.service.dispose();
});

test('at the PC nothing changes: Kimi Code, Grok Build and Copilot CLI open their window, Google\'s plans have no command here', async () => {
  const h = rig();
  for (const [provider, args] of [['kimi-cli', 'login'], ['grok-cli', 'login'], ['copilot', undefined]] as Array<[ProviderId, string | undefined]>) {
    const before = h.calls.length;
    assert.deepEqual(await h.service.login(account({ id: `acc_${provider}`, provider })), { started: true }, provider);
    const call = h.calls[before];
    assert.notDeepEqual(call.options.stdio, ['ignore', 'pipe', 'pipe'], 'a window, not read');
    assert.equal(call.options.env?.BROWSER, undefined, 'its browser opens as before');
    const text = JSON.stringify([call.args, call.options.env]);
    assert.ok(!/device-(code|auth)|web-flow/.test(text), text);
    if (args) assert.ok(text.includes(args));
  }
  const before = h.calls.length;
  for (const provider of ['antigravity', 'gemini-cli'] as ProviderId[]) assert.deepEqual(await h.service.login(account({ id: `acc_${provider}`, provider })), { started: false });
  assert.equal(h.calls.length, before);
  await h.service.dispose();
});

test('a sign-in window at the PC makes way for the phone\'s own', async () => {
  const h = rig((call) => { if (call.command === '/bin/kimi') later(call.child.stdout, `${KIMI}\n`); });
  const kimi = account({ id: 'acc_k', provider: 'kimi-cli' });
  await h.service.login(kimi);
  assert.deepEqual(await h.service.login(kimi, true, true, true, {}), { started: true, url: KIMI, confirm: true });
  assert.equal(h.calls.length, 2);
  assert.notEqual(h.calls[0].child.exitCode, null, 'the window closed');
  await h.service.dispose();
});

test('noWindowsPrograms: the PATH without Windows\' own folders, so no program there opens the PC\'s browser', { skip: process.platform !== 'win32' }, () => {
  const base = { SystemRoot: 'C:\\Windows', Path: 'C:\\WINDOWS\\system32;"C:\\Windows\\System32\\WindowsPowerShell\\v1.0";C:\\Windows;C:\\Program Files\\nodejs;;C:\\WindowsTools;C:\\Users\\a\\bin' };
  assert.deepEqual(noWindowsPrograms(base), { Path: 'C:\\Program Files\\nodejs;C:\\WindowsTools;C:\\Users\\a\\bin' }, 'under the name the PATH has here');
  assert.deepEqual(noWindowsPrograms({}), {});
});

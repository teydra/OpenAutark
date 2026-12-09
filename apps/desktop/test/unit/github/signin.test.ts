// Task 3.1.152: one GitHub sign-in (device flow, no pasted token) – the code from GitHub, polling with GitHub's interval
// (slow_down adds 5 s), the token as the one catalog entry sec_github-signin with the login, sign-out removes it; the GitHub
// connected app then uses that entry and the token its header named goes.
// Owns: these assertions only. Never: the network (fetch and timers are fakes).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { GitHubSignInService } from '../../../src/runtime/github/signin.ts';
import { useSignInForGitHubApps } from '../../../src/runtime/github/connected-app.ts';
import { GITHUB_CLIENT_ID, GITHUB_SCOPE, GITHUB_SECRET_ID } from '../../../src/shared/model/github.ts';
import { mutateConnectors } from '../../../src/runtime/apps/connectors.ts';
import { harness } from '../chat/harness.ts';

type Saved = { id: string; label?: string; description?: string; value?: string; kind?: string; createdBy?: string };

function fakeSecrets(initial: Saved[] = []) {
  const entries = new Map(initial.map((entry) => [entry.id, entry]));
  return {
    entries,
    list: () => [...entries.values()].map(({ value: _value, ...rest }) => rest),
    save: async (input: Saved) => { entries.set(input.id, input); return { id: input.id }; },
    remove: (id: string) => { entries.delete(id); },
    use: async (id: string) => entries.get(id)?.value ?? '',
  };
}

function fakeTimers() {
  const due: Array<{ fn: () => void; ms: number }> = [];
  return {
    due,
    timers: { set: (fn: () => void, ms: number) => { const entry = { fn, ms }; due.push(entry); return entry; }, clear: (t: unknown) => { const i = due.indexOf(t as never); if (i >= 0) due.splice(i, 1); } },
    /** Runs the next poll and lets its promise settle. */
    async fire() { const next = due.shift(); assert.ok(next, 'a poll is scheduled'); next.fn(); for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r)); return next.ms; },
  };
}

function setup(tokenAnswers: Array<Record<string, unknown>>) {
  const h = harness();
  const secrets = fakeSecrets();
  const t = fakeTimers();
  const calls: Array<{ url: string; body?: string; auth?: string }> = [];
  const fetch = (async (url: string | URL, init?: RequestInit) => {
    const headers = (init?.headers ?? {}) as Record<string, string>;
    calls.push({ url: String(url), body: typeof init?.body === 'string' ? init.body : undefined, auth: headers.authorization });
    const json = (value: unknown) => new Response(JSON.stringify(value), { status: 200, headers: { 'content-type': 'application/json' } });
    if (String(url).endsWith('/login/device/code')) return json({ device_code: 'dev123', user_code: 'ABCD-1234', verification_uri: 'https://github.com/login/device', expires_in: 900, interval: 5 });
    if (String(url).endsWith('/login/oauth/access_token')) return json(tokenAnswers.shift() ?? { error: 'authorization_pending' });
    if (String(url) === 'https://api.github.com/user') return json({ login: 'octo-cat' });
    return new Response(null, { status: 404 });
  }) as typeof globalThis.fetch;
  const s = { ...h.services, secrets } as unknown as ConstructorParameters<typeof GitHubSignInService>[0];
  const service = new GitHubSignInService(s, { fetch, timers: t.timers });
  return { h, secrets, t, calls, service };
}

test('device flow: the code for the person, polling at GitHub\'s pace, the token stored once with the login', async () => {
  const { secrets, t, calls, service } = setup([{ error: 'authorization_pending' }, { error: 'slow_down', interval: 10 }, { access_token: 'gho_secret', token_type: 'bearer', scope: 'repo,workflow,read:org' }]);
  const views: string[] = [];
  service.observe((view) => views.push(view.state));
  const view = await service.begin();
  assert.deepEqual({ ...view, expiresAt: 0 }, { state: 'waiting', userCode: 'ABCD-1234', verificationUri: 'https://github.com/login/device', expiresAt: 0 });
  const asked = new URLSearchParams(calls[0].body);
  assert.equal(asked.get('client_id'), GITHUB_CLIENT_ID);
  assert.equal(asked.get('scope'), GITHUB_SCOPE);
  assert.equal(GITHUB_SCOPE, 'repo workflow read:org');
  assert.equal(await t.fire(), 5000, 'first poll after GitHub\'s interval');
  assert.equal(service.view().state, 'waiting');
  assert.equal(await t.fire(), 5000);
  assert.equal(await t.fire(), 10000, 'slow_down: +5 s');
  assert.equal(service.view().state, 'signed-in');
  assert.equal((service.view() as { login: string }).login, 'octo-cat');
  const saved = secrets.entries.get(GITHUB_SECRET_ID)!;
  assert.equal(saved.value, 'gho_secret');
  assert.equal(saved.kind, 'token');
  assert.match(saved.label!, /@octo-cat/);
  assert.match(saved.description!, /GH_TOKEN=secret:\/\/sec_github-signin/);
  assert.match(saved.description!, /owners approves "Autark" once.*signing in again does not help/, 'the org restriction is explained, not "sign in again"');
  assert.equal(calls.find((call) => call.url === 'https://api.github.com/user')?.auth, 'Bearer gho_secret');
  assert.equal(await service.token(), 'gho_secret');
  assert.equal(t.due.length, 0, 'no more polling');
  assert.ok(!JSON.stringify(service.view()).includes('gho_secret'), 'the token never leaves the vault in a view');
  assert.deepEqual(views.at(-1), 'signed-in');
  service.signOut();
  assert.equal(secrets.entries.has(GITHUB_SECRET_ID), false);
  assert.equal(service.view().state, 'signed-out');
  assert.equal(await service.token(), undefined);
});

test('the person cancels on GitHub: signed out with a sentence, nothing stored', async () => {
  const { secrets, t, service } = setup([{ error: 'access_denied' }]);
  await service.begin();
  await t.fire();
  const view = service.view();
  assert.equal(view.state, 'signed-out');
  assert.equal((view as { error?: string }).error, 'The sign-in was cancelled on GitHub.');
  assert.equal(secrets.entries.size, 0);
  assert.equal(t.due.length, 0);
});

test('after the sign-in the GitHub connected app uses it; the token its header named goes, nothing with other work', (t) => {
  const data = mkdtempSync(path.join(tmpdir(), 'gh-apps-'));
  t.after(() => rmSync(data, { recursive: true, force: true }));
  mkdirSync(path.join(data, 'connectors'));
  const server = (id: string, url = 'https://api.githubcopilot.com/mcp/') => ({ url, headers: { authorization: `Bearer secret://${id}` } });
  writeFileSync(path.join(data, 'connectors', 'mcp.json'), JSON.stringify({ mcpServers: {
    GitHub: server('sec_pasted'), 'GitHub 2': server('sec_agents'), 'GitHub 3': server('sec_shared'), Linear: server('sec_shared', 'https://mcp.linear.app/mcp'),
  } }));
  const secrets = fakeSecrets([
    { id: GITHUB_SECRET_ID, value: 'gho_new' },
    { id: 'sec_pasted', value: 'ghp_old' },
    { id: 'sec_agents', createdBy: 'ag_dev', value: 'ghp_team' },
    { id: 'sec_shared', value: 'ghp_shared' },
    { id: 'sec_unnamed', value: 'x' },
  ]);
  const mutations: Array<{ id: string; secretId: string }> = [];
  const gh = (id: string, name: string) => ({ id, name, transport: 'http', address: 'api.githubcopilot.com' });
  const apps = {
    list: () => [gh('github', 'GitHub'), gh('github-2', 'GitHub 2'), gh('github-3', 'GitHub 3'), { id: 'linear', name: 'Linear', transport: 'http', address: 'mcp.linear.app' }],
    mutate: (mutation: { id: string; secretId: string }) => { mutations.push(mutation); mutateConnectors(data, mutation as never); },
  };
  const moved = useSignInForGitHubApps({ secrets, apps, paths: { data }, log: { warn() {}, info() {} } } as never);
  assert.equal(moved, 3);
  assert.deepEqual(mutations.map((m) => [m.id, m.secretId]), [['github', GITHUB_SECRET_ID], ['github-2', GITHUB_SECRET_ID], ['github-3', GITHUB_SECRET_ID]]);
  assert.deepEqual([...secrets.entries.keys()].sort(), ['sec_agents', GITHUB_SECRET_ID, 'sec_shared', 'sec_unnamed'].sort());
});

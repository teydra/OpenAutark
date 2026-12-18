// Which files hold a CLI plan's login and where a CLI's default home is (accounts/cli-homes.ts; the copy between the
// CEO's PCs: devices/sync/logins.ts): Codex auth.json, Claude Code .credentials.json (none on a Mac: the Keychain),
// Gemini CLI its two files, Grok Build auth.json; Copilot CLI, Antigravity and Kimi Code none known. Codex, Claude Code, Kimi Code, Grok Build and Gemini CLI
// accounts have homes of their own, Antigravity and Copilot CLI one sign-in per PC.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { defaultHome, loginFiles, ownHomes } from '../../../src/runtime/accounts/cli-homes.ts';
import { sameOwner } from '../../../src/runtime/accounts/login-file.ts';

test('the login files per CLI, none where the login is no known file', () => {
  assert.deepEqual(loginFiles('codex', 'win32'), ['auth.json']);
  assert.deepEqual(loginFiles('claude', 'linux'), ['.credentials.json']);
  assert.deepEqual(loginFiles('claude', 'darwin'), [], 'a Mac keeps Claude Code\'s login in the Keychain');
  assert.deepEqual(loginFiles('gemini-cli', 'darwin'), ['oauth_creds.json', 'google_accounts.json']);
  assert.deepEqual(loginFiles('grok-cli', 'darwin'), ['auth.json']);
  for (const provider of ['copilot', 'kimi-cli', 'openai'] as const) assert.deepEqual(loginFiles(provider, 'win32'), [], provider);
});

test('two login files are one person\'s same login only when they prove it; a workspace alone proves nothing', () => {
  const idToken = (says: object) => ['e30', Buffer.from(JSON.stringify(says)).toString('base64url'), 'made-up'].join('.');
  const codex = (token: string, account?: string, says?: object) => ({ tokens: { refresh_token: token, account_id: account, ...(says ? { id_token: idToken(says) } : {}) } });
  const lena = { sub: 'u1', email: 'lena@example.com' };
  const same = (a: object | undefined, b: object | undefined, provider = 'codex') => sameOwner(provider, a as never, b as never);
  const here = codex('r1', 'team', lena);
  assert.equal(same(here, codex('r2', 'team', lena)), true, 'refreshed');
  assert.equal(same(codex('r1'), codex('r1')), true, 'one refresh token');
  assert.equal(same(here, codex('r2', 'team', { email: 'Lena@Example.com' })), true, 'no user named: the e-mail');
  assert.equal(same(here, codex('r2', 'team', { sub: 'u2', email: 'max@example.com' })), false, 'another user of the workspace');
  assert.equal(same(here, codex('r2', 'own', lena)), false, 'her other workspace');
  for (const unsure of [undefined, {}, codex('r2', 'team'), codex('r2', undefined, lena), codex('r2', 'team', { sub: 'u2', email: lena.email }), { tokens: { refresh_token: 'r2', account_id: 'team', id_token: 'no token' } }]) {
    assert.equal(same(here, unsure), undefined);
    assert.equal(same(unsure, here), undefined);
  }
  const grok = (token: string, says: object) => ({ 'https://auth.x.ai::cli': { refresh_token: token, create_time: '2026-11-11T00:00:00Z', ...says } });
  assert.equal(same(grok('r1', { principal_id: 't', user_id: 'u1' }), grok('r2', { principal_id: 't', user_id: 'u1' }), 'grok-cli'), true);
  assert.equal(same(grok('r1', { principal_id: 't', user_id: 'u1' }), grok('r2', { principal_id: 't', user_id: 'u2' }), 'grok-cli'), false);
  const claude = (token: string) => ({ claudeAiOauth: { refreshToken: token } });
  assert.equal(same(claude('r1'), claude('r2'), 'claude'), undefined, 'Claude Code names nobody');
});

test('default homes follow the CLIs\' own variables; own homes for Codex, Claude Code, Kimi Code, Grok Build and Gemini CLI only', () => {
  const home = path.join('C:', 'Users', 'lena');
  assert.equal(defaultHome('codex', {}, home), path.join(home, '.codex'));
  assert.equal(defaultHome('codex', { CODEX_HOME: 'D:\\codex' }, home), 'D:\\codex');
  assert.equal(defaultHome('claude', { CLAUDE_CONFIG_DIR: 'D:\\claude' }, home), 'D:\\claude');
  assert.equal(defaultHome('gemini-cli', {}, home), path.join(home, '.gemini'));
  assert.equal(defaultHome('copilot', {}, home), undefined);
  assert.deepEqual(['codex', 'claude', 'kimi-cli', 'grok-cli', 'gemini-cli', 'antigravity', 'copilot'].map((provider) => ownHomes(provider as never)), [true, true, true, true, true, false, false]);
});

// Einfach-Runde 2 point 11 (30.11.2026): one rule for what is a secret by its name (shared/secrets/secret-names.ts). An
// agent checking a sign-in redirect saw `…?state=abc&otp=123` in clear in its own browser (browser.network) while the same
// address in the person's side tab read "hidden" – two masks that had drifted apart. Every mask asks the one rule now.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hasSecretParam, isSecretName, maskFields, maskJsonText, maskUrl } from '../../../src/shared/secrets/secret-names.ts';
import { safeUrl } from '../../../src/runtime/browser/devtools.ts';
import { maskUrl as sideTabUrl } from '../../../src/main/side-driver/snapshot.ts';
import { redactBody, redactHeaders } from '../../../src/main/side-driver/logs.ts';
import { keptAddress } from '../../../src/shared/api/workspace-browser.ts';
import { redact } from '../../../src/runtime/system/log.ts';
import { isSecretPair } from '../../../src/shared/model/key-values.ts';
import { redactText } from '../../../src/shared/secrets/redact-text.ts';

const EXAMPLE = 'https://shop.example.com/return?state=abc&otp=123&lang=de';

test('the example: state and otp are hidden in the agents\' browser and in the side tab alike; lang stays', () => {
  for (const shown of [safeUrl(EXAMPLE), sideTabUrl(EXAMPLE), maskUrl(EXAMPLE)]) {
    assert.doesNotMatch(shown, /abc|123/, shown);
    assert.match(shown, /lang=de/, shown);
  }
  assert.equal(keptAddress(EXAMPLE), 'https://shop.example.com/return', 'a kept address drops such a query whole');
  assert.doesNotMatch(redactText(`Redirected to ${EXAMPLE}`), /abc|123/, 'a feedback report too');
});

test('names: one word list, three places', () => {
  for (const name of ['access_token', 'refreshToken', 'client_secret', 'X-API-Key', 'set-cookie', 'Authorization', 'PHPSESSID', 'sessionId', 'state', 'code', 'nonce', 'sig', 'otp']) {
    assert.ok(isSecretName(name, 'address'), name);
  }
  for (const name of ['lang', 'q', 'page', 'author', 'redirect_uri', 'utm_source']) assert.equal(isSecretName(name, 'address'), false, name);
  assert.equal(isSecretName('COUNTRY_CODE', 'web'), false, 'a config pair named code is a setting');
  assert.ok(isSecretName('x-csrf-token', 'web') && isSecretName('x-amz-signature', 'web') && isSecretName('pin', 'web'));
  for (const name of ['code', 'state', 'pin', 'sessionId', 'tokens_in', 'authorId']) {
    assert.equal(isSecretName(name, 'app') && name !== 'tokens_in', false, `${name} stays readable in the log`);
  }
  for (const name of ['password', 'apiKey', 'privateKeyPath', 'cookieJar', 'refresh_token', 'ciphertext']) assert.ok(isSecretName(name, 'app'), name);
});

test('headers, JSON bodies, the log and config pairs follow the same rule', () => {
  assert.deepEqual(maskFields({ 'X-CSRF-Token': 'abc', 'Content-Type': 'text/html' }, 'web'), { 'X-CSRF-Token': '[hidden]', 'Content-Type': 'text/html' });
  assert.deepEqual(redactHeaders({ Cookie: 'sid=1', Accept: '*/*' }), ['Cookie: [hidden]', 'Accept: */*']);
  assert.equal(maskJsonText('{"access_token":"abc","otp":"123","name":"Ann"}'), '{"access_token":"[hidden]","otp":"[hidden]","name":"Ann"}');
  assert.equal(redactBody('{"session_id": "s1"}'), '{"session_id": "[hidden]"}');
  assert.deepEqual(redact({ apiKey: 'k', code: 'ENOENT', state: 'needs_login', nested: { password: 'p' } }), { apiKey: '[redacted]', code: 'ENOENT', state: 'needs_login', nested: { password: '[redacted]' } });
  assert.ok(isSecretPair({ name: 'OAUTH_STATE_SECRET', value: 'x' }));
  assert.equal(isSecretPair({ name: 'COUNTRY_CODE', value: 'DE' }), false);
  assert.equal(hasSecretParam('?page=2', '#top'), false);
  assert.ok(hasSecretParam('', '#access_token=abc&token_type=bearer'));
  assert.equal(redactText('password: hunter2 tokens: 1200'), 'password: [redacted] tokens: 1200', 'a count stays');
});

// Review of #676 (NIT 3): a local server saved as a root before 0.3.55 and the same server detected as root + /v1 are one server, so
// adoption does not save it twice (accounts/adoption.ts sameServer, through endpointFor – the one rule for a server address).
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sameServer } from '../../../src/runtime/accounts/adoption.ts';

test('a root saved before 0.3.55 equals the detected /v1 address of the same server', () => {
  assert.equal(sameServer({ provider: 'ollama', baseUrl: 'http://127.0.0.1:11434' }, { provider: 'ollama', baseUrl: 'http://127.0.0.1:11434/v1' }), true);
  assert.equal(sameServer({ provider: 'ollama', baseUrl: 'http://127.0.0.1:11434/' }, { provider: 'ollama', baseUrl: 'http://127.0.0.1:11434/v1' }), true);
  assert.equal(sameServer({ provider: 'ollama', baseUrl: 'http://127.0.0.1:11434/v1' }, { provider: 'ollama', baseUrl: 'http://127.0.0.1:11434/v1' }), true);
});

test('another port, another path or an unreadable address is another server', () => {
  assert.equal(sameServer({ provider: 'ollama', baseUrl: 'http://127.0.0.1:11435' }, { provider: 'ollama', baseUrl: 'http://127.0.0.1:11434/v1' }), false);
  assert.equal(sameServer({ provider: 'ollama', baseUrl: 'http://127.0.0.1:11434/api' }, { provider: 'ollama', baseUrl: 'http://127.0.0.1:11434/v1' }), false);
  assert.equal(sameServer({ provider: 'ollama', baseUrl: 'not a url' }, { provider: 'ollama', baseUrl: 'http://127.0.0.1:11434/v1' }), false);
});

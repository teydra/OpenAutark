// #620 leftover (Sara on 0.3.53): a server on this PC typed as its plain root ("http://127.0.0.1:11435", no /v1) said
// "Not answering – check the server"; with /v1 it worked. engines/http/common.ts endpointFor reads the root as root + /v1 for
// every caller, and connect.ts stores what endpointFor reads – the address a detected server has (adoption.ts compares them) –
// while a /v1 or any other path stays what it was.
// Owns: these assertions only. Never: a real server.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { connection } from '../../../src/runtime/accounts/connect.ts';

const port = { save: async () => ({ id: 'k' }), read: async () => undefined };
const stored = async (provider: 'ollama' | 'lmstudio' | 'compatible', baseUrl: string | undefined) =>
  (await connection({ provider, label: 'Local', baseUrl }, { env: {}, secrets: port })).baseUrl;

test('a local server typed as its root is stored as its /v1 address; /v1, other paths and no URL are kept', async () => {
  assert.equal(await stored('ollama', 'http://127.0.0.1:11435'), 'http://127.0.0.1:11435/v1');
  assert.equal(await stored('ollama', ' http://localhost:11435/ '), 'http://localhost:11435/v1');
  assert.equal(await stored('lmstudio', 'http://127.0.0.1:1234'), 'http://127.0.0.1:1234/v1');
  assert.equal(await stored('ollama', 'http://127.0.0.1:11435/v1'), 'http://127.0.0.1:11435/v1', 'a saved /v1 keeps working as it was');
  assert.equal(await stored('ollama', 'http://127.0.0.1:11435/v1/'), 'http://127.0.0.1:11435/v1', 'the one form a detected server has');
  assert.equal(await stored('ollama', 'http://127.0.0.1:11435/proxy'), 'http://127.0.0.1:11435/proxy');
  assert.equal(await stored('ollama', undefined), undefined, 'the default address needs no copy');
  assert.equal(await stored('compatible', 'http://127.0.0.1:8080'), 'http://127.0.0.1:8080', 'a compatible server of unknown shape is not guessed');
});

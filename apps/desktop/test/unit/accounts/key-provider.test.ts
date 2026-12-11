// 3.4.66 (10.12.2026, Sara on public 0.3.44): a Claude key pasted on the API key form while it showed OpenAI went to
// OpenAI and came back only as "Not answering – check the key". A key whose prefix names its maker is never sent to
// another named service – accounts.test and accounts.add refuse it before any request (shared/model/providers-connect.ts
// keyMismatch) – and the form switches its Provider to the key's maker (ui/settings/account-forms.tsx typeKey).
// Owns: nothing in production. Never uses the network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { keyMismatch, serviceOfKey } from '../../../src/shared/model/providers-connect.ts';
import { connection } from '../../../src/runtime/accounts/connect.ts';
import { testEndpoint } from '../../../src/runtime/accounts/endpoint-test.ts';
import type { Engine } from '../../../src/runtime/engines/types.ts';

const CLAUDE = 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789';

test('a key names its maker by its prefix; a plain sk- or a bare key names none', () => {
  const of = (key: string) => serviceOfKey(key)?.id;
  assert.equal(of(CLAUDE), 'anthropic');
  assert.equal(of('  sk-proj-abc'), 'openai');
  assert.equal(of('sk-or-v1-abc'), 'openrouter');
  assert.equal(of('AIzaSyAbc'), 'google');
  assert.equal(of('gsk_abc'), 'groq');
  assert.equal(of('xai-abc'), 'xai');
  assert.equal(of('sk_abc'), 'elevenlabs');
  assert.equal(of('sk-0123456789abcdef'), undefined, 'OpenAI, DeepSeek, Kimi and Qwen all use plain sk-');
  assert.equal(of('Abc123mistral'), undefined);
});

test('keyMismatch: wrong named service refused, own service or an unnamed server allowed', () => {
  assert.match(keyMismatch(CLAUDE, { provider: 'openai' }) ?? '', /^This is an Anthropic key – pick Anthropic as the provider\. Nothing was sent\.$/);
  assert.match(keyMismatch('sk-proj-x', { provider: 'anthropic' }) ?? '', /^This is an OpenAI key/);
  assert.match(keyMismatch('AIzaX', { provider: 'compatible', baseUrl: 'https://api.mistral.ai/v1' }) ?? '', /Google Gemini key/);
  assert.equal(keyMismatch(CLAUDE, { provider: 'anthropic' }), undefined);
  assert.equal(keyMismatch(CLAUDE, { provider: 'anthropic', baseUrl: 'https://api.anthropic.com/v1' }), undefined);
  assert.equal(keyMismatch(CLAUDE, { provider: 'compatible', baseUrl: 'https://llm.example.com/v1' }), undefined, 'the person chose that server');
  assert.equal(keyMismatch('sk-0123', { provider: 'anthropic' }), undefined, 'a shape that names no maker is not judged');
  assert.equal(keyMismatch(undefined, { provider: 'openai' }), undefined);
});

test('accounts.test sends nothing for a key of another named service', async () => {
  let asked = false;
  const engine = { listModels: async () => { asked = true; return []; } } as unknown as Engine;
  const keys = new Map<string, string>();
  const secrets = { save: async () => ({ id: 'x' }), read: async (id: string) => (id === 'claude' ? CLAUDE : undefined) };
  for (const apiKey of [CLAUDE, 'secret://claude']) {
    await assert.rejects(testEndpoint({ provider: 'openai', apiKey }, { engine: () => engine, keys, secrets, now: () => 1 }), /Anthropic key/);
  }
  assert.equal(asked, false, 'no request left this PC');
  assert.equal(keys.size, 0);
});

test('accounts.add stores nothing for a key of another named service', async () => {
  const saved: string[] = [];
  const secrets = { save: async (input: { value: string }) => { saved.push(input.value); return { id: 'k' }; }, read: async () => CLAUDE };
  await assert.rejects(connection({ provider: 'openai', label: 'OpenAI', apiKey: CLAUDE }, { env: {}, secrets }), /pick Anthropic/);
  await assert.rejects(connection({ provider: 'openai', label: 'OpenAI', apiKey: 'secret://claude' }, { env: {}, secrets }), /pick Anthropic/);
  assert.deepEqual(saved, []);
  const fine = await connection({ provider: 'anthropic', label: 'Anthropic', apiKey: CLAUDE }, { env: {}, secrets });
  assert.equal(fine.auth, 'api_key');
});

test('the form switches its Provider to the key\'s maker, keeping the key, but never away from "Other"', () => {
  const form = readFileSync(new URL('../../../src/ui/settings/account-forms.tsx', import.meta.url), 'utf8');
  assert.match(form, /onInput=\{\(event\) => typeKey\(value\(event\)\)\}/);
  assert.match(form, /service === 'other'/);
  assert.match(form, /setService\(owner\.id\); setUrl\(startUrl\(owner\.id, url\)\);/);
  assert.doesNotMatch(form.slice(form.indexOf('const typeKey'), form.indexOf('const fields')), /setKey\(''\)/, 'the key stays');
});

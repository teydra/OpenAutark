// The runtime log names the route of every picture and every transcription (media/generate-route.ts generateRouted,
// voice/transcribe.ts chain): "image via codex", "transcribe via compatible:<model>", and "… failed" with the code of the
// miss. One line per route asked; never a prompt, a file name or a text.
// Owns: these assertions only. Never: a real Codex, a real model or the network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateRouted, routesFor, type RouteServices } from '../../../src/runtime/media/generate-route.ts';
import { Transcriber, type FetchFn } from '../../../src/runtime/voice/transcribe.ts';
import type { EngineTurnResult } from '../../../src/runtime/engines/types.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { Account } from '../../../src/shared/model/providers.ts';
import { png } from './fixtures.ts';
import { account, fakeCodex, model, services } from './generate-fixture.ts';

const PLAN = account('acc_plan', 'cli', '', 'codex', { plan: 'plus' });
const LUNA = { ...model('codex:gpt-6-luna', 'image', 'acc_plan', 'codex', 'codex'), functions: [] };
const pngB64 = Buffer.from(png(32, 32)).toString('base64');
const made: EngineTurnResult = { text: 'Here is your image.', stop: 'done', files: [{ name: 'generated-image-1.png', mime: 'image/png', dataBase64: `data:image/png;base64,${pngB64}` }], session: { ref: 'thr_1', generation: 1 } };

function imageServices(answer: Parameters<typeof fakeCodex>[0], logs: Array<{ message: string; data?: Record<string, unknown> }>): RouteServices {
  const codex = fakeCodex(answer);
  return {
    ...services([PLAN], {}, 'gpt-image-1', [LUNA]), engines: codex.engines, paths: { temp: '.' },
    log: { info: (message: string, data?: Record<string, unknown>) => { logs.push({ message, data }); }, warn: () => {}, debug: () => {}, error: () => {} },
  } as unknown as RouteServices;
}

test('a picture says in the log which login made it – and which one failed, with its code only', async () => {
  const ok: Array<{ message: string; data?: Record<string, unknown> }> = [];
  const s = imageServices(async () => made, ok);
  await generateRouted(s, routesFor(s, 'image'), { prompt: 'a red paper boat, secret-word' });
  assert.deepEqual(ok.map((line) => line.message), ['image via codex']);

  const bad: Array<{ message: string; data?: Record<string, unknown> }> = [];
  const failing = imageServices(async () => ({ text: 'Sorry, private detail.', stop: 'error' }) as EngineTurnResult, bad);
  await assert.rejects(generateRouted(failing, routesFor(failing, 'image'), { prompt: 'a red paper boat, secret-word' }));
  assert.equal(bad.length, 1);
  assert.match(bad[0].message, /^image via codex failed \(\w+\)$/);
  assert.equal(typeof bad[0].data?.code, 'string');
  assert.ok(!JSON.stringify(bad).includes('secret-word') && !JSON.stringify(bad).includes('private detail'), 'no prompt, no provider text');
});

const FILE_ID = 'd'.repeat(64);
const KEY: Account = { id: 'acc_1', provider: 'compatible', label: 'Groq', auth: 'api_key', baseUrl: 'https://stt.example/v1', state: 'ok', priority: 0, enabled: true, detected: false, createdAt: 1 } as Account;
const WHISPER = { id: 'compatible:whisper-1', provider: 'compatible', model: 'whisper-1', name: 'whisper-1', engine: 'compatible', efforts: [], caps: {}, tier: 'strong', strengths: {}, available: true, accounts: ['acc_1'], functions: ['stt'] };

function hearing(respond: () => Response, logs: Array<{ message: string; data?: Record<string, unknown> }>) {
  const s = {
    settings: { get: () => ({ voice: {}, routing: { stt: 'compatible:whisper-1', allowPaidFallback: true } }) },
    catalog: { list: () => [WHISPER], get: () => WHISPER },
    accounts: { get: (id: string) => (id === KEY.id ? KEY : undefined), candidates: () => [KEY], apiKey: async () => 'sk-test' },
    files: { get: () => ({ id: FILE_ID, createdAt: 1, mime: 'audio/webm', name: 'memo-for-anna.webm', size: 5 }), read: async () => new Uint8Array([1, 2, 3, 4, 5]) },
    log: { info: (message: string, data?: Record<string, unknown>) => { logs.push({ message, data }); }, warn: () => {}, debug: () => {}, error: () => {} },
  } as unknown as RuntimeServices;
  const fetch: FetchFn = async () => respond();
  return new Transcriber({ services: () => s, fetch });
}

test('a transcription says in the log which model heard it – and that a route failed, with its code only', async () => {
  const ok: Array<{ message: string; data?: Record<string, unknown> }> = [];
  const heard = await hearing(() => new Response(JSON.stringify({ text: 'Hello private words' })), ok).hearFile(FILE_ID, { purpose: 'file' });
  assert.equal(heard.text, 'Hello private words');
  assert.ok(ok.some((line) => line.message === 'transcribe via compatible:whisper-1'), ok.map((line) => line.message).join(' | '));

  const bad: Array<{ message: string; data?: Record<string, unknown> }> = [];
  await assert.rejects(hearing(() => new Response('private upstream words', { status: 500 }), bad).hearFile(FILE_ID, { purpose: 'file' }));
  const failed = bad.find((line) => /^transcribe via compatible:whisper-1 failed \(\w+\)$/.test(line.message));
  assert.ok(failed, bad.map((line) => line.message).join(' | '));
  assert.equal(typeof failed.data?.code, 'string');
  assert.ok(![...ok, ...bad].some((line) => /private|memo-for-anna/.test(JSON.stringify(line))), 'no words, no file name');
});

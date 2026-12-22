// 2.1.114: a recording heard again by the ChatGPT plan's own hearing model in one direct request (src/runtime/voice/plan-hear.ts),
// before the listener: the strongest model that hears on that login, the recording as input_audio, no tool, nothing stored;
// the listener goes on without a plan, for another format or after a failure; a login the caller rules out is not asked.
// Owns: these assertions. Never: the network (scripted fetch), a real login or a real recording.

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Account, ModelInfo } from '../../../src/shared/model/providers.ts';
import type { ListenInput } from '../../../src/runtime/decision/listener.ts';
import { LEAN_URL, type LeanServices } from '../../../src/runtime/engines/lean-codex.ts';
import { planFirst } from '../../../src/runtime/voice/plan-hear.ts';
import { tempDir } from '../store/helpers.ts';

const TEMP = tempDir('wf-plan-hear-');
after(() => TEMP.cleanup());
const WAV = Buffer.from('RIFF-a-short-take');
const take = path.join(TEMP.dir, 'take.wav');
writeFileSync(take, WAV);

const NOW = 1_800_000_000_000;
const plan = (id: string, patch: Partial<Account> = {}): Account =>
  ({ id, provider: 'codex', auth: 'cli', label: id, plan: 'plus', home: TEMP.dir, enabled: true, state: 'ok', priority: 0, detected: false, createdAt: 0,
    limits: { windows: [{ name: 'weekly', windowMinutes: 10080, usedPercent: 10, resetsAt: NOW + 1e8 }], readAt: NOW }, ...patch }) as Account;
const model = (name: string, tier: string, audioIn: boolean): ModelInfo =>
  ({ id: `codex:${name}`, provider: 'codex', model: name, name, engine: 'codex', efforts: ['low', 'high'], caps: { audioIn }, tier, strengths: {}, available: true, accounts: [] }) as unknown as ModelInfo;
const MODELS = [model('gpt-6-luna', 'small', true), model('gpt-6.3-astra', 'frontier', true), model('gpt-7-deaf', 'frontier', false)];

function rig(accounts: Account[], answers: Array<{ status?: number; text?: string }> = [{}]) {
  const lines: Array<{ msg: string; data?: unknown }> = [];
  const line = (msg: string, data?: unknown) => { lines.push({ msg, data }); };
  const s = {
    accounts: { candidates: () => accounts, list: () => accounts, get: (id: string) => accounts.find((one) => one.id === id), updateLimits: () => undefined },
    catalog: { list: () => MODELS }, settings: { get: () => ({ routing: {}, voice: {} }) }, clock: { now: () => NOW },
    secrets: { redact: (text: string) => text.replaceAll('hunter2', '[secret]') }, log: { info: line, warn: line, debug: line, error: line },
  } as unknown as LeanServices;
  const sent: Array<{ url: string; body: Record<string, any> }> = [];
  const fetch = (async (url: string, init: RequestInit) => {
    sent.push({ url, body: JSON.parse(String(init.body)) });
    const next = answers.shift() ?? {};
    const events = [{ type: 'response.output_text.delta', delta: next.text ?? 'Schreib dem Tomasz.' }, { type: 'response.completed', response: { usage: { input_tokens: 871, output_tokens: 92 } } }];
    return new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(''), { status: next.status ?? 200 });
  }) as unknown as typeof globalThis.fetch;
  const listened: ListenInput[] = [];
  const hear = planFirst(s, async (input) => { listened.push(input); return { text: 'from the listener', modelId: 'other', paid: false }; },
    { fetch, readToken: () => ({ token: 'token-secret-1234', accountId: 'acct-9' }), refresh: async () => false });
  return { hear, sent, listened, lines };
}
const input = (patch: Partial<ListenInput> = {}): ListenInput =>
  ({ audio: { path: take, name: 'take.wav', mime: 'audio/wav' }, system: 'The rules.', prompt: 'Names: hunter2', allowPaid: false, use: 'stt', effort: 'low', best: true, ...patch });

test('the plan\'s strongest hearing model gets the recording itself, in one request without tools or storage; the listener is not asked', async () => {
  const t = rig([plan('a')]);
  const heard = await t.hear(input());
  assert.deepEqual(heard, { text: 'Schreib dem Tomasz.', modelId: 'codex:gpt-6.3-astra', accountId: 'a', paid: false });
  assert.equal(t.listened.length, 0);
  const [{ url, body }] = t.sent;
  assert.equal(url, LEAN_URL);
  assert.equal(body.model, 'gpt-6.3-astra');
  assert.equal(body.instructions, 'The rules.');
  assert.deepEqual(body.input[0].content, [{ type: 'input_text', text: 'Names: [secret]' }, { type: 'input_audio', audio_url: `data:audio/wav;base64,${WAV.toString('base64')}` }]);
  assert.deepEqual([body.tools, body.store, body.reasoning.effort], [[], false, 'low']);
  assert.doesNotMatch(JSON.stringify(t.lines), /Tomasz|token-secret|acct-9/, 'no word and no login in the log');
});

test('a failing login gives way to the next one, and when none hears, to the listener', async () => {
  const next = rig([plan('a'), plan('b')], [{ status: 500 }, {}]);
  assert.equal((await next.hear(input())).accountId, 'b');
  const none = rig([plan('a')], [{ status: 429 }]);
  assert.equal((await none.hear(input())).text, 'from the listener');
  assert.equal(none.sent.length, 1);
});

test('no plan login, one the caller rules out, a pay-per-use key, or no WAV: straight to the listener', async () => {
  for (const [accounts, patch] of [
    [[], {}], [[plan('a')], { avoid: ['a'] }], [[plan('a', { auth: 'api_key' })], {}],
    [[plan('a')], { audio: { path: take, name: 'take.mp3', mime: 'audio/mpeg' } }],
  ] as Array<[Account[], Partial<ListenInput>]>) {
    const t = rig(accounts);
    assert.equal((await t.hear(input(patch))).text, 'from the listener');
    assert.equal(t.sent.length, 0);
  }
});

test('a hearing its caller gave up asks nobody else', async () => {
  const t = rig([plan('a')], [{ status: 500 }]);
  const stop = new AbortController();
  stop.abort(new Error('given up'));
  await assert.rejects(t.hear(input({ signal: stop.signal })), /given up/);
  assert.equal(t.listened.length, 0);
});

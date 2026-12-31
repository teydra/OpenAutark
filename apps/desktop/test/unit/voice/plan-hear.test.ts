// 2.1.114: a recording heard again by the ChatGPT plan's own hearing model in one direct request (src/runtime/voice/plan-hear.ts),
// before the listener: the strongest model that hears on that login, the recording as input_audio, no tool, nothing stored;
// the listener goes on without a plan, for another format or after a failure; a login the caller rules out is not asked.
// The same request asks whose turn at one microphone it is (planVoices): never without a plan login, never a word in the log.
// Owns: these assertions. Never: the network (scripted fetch), a real login or a real recording.

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import type { PlanUse } from '../../../src/shared/model/plan-reserve.ts';
import type { Account, ModelInfo } from '../../../src/shared/model/providers.ts';
import type { ListenInput } from '../../../src/runtime/decision/listener.ts';
import { AnswerBlocked, LEAN_URL, type LeanServices } from '../../../src/runtime/engines/lean-codex.ts';
import { planFirst, planVoices } from '../../../src/runtime/voice/plan-hear.ts';
import { retakeAvoid } from '../../../src/runtime/voice/retake.ts';
import { selectCandidates } from '../../../src/runtime/accounts/candidates.ts';
import { BLOCKED, listenNoted } from '../../../src/runtime/voice/listen-noted.ts';
import { notesOf } from '../../../src/shared/voice/heard.ts';
import { notesMissing } from '../../../src/shared/voice/notes.ts';
import { RETAKE_SYSTEM, WORDS_FORM, WORDS_SYSTEM } from '../../../src/shared/voice/retake-prompt.ts';
import { voicesAsk } from '../../../src/shared/voice/voices.ts';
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

function rig(accounts: Account[], answers: Array<{ status?: number; text?: string; stop?: 'filter' | 'other' }> = [{}], use?: PlanUse) {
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
    const events = next.stop ? [
      { type: 'response.output_text.delta', delta: 'Schreib dem Tomasz.' },
      { type: 'response.metadata', metadata: { openai_chatgpt_moderation_metadata: { generation: { some_filter: { outputs: [{ is_blocked: next.stop === 'filter' }] } } } } },
      { type: 'error', error: { code: 'invalid_response' } },
    ] : [{ type: 'response.output_text.delta', delta: next.text ?? 'Schreib dem Tomasz.' }, { type: 'response.completed', response: { usage: { input_tokens: 871, output_tokens: 92 } } }];
    return new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(''), { status: next.status ?? 200 });
  }) as unknown as typeof globalThis.fetch;
  const listened: ListenInput[] = [];
  const logins: string[] = [];
  const deps = { fetch, readToken: (account: Pick<Account, 'home'>) => { logins.push(account.home ?? ''); return { token: 'token-secret-1234', accountId: 'acct-9' }; }, refresh: async () => false };
  const hear = planFirst(s, async (input) => { listened.push(input); return { text: 'from the listener', modelId: 'other', paid: false }; },
    deps, use);
  const voices = (signal = new AbortController().signal) => planVoices(s, voicesAsk([{ label: 'Tomasz', pcm: new Uint8Array(64) }], [{ turn: 7, pcm: new Uint8Array(32) }], [{ label: 'Tomasz', words: 'Guten Morgen' }], 'Stefan'), signal, deps);
  return { s, hear, voices, sent, listened, lines, logins };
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

test('a plan at its reserve still hears the person\'s dictation and says who spoke; an agent\'s reading stays out, a used-up week stops both', async () => {
  const at = (usedPercent: number, use?: PlanUse) => {
    const account = plan('a', { reservePercent: 30, limits: { windows: [{ name: 'weekly', windowMinutes: 10080, usedPercent, resetsAt: NOW + 1e8 }], readAt: NOW } });
    const t = rig([account], [{}], use);
    // the accounts service's own choice, which is what the reserve acts on
    Object.assign(t.s.accounts, { candidates: (engine: 'codex', of?: string, by?: PlanUse) => selectCandidates([account], engine, NOW, of, by) });
    return t;
  };
  const dictated = at(75, 'dictation');
  assert.deepEqual(retakeAvoid(dictated.s as never, 'dictation'), []);
  assert.equal((await dictated.hear(input())).accountId, 'a');
  assert.notEqual(await dictated.voices(), 'none');

  const agents = at(75);
  assert.equal(retakeAvoid(agents.s as never), undefined);
  assert.equal((await agents.hear(input())).text, 'from the listener');
  assert.equal(agents.sent.length, 0);

  const used = at(100, 'dictation');
  assert.equal(retakeAvoid(used.s as never, 'dictation'), undefined);
  assert.equal((await used.hear(input())).text, 'from the listener');
  assert.equal(await used.voices(), 'none');
  assert.equal(used.sent.length, 0);

  // paid use allowed and the 5-hour window full: the week above the reserve is no reason to run into paid extra use
  const full = rig([plan('a', { reservePercent: 30, extraUsage: true, limits: { windows: [{ name: '5h', windowMinutes: 300, usedPercent: 100, resetsAt: NOW + 1e6 }], readAt: NOW } })], [{}], 'dictation');
  Object.assign(full.s.settings, { get: () => ({ routing: { allowPaidFallback: true }, voice: {} }) });
  assert.equal((await full.hear(input())).text, 'from the listener');
  assert.equal(full.sent.length, 0);
});

test('a failing login gives way to the next one, and when none hears, to the listener', async () => {
  const next = rig([plan('a'), plan('b')], [{ status: 500 }, {}]);
  assert.equal((await next.hear(input())).accountId, 'b');
  const none = rig([plan('a')], [{ status: 429 }]);
  assert.equal((await none.hear(input())).text, 'from the listener');
  assert.equal(none.sent.length, 1);
});

test('an answer OpenAI\'s filter stopped goes to no other login and not to the listener; the log names the filter, no word', async () => {
  const t = rig([plan('a'), plan('b')], [{ stop: 'filter' }]);
  await assert.rejects(t.hear(input()), AnswerBlocked);
  assert.deepEqual([t.sent.length, t.listened.length], [1, 0]);
  assert.deepEqual(t.lines.filter((one) => one.msg === 'lean call blocked').map((one) => one.data), [{ purpose: 'hearing', model: 'codex:gpt-6.3-astra', filter: 'generation.some_filter', ms: 0 }]);
  assert.doesNotMatch(JSON.stringify(t.lines), /Tomasz/);

  const ordinary = rig([plan('a'), plan('b')], [{ stop: 'other' }, {}]);
  assert.equal((await ordinary.hear(input())).accountId, 'b', 'the same code without a filter: the next login, as after any failure');

  const turns = rig([plan('a'), plan('b')], [{ stop: 'filter' }]);
  assert.equal(await turns.voices(), 'failed');
  assert.equal(turns.sent.length, 1);
});

test('after a stopped answer exactly one more request goes out, for the words alone and on the same login; stopped again, none', async () => {
  const { system: _system, prompt: _prompt, ...rest } = input();
  const ask = { input: rest, prompt: (form = 'words and notes') => form, fast: 'schreib dem thomas' };
  const both = [plan('a', { home: 'home-a' }), plan('b', { home: 'home-b' })];
  const once = rig(both, [{ stop: 'filter' }, { text: 'Schreib dem Tomasz' }]);
  const heard = await listenNoted(once.hear, ask);
  assert.deepEqual([heard.text, notesOf(heard)], ['Schreib dem Tomasz', [notesMissing()]]);
  assert.deepEqual(once.sent.map(({ body }) => [body.instructions, body.input[0].content[0].text]), [[RETAKE_SYSTEM, 'words and notes'], [WORDS_SYSTEM, WORDS_FORM]]);
  assert.deepEqual([[...new Set(once.logins)], once.listened.length], [['home-a'], 0]);

  const twice = rig(both, [{ stop: 'filter' }, { stop: 'filter' }]);
  await assert.rejects(listenNoted(twice.hear, ask), (error) => (error as Error).message === BLOCKED);
  assert.deepEqual([twice.sent.length, [...new Set(twice.logins)], twice.listened.length], [2, ['home-a'], 0]);
  assert.equal(twice.lines.filter((one) => one.msg === 'lean call blocked').length, 2);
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

test('whose turns these are: one request with the known pieces and the new turns as sound, no word, name or login in the log', async () => {
  const t = rig([plan('a')], [{ text: '{"turns":[{"turn":7,"words":"Hallo Tomasz","speaker":"Tomasz","was":null}]}' }]);
  assert.deepEqual(await t.voices(), { text: '{"turns":[{"turn":7,"words":"Hallo Tomasz","speaker":"Tomasz","was":null}]}' });
  assert.equal(t.sent.length, 1);
  const { body } = t.sent[0]!;
  assert.deepEqual([body.model, body.tools, body.store, body.reasoning.effort], ['gpt-6.3-astra', [], false, 'low']);
  const sounds = body.input[0].content.filter((one: { type: string }) => one.type === 'input_audio');
  assert.equal(sounds.length, 2);
  assert.ok(sounds.every((one: { audio_url: string }) => Buffer.from(one.audio_url.split(',')[1]!, 'base64').subarray(0, 4).toString() === 'RIFF'));
  assert.doesNotMatch(JSON.stringify(t.lines), /Tomasz|Morgen|Stefan|token-secret|acct-9/);
  assert.match(JSON.stringify(t.lines), /speakers/);
});

test('whose turns these are: no plan login that hears is no question at all, a failing one gives way, and an ended call asks nobody else', async () => {
  for (const accounts of [[], [plan('a', { auth: 'api_key' })]]) {
    const t = rig(accounts);
    assert.equal(await t.voices(), 'none');
    assert.equal(t.sent.length, 0);
  }
  const next = rig([plan('a'), plan('b')], [{ status: 500 }, { text: '{}' }]);
  assert.deepEqual(await next.voices(), { text: '{}' });
  const bad = rig([plan('a')], [{ status: 500 }]);
  assert.equal(await bad.voices(), 'failed');
  const over = rig([plan('a'), plan('b')], [{ status: 500 }, {}]);
  assert.equal(await over.voices(AbortSignal.abort()), 'failed');
  assert.ok(over.sent.length <= 1);
});

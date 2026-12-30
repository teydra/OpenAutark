// The lean ChatGPT-plan call (engines/lean-codex.ts): the request holds our system text and our input and nothing of
// Codex's (no tool, no instructions of its own, nothing stored), pictures and documents go along, and every way it cannot
// answer ends in `undefined` so the caller asks the decisions model – never a paid call.
// Owns: nothing in production. Never reaches the network (scripted fetch) or reads a real login.

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { AnswerBlocked, hedged, LEAN_URL, leanCodex, leanDecides, leanLimits, leanModel, leanRead, leanRunner, type LeanServices } from '../../../src/runtime/engines/lean-codex.ts';
import { QUESTION_FILES } from '../../../src/runtime/media/question-files.ts';
import type { Account, ModelInfo } from '../../../src/shared/model/providers.ts';
import { tempDir } from '../store/helpers.ts';
import { createDecisionHub } from '../../../src/runtime/compose/decisions.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';

const TEMP = tempDir('wf-lean-');
after(() => TEMP.cleanup());
const NOW = 1_800_000_000_000;
/** A 1×1 PNG. */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWpUuQAAAABJRU5ErkJggg==', 'base64');
const picture = path.join(TEMP.dir, 'shot.png');
writeFileSync(picture, PNG);

const plan = (id: string, usedPercent: number | null = 10): Account => ({
  id, provider: 'codex', auth: 'cli', label: id, plan: 'pro', home: TEMP.dir, enabled: true, state: 'ok', priority: 0,
  ...(usedPercent === null ? {} : { limits: { windows: [{ name: 'weekly', windowMinutes: 10080, usedPercent, resetsAt: NOW + 1e8 }], readAt: NOW } }),
}) as Account;

const model = (name: string, tier: ModelInfo['tier'], smarts?: number): ModelInfo => ({
  id: `codex:${name}`, provider: 'codex', model: name, name, engine: 'codex', efforts: ['low', 'medium', 'high'], caps: {} as ModelInfo['caps'],
  tier, strengths: {}, available: true, accounts: [], ...(smarts === undefined ? {} : { smarts }),
});
const MODELS = [model('gpt-6-luna', 'small'), model('gpt-6.1-terra', 'strong'), model('gpt-6.2-sol', 'frontier')];

function services(accounts: Account[] = [plan('a')]) {
  const log: Array<{ level: string; msg: string; data?: Record<string, unknown> }> = [];
  const line = (level: string) => (msg: string, data?: Record<string, unknown>) => { log.push({ level, msg, data }); };
  const files: Record<string, { name: string; mime: string; text?: string; path?: string }> = {
    pic: { name: 'shot.png', mime: 'image/png', path: picture },
    doc: { name: 'plan.pdf', mime: 'application/pdf', text: `The forks plan. ${'x'.repeat(QUESTION_FILES.documentChars)}` },
    clip: { name: 'call.mp4', mime: 'video/mp4' },
  };
  const s = {
    accounts: { candidates: () => accounts, list: () => accounts, get: (id: string) => accounts.find((a) => a.id === id), updateLimits: () => {} },
    catalog: { list: () => MODELS },
    settings: { get: () => ({ routing: { allowPaidFallback: false } }) },
    clock: { now: () => NOW },
    files: { get: (id: string) => files[id] && { id, ...files[id] }, local: async (id: string) => files[id].path!, text: async (id: string, max: number) => files[id].text?.slice(0, max) },
    paths: {}, host: {}, engines: {},
    secrets: { redact: (text: string) => text.replaceAll('hunter2-secret', '[secret]') },
    log: { info: line('info'), warn: line('warn'), error: line('error'), debug: line('debug') },
  } as unknown as LeanServices;
  return { s, log };
}

const stream = (text: string) => [
  { type: 'response.output_text.delta', delta: text },
  { type: 'response.completed', response: { usage: { input_tokens: 58, output_tokens: 6, input_tokens_details: { cached_tokens: 2 } } } },
].map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join('');

function scripted(...answers: Array<{ status?: number; body?: string; headers?: Record<string, string> }>) {
  const calls: Array<{ url: string; headers: Record<string, string>; body: Record<string, any> }> = [];
  const fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) });
    const next = answers.shift() ?? {};
    return new Response(next.body ?? stream('a1'), { status: next.status ?? 200, headers: next.headers });
  }) as unknown as typeof globalThis.fetch;
  return { calls, deps: { fetch, readToken: () => ({ token: 'token-secret-1234', accountId: 'acct-9876' }), refresh: async () => true } };
}

const call = { system: 'You route one task.', input: 'Task: review the forks.', purpose: 'route' };

test('the request is our system text and our input: no tool, nothing stored, no session', async () => {
  const { s, log } = services();
  const { calls, deps } = scripted();
  const answer = await leanCodex(s, call, deps);
  assert.equal(answer?.text, 'a1');
  assert.equal(answer?.modelId, 'codex:gpt-6.1-terra'); // the strong tier by default
  assert.deepEqual(answer?.usage, { inputTokens: 58, cachedTokens: 2, outputTokens: 6 });
  assert.equal(calls[0].url, LEAN_URL);
  assert.deepEqual(calls[0].body, {
    model: 'gpt-6.1-terra', instructions: 'You route one task.',
    input: [{ type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Task: review the forks.' }] }],
    tools: [], store: false, stream: true, reasoning: { effort: 'low' },
  });
  assert.deepEqual(Object.keys(calls[0].headers).sort(), ['Accept', 'Authorization', 'Content-Type', 'chatgpt-account-id', 'originator']);
  assert.ok(!JSON.stringify(log).includes('token-secret') && !JSON.stringify(log).includes('forks'), 'no token and no content in the log');
});

test('pictures go as pictures, documents as their cut text, other files are named', async () => {
  const { s } = services();
  const { calls, deps } = scripted();
  await leanCodex(s, { ...call, tier: 'small', files: ['pic', 'doc', 'clip', 'gone'], schema: { type: 'object' } }, deps);
  const body = calls[0].body;
  assert.equal(body.model, 'gpt-6-luna');
  assert.equal(body.text.format.type, 'json_schema');
  const parts = body.input[0].content as Array<{ type: string; text?: string; image_url?: string }>;
  assert.deepEqual(parts.map((part) => part.type), ['input_text', 'input_text', 'input_text', 'input_image']);
  assert.ok(parts[1].text!.startsWith('Document "plan.pdf":\nThe forks plan.') && parts[1].text!.endsWith('(cut here)'));
  assert.ok(parts[1].text!.length < QUESTION_FILES.documentChars + 60);
  assert.match(parts[2].text!, /call\.mp4.*not readable here/);
  assert.equal(parts[3].image_url, `data:image/png;base64,${PNG.toString('base64')}`);
});

test('no answer, and no request, without a plan that has quota left or may be used for free', async () => {
  for (const accounts of [[], [plan('low', 85)], [plan('unread', null)], [{ ...plan('key'), auth: 'api_key' } as Account]]) {
    const { s } = services(accounts);
    const { calls, deps } = scripted();
    assert.equal(await leanCodex(s, call, deps), undefined);
    assert.equal(calls.length, 0);
  }
});

test('stored secrets are masked in everything that is sent', async () => {
  const { s } = services();
  const { calls, deps } = scripted();
  await leanCodex(s, { ...call, system: 'S hunter2-secret', input: 'I hunter2-secret' }, deps);
  assert.ok(!JSON.stringify(calls[0].body).includes('hunter2'));
});

test('a refused or broken request tries the next plan, then gives up; the decisions’ runner throws', async () => {
  const { s, log } = services([plan('a'), plan('b')]);
  const two = scripted({ status: 429, body: 'limit for token-secret-1234' }, {});
  assert.equal((await leanCodex(s, call, two.deps))?.text, 'a1');
  assert.equal(two.calls.length, 2);
  assert.ok(!JSON.stringify(log).includes('token-secret'));
  const none = scripted({ status: 403 }, { body: 'data: {"type":"response.failed"}\n\n' });
  assert.equal(await leanCodex(s, call, none.deps), undefined);
  const run = leanRunner(() => s, scripted({ status: 500 }, { status: 500 }).deps);
  await assert.rejects(run({ purpose: 'decision', system: 'S', prompt: 'P' }), /gave no answer/);
  const ran = await leanRunner(() => s, scripted().deps)({ purpose: 'decision', system: 'S', prompt: 'P' });
  assert.equal(ran.by, 'codex:gpt-6.1-terra');
  assert.equal(ran.effort, 'low');
});

test('a hanging request ends before the deadline of the decision, so the next way still has time', async () => {
  const { s } = services();
  const hang = ((_url: string, init: RequestInit) => new Promise((_resolve, reject) => init.signal!.addEventListener('abort', () => reject(init.signal!.reason)))) as unknown as typeof fetch;
  const run = leanRunner(() => s, { ...scripted().deps, fetch: hang });
  const alive = setTimeout(() => {}, 5_000); // AbortSignal.timeout alone keeps no process running
  try {
    const started = Date.now();
    await assert.rejects(run({ purpose: 'decision', system: 'S', prompt: 'P', deadlineMs: 500 }), /gave no answer/);
    assert.ok(Date.now() - started < 450, 'under the 500 ms of the request');
  } finally {
    clearTimeout(alive);
  }
});

test('a rejected login is refreshed once; the caller’s stop is not swallowed', async () => {
  const { s } = services();
  const again = scripted({ status: 401 }, {});
  assert.equal((await leanCodex(s, call, again.deps))?.text, 'a1');
  const twice = scripted({ status: 401 }, { status: 401 }, {});
  assert.equal(await leanCodex(s, call, twice.deps), undefined);
  assert.equal(twice.calls.length, 2);
  const stop = new AbortController();
  stop.abort();
  await assert.rejects(leanCodex(s, { ...call, signal: stop.signal }, scripted().deps));
});

/** The end of a stopped answer as the plan's endpoint sends it. */
const stopped = (blocked: boolean, code = 'invalid_response') => [
  { type: 'response.output_text.delta', delta: 'half an answer' },
  { type: 'response.metadata', metadata: { openai_chatgpt_moderation_metadata: { prompt: { one: { outputs: [{ is_blocked: false }] } }, generation: { two: { outputs: [{ is_blocked: blocked }] } } } } },
  { type: 'error', error: { message: 'Request blocked.', code } },
].map((event) => `data: ${JSON.stringify(event)}\n\n`).join('');

test('an answer a filter stopped says which one; the same code without a filter, or another code, is an ordinary failure', () => {
  assert.throws(() => leanRead(stopped(true)), (error) => error instanceof AnswerBlocked && error.filters.join() === 'generation.two' && !error.message.includes('half'));
  for (const stream of [stopped(false), stopped(true, 'server_error'), 'data: {"type":"error","error":{"code":"invalid_response"}}\n\n']) {
    assert.throws(() => leanRead(stream), (error) => !(error instanceof AnswerBlocked) && (error as Error).message === 'error');
  }
});

test('the stream must complete; the headers give the plan’s windows; a tier picks its model', () => {
  assert.throws(() => leanRead('data: {"type":"response.output_text.delta","delta":"half"}\n\n'), /ended early/);
  const headers = new Headers({ 'x-codex-primary-used-percent': '99', 'x-codex-primary-window-minutes': '10080', 'x-codex-primary-reset-at': '1800100000', 'x-codex-secondary-used-percent': '0', 'x-codex-secondary-window-minutes': '0' });
  const limits = leanLimits(headers, NOW)!;
  assert.deepEqual(limits.windows.map((w) => [w.windowMinutes, w.usedPercent, w.resetsAt]), [[10080, 99, 1_800_100_000_000]]);
  assert.equal(limits.partial, true);
  assert.equal(leanLimits(new Headers(), NOW), undefined);
  assert.equal(leanModel(MODELS, 'small')?.model, 'gpt-6-luna');
  assert.equal(leanModel([MODELS[0], MODELS[2]], 'strong')?.model, 'gpt-6.2-sol'); // one step away either way: the stronger one
  assert.equal(leanModel(MODELS, 'frontier')?.tier, 'frontier');
  assert.equal(leanModel(MODELS.filter((one) => one.tier !== 'frontier'), 'frontier')?.tier, 'strong');
});

test('leanDecides: only the allowed jobs, with a plan; on "auto" or the very model this way runs, never another pick', () => {
  const { s } = services();
  const pick = (decision?: string) => { (s as { settings: unknown }).settings = { get: () => ({ routing: { allowPaidFallback: false, ...(decision ? { decision } : {}) } }) }; };
  pick();
  assert.deepEqual([leanDecides(s, 'route'), leanDecides(s, 'call gate'), leanDecides(s, 'classify'), leanDecides(s, undefined), leanDecides(s, 'toString')], [true, true, false, false, false]);
  pick('codex:gpt-6-luna');
  assert.deepEqual([leanDecides(s, 'call gate'), leanDecides(s, 'route')], [true, false], 'Luna by name: the gate runs Luna, the router a strong model');
  assert.deepEqual([leanDecides(s, 'spoken check'), leanDecides(s, 'spoken')], [true, false], 'the words after "Hey Autark" are read by a strong model, the small questions around them by Luna');
  pick('codex:gpt-6.1-terra');
  assert.deepEqual([leanDecides(s, 'call gate'), leanDecides(s, 'route')], [false, true]);
  pick('claude:claude-haiku-5-5');
  assert.deepEqual([leanDecides(s, 'call gate'), leanDecides(s, 'route')], [false, false], 'another model the person picked stays theirs');
  pick();
  assert.equal(leanDecides(services([plan('low', 85)]).s, 'route'), false, 'no plan with quota left');
});

test('in the decision hub the plan answers the router’s pick with the task’s files; other purposes and a broken plan go on to the next way', async () => {
  writeFileSync(path.join(TEMP.dir, 'auth.json'), JSON.stringify({ auth_mode: 'chatgpt', tokens: { access_token: 'token-secret-1234', account_id: 'acct-9876' } }));
  const { s, log } = services();
  const hub = createDecisionHub(() => s as unknown as RuntimeServices);
  const bodies: Array<Record<string, any>> = [];
  let status = 200;
  const real = globalThis.fetch;
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    bodies.push(JSON.parse(String(init.body)));
    return new Response(stream(JSON.stringify({ choice: 'b', confidence: 0.9, reason: 'B – software is theirs.', second: { choice: 'a', reason: 'next' } })), { status });
  }) as typeof fetch;
  try {
    const ask = { question: 'Who?', type: 'choice' as const, options: ['a', 'b'], purpose: 'route' as const, instructions: 'I am the router.', explain: true as const, files: ['pic'] };
    const picked = await hub.decide(ask);
    assert.equal(picked.choice, 'b');
    assert.equal(picked.by, 'codex-lean:codex:gpt-6.1-terra');
    assert.equal(picked.reason, 'B – software is theirs.');
    assert.equal(picked.second?.choice, 'a');
    assert.match(bodies[0].instructions, /I am the router\./);
    assert.deepEqual(bodies[0].tools, []);
    assert.ok(bodies[0].input[0].content.some((part: { type: string }) => part.type === 'input_image'));
    await hub.decide({ question: 'Which?', type: 'choice', options: ['a'], purpose: 'classify' });
    assert.equal(bodies.length, 1, 'only the router’s picks take this way');
    status = 500;
    await hub.decide(ask);
    assert.ok(log.some((entry) => entry.msg === 'decision backend failed' && entry.data?.backend === 'codex-lean'), 'then the next way is tried');
  } finally {
    globalThis.fetch = real;
  }
});

test('a picture whose smaller copy is slow does not take the pick: the request still goes in time, with the picture as it is', async () => {
  const { s } = services();
  const bytes = Buffer.from('a phone screenshot');
  const id = 'c'.repeat(64);
  const shot = path.join(TEMP.dir, id);
  writeFileSync(shot, bytes);
  const ref = { id, name: 'screen.jpg', mime: 'image/jpeg', size: bytes.length, width: 746, height: 1600 };
  Object.assign(s as object, {
    files: { get: () => ref, local: async () => shot, path: () => shot },
    paths: { temp: path.join(TEMP.dir, 'slow') },
    // The live case scaled down (08.12.2026): the copy fails at its own job limit, after the plan's whole time is over.
    host: { media: { image: () => new Promise((_resolve, reject) => setTimeout(() => reject(new Error('Preparing the image took longer than 20 s.')), 1_800)) } },
  });
  const { calls, deps } = scripted();
  const run = leanRunner(() => s, deps);
  const answer = await run({ purpose: 'decision', system: 'S', prompt: 'P', files: [id], deadlineMs: 2_000 }); // the plan's share: 1.2 s
  assert.equal(answer.text, 'a1');
  const parts = calls[0].body.input[0].content as Array<{ type: string; image_url?: string }>;
  assert.equal(parts[1].image_url, `data:image/jpeg;base64,${bytes.toString('base64')}`);
});

// 09.12.2026: the call gate's Luna asks answered p99 3.6–4.0 s, about 1 % over its 4 s; a second request cuts that tail.
const hangs = (signal: AbortSignal) => new Promise<never>((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason)));

test('hedged: a silent first try is asked once more after the wait, the first answer wins and the other try is stopped', async () => {
  const tries: Array<{ signal: AbortSignal }> = [];
  const run = hedged(async (signal) => { tries.push({ signal }); return tries.length === 1 ? hangs(signal) : 'second'; }, 20, new AbortController().signal);
  assert.equal(await run, 'second');
  assert.equal(tries.length, 2);
  assert.equal(tries[0].signal.aborted, true, 'the slow try is stopped');
});

test('hedged: a quick answer sends one request only; a failure before the wait ends it; a failing slow try waits for the second', async () => {
  let count = 0;
  assert.equal(await hedged(async () => { count++; return 'fast'; }, 50, new AbortController().signal), 'fast');
  await new Promise((resolve) => setTimeout(resolve, 80));
  assert.equal(count, 1, 'no second request after the answer');
  count = 0;
  await assert.rejects(hedged(async () => { count++; throw new Error('HTTP 500'); }, 10_000, new AbortController().signal), /HTTP 500/);
  assert.equal(count, 1, 'a refusal is no slow tail: no second request, the caller goes to its next way');
  count = 0;
  assert.equal(await hedged(async (signal) => { count++; if (count === 1) { await new Promise((resolve) => setTimeout(resolve, 40)); throw new Error('late failure'); } void signal; return 'second'; }, 10, new AbortController().signal), 'second');
});

test('hedged: the caller’s stop ends it at once and stops every request', async () => {
  const stop = new AbortController();
  const signals: AbortSignal[] = [];
  const run = hedged((signal) => { signals.push(signal); return hangs(signal); }, 10, stop.signal);
  await new Promise((resolve) => setTimeout(resolve, 40));
  stop.abort(new Error('call ended'));
  await assert.rejects(run, /call ended/);
  assert.deepEqual(signals.map((signal) => signal.aborted), [true, true]);
});

test('a lean call with hedgeMs: the first request hangs in the slow tail, the second answers within the limit (main: no answer)', async () => {
  const { s } = services();
  let requests = 0;
  const fetch = ((_url: string, init: RequestInit) => (++requests === 1 ? hangs(init.signal!) : Promise.resolve(new Response(stream('quick'), { status: 200 })))) as unknown as typeof globalThis.fetch;
  const deps = { ...scripted().deps, fetch };
  const answer = await leanCodex(s, { ...call, tier: 'small', timeoutMs: 1_000, hedgeMs: 20 }, deps);
  assert.equal(answer?.text, 'quick');
  assert.equal(requests, 2);
  requests = 0;
  assert.equal(await leanCodex(s, { ...call, tier: 'small', timeoutMs: 100 }, deps), undefined, 'without the second request the slow one runs out of time');
});

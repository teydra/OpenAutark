// 3.4.63 – asking another AI (tools/builtin/models-ask.ts) over the real catalog and router: a family word ("grok",
// "gemini") names that family's best model through the one lookup (routing/pins.ts modelMatches) and nothing when the
// catalog has none; only one neutral system line and the question go out – never files, the agent's prompt, memory or
// profile. #570 review guards: `files` is refused before anything is routed; exactly the named model answers (a route to
// another model or provider sends nothing, the turn runs exactModel, a failed turn is not tried elsewhere); with paid use
// off a pay-per-use key is refused before dispatch; a paid turn – answered, blank or failed after billing – is booked
// through agents/turn-cost.ts, and one without reported usage (a 0-token record too) or without a price is flagged unknown,
// never booked as 0; a refusal the engine marks not sent is not billed.
// Owns: these assertions only. Never: real engines, network or the person's files.

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { account, agent, setup } from './harness.ts';
import { Priors } from '../../../src/runtime/models/priors.ts';
import { asListed, modelMatches, resolvePin } from '../../../src/runtime/routing/pins.ts';
import { catalogModel } from '../../../src/runtime/agents/next-route.ts';
import { modelTools } from '../../../src/runtime/tools/builtin/models.ts';
import { ASK_SYSTEM, NO_FILES } from '../../../src/runtime/tools/builtin/models-ask.ts';
import type { EngineTurnInput, EngineTurnResult } from '../../../src/runtime/engines/types.ts';
import type { ToolContext, ToolOutput } from '../../../src/runtime/tools/types.ts';
import type { Agent } from '../../../src/shared/model/org.ts';
import { tempDir } from '../store/helpers.ts';

const TEMP = tempDir('wf-ask-');
after(() => TEMP.cleanup());

const PRIORS = Priors.parse({
  version: 'test', categories: {},
  models: [
    { match: 'x-ai/grok-4.2*', name: 'Grok 4.2', tier: 'frontier', relCost: 0.5, caps: { vision: true, tools: true }, strengths: { chat: 0.6 } },
    { match: 'x-ai/grok-3-mini*', name: 'Grok 3 Mini', tier: 'small', relCost: 0.05, caps: { tools: true }, strengths: { chat: 0.3 } },
    { match: 'google/gemini-3.8-flash*', name: 'Gemini 3.8 Flash', tier: 'strong', relCost: 0.1, caps: { vision: true, tools: true }, strengths: { chat: 0.5 } },
    { match: 'gpt-6-luna*', name: 'GPT-6 Luna', tier: 'small', relCost: 0.03, caps: { tools: true }, strengths: { chat: 0.4 } },
  ],
});

const ask = modelTools.find((tool) => tool.name === 'models.ask')!;
/** What only the agent's own prompt holds: none of it may reach the other AI. */
const PRIVATE = 'PRIVATE-PROFILE-NOTE-7f3a';

/** A catalog with OpenRouter (a pay-per-use key: Grok, Gemini) and a Codex plan (Luna); every engine turn is recorded. */
async function harness(options: { paid?: boolean; openrouter?: string[] } = {}) {
  const h = setup({ priors: PRIORS });
  h.accounts.upsert(account('acc_openrouter', 'openrouter'), false);
  h.accounts.upsert(account('acc_codex', 'codex', { limits: { readAt: 0, windows: [{ name: 'week', windowMinutes: 10080, usedPercent: 10 }] } }), false);
  h.engine('compatible').lists.set('openrouter', (options.openrouter ?? ['x-ai/grok-4.2', 'x-ai/grok-3-mini', 'google/gemini-3.8-flash']).map((model) => ({ model, name: model, efforts: ['none'] })));
  h.engine('codex').lists.set('codex', [{ model: 'gpt-6-luna', name: 'GPT-6 Luna', efforts: ['low', 'medium'] }]);
  h.settings.update({ routing: { allowPaidFallback: options.paid ?? true } } as never);
  await h.catalog.refresh({ force: true });
  const runs: EngineTurnInput[] = [];
  let answer: EngineTurnResult = { text: 'Here is my view.', stop: 'done', usage: { inputTokens: 1000, outputTokens: 200, costUsd: 0.0123 } };
  for (const id of ['compatible', 'codex'] as const) {
    Object.assign(h.engine(id), { run: async (input: EngineTurnInput) => { runs.push(input); return answer; } });
  }
  const spent: Array<{ agentId: string; amount: number; ref: string }> = [];
  const warned: string[] = [];
  Object.assign(h.services, {
    paths: { temp: TEMP.dir, workspace: TEMP.dir },
    spend: { record: (entry: { agentId: string; amount: number; ref: string }) => { spent.push(entry); } },
    log: { ...h.services.log, warn: (message: string) => { warned.push(message); } },
  });
  const who: Agent = agent('ag_asker', { role: PRIVATE });
  h.agents.set(who.id, who);
  const ctx: ToolContext = { agent: who, runId: 'run_ask', mode: 'general', services: h.services, signal: new AbortController().signal, status: () => {} };
  const answers = (next: EngineTurnResult) => { answer = next; };
  return { h, runs, spent, warned, ctx, answers, run: (args: Record<string, unknown>, context: ToolContext = ctx) => ask.run(args, context) };
}

const textOf = (out: ToolOutput) => out.content.map((part) => ('text' in part ? part.text : '')).join('\n');

test('"grok" and "gemini" name the best model of that family; no such family in the catalog names nothing', async () => {
  const { h } = await harness();
  const models = h.catalog.list();
  assert.equal(resolvePin(models, 'grok', asListed)?.id, 'openrouter:x-ai/grok-4.2', 'the stronger Grok first');
  assert.equal(resolvePin(models, 'Grok', asListed)?.id, 'openrouter:x-ai/grok-4.2');
  assert.equal(resolvePin(models, 'gemini', asListed)?.id, 'openrouter:google/gemini-3.8-flash');
  assert.deepEqual(modelMatches(models, 'grok', asListed).map((model) => model.id), ['openrouter:x-ai/grok-4.2', 'openrouter:x-ai/grok-3-mini']);
  assert.equal(resolvePin(models, 'gpt-9', asListed), undefined, 'a name with a version stays a missing name');
  // 0.3.51 check ("haiku" was unknown): a line's own word names it when no maker or family is called that
  assert.equal(resolvePin(models, 'flash', asListed)?.id, 'openrouter:google/gemini-3.8-flash');
  assert.equal(resolvePin(models, 'Luna', asListed)?.id, modelMatches(models, 'gpt-6-luna', asListed)[0]?.id);
  const found = catalogModel(h.catalog, 'gemini', asListed); // model.set, a split's part and models.ask read the same lookup
  assert.equal(typeof found === 'string' ? found : found.id, 'openrouter:google/gemini-3.8-flash');

  const none = await harness({ openrouter: ['google/gemini-3.8-flash'] });
  assert.equal(resolvePin(none.h.catalog.list(), 'grok', asListed), undefined);
  assert.match(String(catalogModel(none.h.catalog, 'grok', asListed)), /^Unknown model "grok"/);
});

test('models.ask: only a neutral system line and the question reach the other AI; the answer names it', async () => {
  const { runs, run } = await harness();
  const out = await run({ model: 'grok', question: 'What is new on X about solar panels today?' });
  assert.equal(out.isError, undefined, textOf(out));
  const answer = JSON.parse(textOf(out));
  assert.equal(answer.answer, 'Here is my view.');
  assert.equal(answer.model, 'Grok 4.2');
  assert.equal(runs.length, 1);
  const sent = runs[0];
  assert.equal(sent.model, 'x-ai/grok-4.2');
  assert.deepEqual(sent.system, { stable: ASK_SYSTEM, volatile: '' });
  assert.deepEqual(sent.tools, []);
  assert.deepEqual(sent.input, [{ type: 'text', text: 'Question: What is new on X about solar panels today?' }]);
  assert.equal(sent.exactModel, true, 'the engine is asked for this model only');
  assert.ok(!JSON.stringify(sent).includes(PRIVATE), 'nothing of the agent\'s own prompt or profile goes out');
});

test('models.ask: files are refused before anything is routed or sent – no file, picture, recording or video leaves the PC', async () => {
  const { h, runs, run } = await harness();
  let routed = 0;
  const route = h.services.router.route.bind(h.services.router);
  Object.assign(h.services.router, { route: (...args: Parameters<typeof route>) => { routed++; return route(...args); } });
  for (const files of [['C:/clips/talk.mp4'], ['chart.png', 'song.mp3'], []]) {
    const out = await run({ model: 'gemini', question: 'What do you see?', files });
    assert.equal(out.isError, true);
    assert.equal(textOf(out), NO_FILES);
  }
  assert.equal(routed, 0);
  assert.equal(runs.length, 0);
  assert.equal((ask.inputSchema as { properties: Record<string, unknown> }).properties.files, undefined, 'the schema offers no files');
});

test('models.ask: a model the router will not run is answered with the router\'s reason, and nothing is sent', async () => {
  const { h, runs, ctx, run } = await harness();
  const small = { ...ctx, agent: { ...ctx.agent, modelPolicy: { ceilingTier: 'small' as const } } };
  h.agents.set(small.agent.id, small.agent);
  const out = await run({ model: 'grok', question: 'Hello?' }, small);
  assert.equal(out.isError, true);
  assert.match(textOf(out), /^Asked for Grok 4\.2 – outside the model policy\. Nothing was sent\.$/);
  assert.equal(runs.length, 0);
});

test('models.ask: with paid use off a pay-per-use key is refused before dispatch; with it on the turn is booked and named', async () => {
  const off = await harness({ paid: false });
  const refused = await off.run({ model: 'grok', question: 'Hello?' });
  assert.equal(refused.isError, true);
  assert.match(textOf(refused), /^Asked for Grok 4\.2 – .*paid use is off/);
  assert.equal(off.runs.length, 0);
  assert.deepEqual(off.spent, []);
  const plan = await off.run({ model: 'GPT-6 Luna', question: 'Hello?' }); // a plan still answers
  assert.equal(plan.isError, undefined, textOf(plan));
  assert.equal(off.runs.length, 1);
  assert.equal(JSON.parse(textOf(plan)).costUsd, undefined);

  const on = await harness({ paid: true });
  const paid = JSON.parse(textOf(await on.run({ model: 'grok', question: 'Hello?' })));
  assert.equal(paid.costUsd, 0.0123, 'the provider\'s own price');
  assert.match(paid.paid, /pay-per-use account of openrouter/);
  assert.deepEqual(on.spent.map((entry) => [entry.agentId, entry.amount]), [['ag_asker', 0.0123]]);
});

test('models.ask: no fallback – a route to another model or provider sends nothing; a failed turn is not tried elsewhere', async () => {
  const { h, runs, run } = await harness();
  const luna = await h.services.router.route({ agent: agent('ag_other'), mode: { id: 'general' } as never, boundary: true,
    previous: { modelId: 'codex:gpt-6-luna', effort: 'low', explicit: true, asked: 'model' } });
  assert.equal(luna.modelId, 'codex:gpt-6-luna');
  Object.assign(h.services.router, { route: async () => ({ ...luna, reason: 'asked for Grok 4.2 – it cannot run now · fell back' }) });
  const other = await run({ model: 'grok', question: 'Hello?' });
  assert.equal(textOf(other), 'Asked for Grok 4.2 – it cannot run now. Nothing was sent.');
  assert.equal(runs.length, 0, 'the plan model of another provider was not asked in its place');

  const fresh = await harness();
  fresh.answers({ text: '', stop: 'error', error: { code: 'unavailable', message: 'The provider is down.' } as never });
  const failed = await fresh.run({ model: 'grok', question: 'Hello?' });
  assert.equal(failed.isError, true);
  assert.match(textOf(failed), /^Grok 4.2: The provider is down\./);
  assert.equal(fresh.runs.length, 1, 'one attempt on the named model, no failover');
  assert.equal(fresh.runs[0].model, 'x-ai/grok-4.2');
});

test('models.ask: a billed blank answer and a billed failure are booked; a failure without usage is unknown, never 0', async () => {
  const blank = await harness();
  blank.answers({ text: '  ', stop: 'done', usage: { inputTokens: 1000, outputTokens: 0, costUsd: 0.004 } });
  const empty = await blank.run({ model: 'grok', question: 'Hello?' });
  assert.equal(empty.isError, true);
  assert.match(textOf(empty), /gave no answer\..* The provider charged about \$0\.0040\.$/);
  assert.deepEqual(blank.spent.map((entry) => [entry.agentId, entry.amount, entry.ref]), [['ag_asker', 0.004, 'models:ask:run_ask:openrouter:x-ai/grok-4.2']]);

  const cut = await harness();
  const get = cut.h.services.catalog.get.bind(cut.h.services.catalog); // the daily list's price for Grok 4.2
  Object.assign(cut.h.services.catalog, { get: (...args: Parameters<typeof get>) => {
    const model = get(...args);
    return model?.id === 'openrouter:x-ai/grok-4.2' ? { ...model, price: { inputPerM: 3, outputPerM: 15, source: 'feed' as const } } : model;
  } });
  cut.answers({ text: 'Half an ans', stop: 'error', error: { code: 'internal', message: 'The answer was cut off.' } as never, usage: { inputTokens: 1000, outputTokens: 200 } });
  const billed = await cut.run({ model: 'grok', question: 'Hello?' });
  assert.equal(billed.isError, true);
  assert.deepEqual(cut.spent.map((entry) => entry.amount), [0.006], 'priced from the list price (1000 in x $3/M + 200 out x $15/M)');
  assert.match(textOf(billed), /^Grok 4.2: The answer was cut off\. The provider charged about \$0\.0060\.$/);

  const silent = await harness();
  silent.answers({ text: '', stop: 'error', error: { code: 'internal', message: 'The connection broke.' } as never });
  const unknown = await silent.run({ model: 'grok', question: 'Hello?' });
  assert.match(textOf(unknown), /^Grok 4.2: The connection broke\. The provider reported no usage or no price, so what it charged is unknown \(not booked\)\.$/);
  assert.deepEqual(silent.spent, [], 'no 0 entry');
  assert.deepEqual(silent.warned, ['models.ask usage unknown']);

  const plan = await harness({ paid: false }); // a plan's failure costs nothing extra: neither booked nor flagged
  plan.answers({ text: '', stop: 'error', error: { code: 'internal', message: 'The connection broke.' } as never });
  assert.equal(textOf(await plan.run({ model: 'GPT-6 Luna', question: 'Hello?' })), 'GPT-6 Luna: The connection broke.');
  assert.deepEqual([plan.spent, plan.warned], [[], []]);
});

test('models.ask: a 0-token usage record is no usage – a failure and an answer from an HTTP engine that reported nothing are unknown, never 0', async () => {
  const cut = await harness();
  cut.answers({ text: '', stop: 'error', error: { code: 'unavailable', message: 'The connection to the model was lost. Retry later.' } as never, usage: { inputTokens: 0, outputTokens: 0 } });
  const lost = await cut.run({ model: 'grok', question: 'Hello?' });
  assert.equal(lost.isError, true);
  assert.equal(textOf(lost), 'Grok 4.2: The connection to the model was lost. Retry later. The provider reported no usage or no price, so what it charged is unknown (not booked).');
  assert.deepEqual([cut.spent, cut.warned], [[], ['models.ask usage unknown']]);

  const silent = await harness();
  silent.answers({ text: 'An answer.', stop: 'done', usage: { inputTokens: 0, outputTokens: 0 } });
  const answer = JSON.parse(textOf(await silent.run({ model: 'grok', question: 'Hello?' })));
  assert.equal(answer.answer, 'An answer.');
  assert.equal(answer.costUsd, undefined, 'not free');
  assert.match(answer.paid, /unknown \(not booked\)/);
  assert.deepEqual([silent.spent, silent.warned], [[], ['models.ask usage unknown']]);

  const priced = await harness(); // a price alone counts as reported
  priced.answers({ text: 'An answer.', stop: 'done', usage: { inputTokens: 0, outputTokens: 0, costUsd: 0.002 } });
  assert.equal(JSON.parse(textOf(await priced.run({ model: 'grok', question: 'Hello?' }))).costUsd, 0.002);
  assert.deepEqual(priced.spent.map((entry) => entry.amount), [0.002]);
});

test('models.ask: a paid answer or failure with tokens but no price is unknown, not booked as free', async () => {
  const answered = await harness();
  answered.answers({ text: 'An answer.', stop: 'done', usage: { inputTokens: 1000, outputTokens: 200 } }); // no provider price, no list price
  const out = await answered.run({ model: 'grok', question: 'Hello?' });
  const answer = JSON.parse(textOf(out));
  assert.equal(answer.costUsd, undefined);
  assert.match(answer.paid, /unknown \(not booked\)/);
  assert.deepEqual([answered.spent, answered.warned], [[], ['models.ask turn unpriced']]);

  const failed = await harness();
  failed.answers({ text: '', stop: 'error', error: { code: 'internal', message: 'The answer was cut off.' } as never, usage: { inputTokens: 1000, outputTokens: 200 } });
  assert.match(textOf(await failed.run({ model: 'grok', question: 'Hello?' })), /^Grok 4.2: The answer was cut off\. The provider reported no usage or no price, so what it charged is unknown/);
  assert.deepEqual([failed.spent, failed.warned], [[], ['models.ask turn unpriced']]);
});

test('models.ask: a refusal the engine marks not sent (ACP did not confirm the model) is not billed – no unknown, no booking', async () => {
  const { answers, run, spent, warned } = await harness();
  answers({ text: '', stop: 'error', error: { code: 'unavailable', message: 'Gemini CLI did not confirm the model x-ai/grok-4.2. Nothing was sent.', details: { sent: false } } as never });
  const out = await run({ model: 'grok', question: 'Hello?' });
  assert.equal(out.isError, true);
  assert.equal(textOf(out), 'Grok 4.2: Gemini CLI did not confirm the model x-ai/grok-4.2. Nothing was sent.');
  assert.deepEqual([spent, warned], [[], []]);
});

test('models.ask: billed – an HTTP refusal before generation is false, reported usage wins over sent:false, a broken stream stays unknown', async () => {
  const refused = await harness();
  refused.answers({ text: '', stop: 'error', error: { code: 'unavailable', message: 'The provider did not accept this API key.', details: { keyRefused: true, sent: false } } as never });
  assert.equal(textOf(await refused.run({ model: 'grok', question: 'Hello?' })), 'Grok 4.2: The provider did not accept this API key.');
  assert.deepEqual([refused.spent, refused.warned], [[], []], 'nothing billed, nothing unknown');

  const billed = await harness(); // the provider reported usage: it was billed, whatever else the engine marked
  billed.answers({ text: '', stop: 'error', error: { code: 'internal', message: 'The answer was cut off.', details: { sent: false } } as never, usage: { inputTokens: 1000, outputTokens: 200, costUsd: 0.006 } });
  assert.match(textOf(await billed.run({ model: 'grok', question: 'Hello?' })), /The provider charged about \$0\.0060\.$/);
  assert.deepEqual(billed.spent.map((entry) => entry.amount), [0.006]);

  const broken = await harness(); // a stream that started and broke: no marker, no usage – maybe billed
  broken.answers({ text: '', stop: 'error', error: { code: 'unavailable', message: 'The connection to the model was lost. Retry later.' } as never });
  assert.match(textOf(await broken.run({ model: 'grok', question: 'Hello?' })), /charged is unknown \(not booked\)\.$/);
  assert.deepEqual([broken.spent, broken.warned], [[], ['models.ask usage unknown']]);
});

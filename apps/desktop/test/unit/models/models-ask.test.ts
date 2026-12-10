// 3.4.63 – asking another AI (tools/builtin/models-ask.ts) over the real catalog and router: a family word ("grok",
// "gemini") names that family's best model through the one lookup (routing/pins.ts modelMatches) and nothing when the
// catalog has none; a model the router would not run is answered with the router's own reason and nothing is sent; with
// paid use off a pay-per-use key is refused before dispatch; images and recordings reach the engine as image and audio
// parts; only one neutral system line, the files and the question go out – never the agent's prompt, memory or profile;
// a paid turn is booked and named.
// Owns: these assertions only. Never: real engines, network or the person's files.

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { account, agent, setup } from './harness.ts';
import { Priors } from '../../../src/runtime/models/priors.ts';
import { asListed, modelMatches, resolvePin } from '../../../src/runtime/routing/pins.ts';
import { catalogModel } from '../../../src/runtime/agents/next-route.ts';
import { modelTools } from '../../../src/runtime/tools/builtin/models.ts';
import { ASK_SYSTEM } from '../../../src/runtime/tools/builtin/models-ask.ts';
import type { EngineTurnInput } from '../../../src/runtime/engines/types.ts';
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
  for (const id of ['compatible', 'codex'] as const) {
    Object.assign(h.engine(id), { run: async (input: EngineTurnInput) => { runs.push(input); return { text: 'Here is my view.', stop: 'done', usage: { inputTokens: 1000, outputTokens: 200, costUsd: 0.0123 } }; } });
  }
  const spent: Array<{ agentId: string; amount: number; ref: string }> = [];
  const stored = new Map<string, { path: string; name: string; mime: string }>();
  const MIME: Record<string, string> = { '.png': 'image/png', '.mp3': 'audio/mpeg', '.txt': 'text/plain' };
  Object.assign(h.services, {
    paths: { temp: TEMP.dir, workspace: TEMP.dir },
    spend: { record: (entry: { agentId: string; amount: number; ref: string }) => { spent.push(entry); } },
    files: {
      putPath: async (file: string) => {
        const id = createHash('sha256').update(file).digest('hex');
        const ref = { id, name: path.basename(file), mime: MIME[path.extname(file)] ?? 'application/octet-stream', size: 1, createdAt: 0 };
        stored.set(id, { path: file, name: ref.name, mime: ref.mime });
        h.db.run('INSERT OR IGNORE INTO files (id, name, mime, size, created_at) VALUES (?, ?, ?, ?, ?)', [id, ref.name, ref.mime, 1, 0]); // as FileStore.putPath
        return ref;
      },
      local: async (id: string) => stored.get(id)!.path,
      text: async (id: string) => `text of ${stored.get(id)!.name}`,
    },
  });
  const who: Agent = agent('ag_asker', { role: PRIVATE });
  h.agents.set(who.id, who);
  const ctx: ToolContext = { agent: who, runId: 'run_ask', mode: 'general', services: h.services, signal: new AbortController().signal, status: () => {} };
  return { h, runs, spent, ctx, run: (args: Record<string, unknown>, context: ToolContext = ctx) => ask.run(args, context) };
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
  const found = catalogModel(h.catalog, 'gemini', asListed); // model.set, a split's part and models.ask read the same lookup
  assert.equal(typeof found === 'string' ? found : found.id, 'openrouter:google/gemini-3.8-flash');

  const none = await harness({ openrouter: ['google/gemini-3.8-flash'] });
  assert.equal(resolvePin(none.h.catalog.list(), 'grok', asListed), undefined);
  assert.match(String(catalogModel(none.h.catalog, 'grok', asListed)), /^Unknown model "grok"/);
});

test('models.ask: only a neutral system line, the files and the question reach the other AI; the answer names it', async () => {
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
  assert.ok(!JSON.stringify(sent).includes(PRIVATE), 'nothing of the agent\'s own prompt or profile goes out');
});

test('models.ask: images and recordings reach the engine as image and audio parts; the output says which AI got them', async () => {
  const { runs, run } = await harness();
  const image = path.join(TEMP.dir, 'chart.png');
  const song = path.join(TEMP.dir, 'song.mp3');
  const notes = path.join(TEMP.dir, 'notes.txt');
  for (const file of [image, song, notes]) writeFileSync(file, 'x');
  const out = await run({ model: 'gemini', question: 'What do you see and hear?', files: [image, song, notes] });
  assert.equal(out.isError, undefined, textOf(out));
  const input = runs[0].input;
  assert.deepEqual(input.find((item) => item.type === 'image'), { type: 'image', path: image, mime: 'image/png' });
  assert.deepEqual(input.find((item) => item.type === 'audio'), { type: 'audio', path: song, name: 'song.mp3', mime: 'audio/mpeg' });
  assert.deepEqual(input.find((item) => item.type === 'file'), { type: 'file', path: notes, name: 'notes.txt', mime: 'text/plain', text: 'text of notes.txt' });
  assert.deepEqual(input.at(-1), { type: 'text', text: 'Question: What do you see and hear?' });
  assert.match(JSON.parse(textOf(out)).filesSentTo, /^chart\.png, song\.mp3, notes\.txt went to Gemini 3\.8 Flash/);

  const deaf = await run({ model: 'openrouter:x-ai/grok-3-mini', question: 'What plays?', files: [song] });
  assert.equal(deaf.isError, true);
  assert.match(textOf(deaf), /cannot hear recordings/);
  assert.equal(runs.length, 1, 'nothing sent to a model that cannot hear it');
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

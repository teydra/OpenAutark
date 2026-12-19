// Structured runner routing (compaction, LLM decisions, verify) over the real router: the
// cheap/strong band first, the cheapest usable model of any tier when nothing in it is usable.
// Helper turns work in <temp>/helper (made again when it is gone), never at the temp root.

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { account, setup } from '../models/harness.ts';
import { tempDir } from '../store/helpers.ts';
import { HELPER_DIR, createEngineRunner, type EngineRunnerDeps } from '../../../src/runtime/decision/engine-runner.ts';
import { createDecisionHub } from '../../../src/runtime/compose/decisions.ts';
import { encodePng } from '../../../src/runtime/computer/png.ts';
import type { EngineRegistry, RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { EngineModel, EngineTurnInput, TurnInputItem } from '../../../src/runtime/engines/types.ts';

const OPUS: EngineModel = { model: 'claude-opus-5-5', name: 'Claude Opus 5.5', efforts: ['low', 'medium', 'high'] };
const HAIKU: EngineModel = { model: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', efforts: ['low', 'medium', 'high'] };
const SOL: EngineModel = { model: 'gpt-6.1-sol', name: 'GPT-6.1 Sol', efforts: ['low', 'medium', 'high'] };
const ASTRA: EngineModel = { model: 'gpt-6-astra', name: 'GPT-6 Astra', efforts: ['low', 'medium', 'high'] };
const TEMP = tempDir('wf-helper-');
after(() => TEMP.cleanup());

type Answer = { text: string; stop: string; structured?: unknown; error?: { code: string; message: string } };
const DONE: Answer = { text: '{"ok":true}', stop: 'done', structured: { ok: true } };
async function runnerWith(lists: { claude?: EngineModel[]; codex?: EngineModel[] }, more: { files?: EngineRunnerDeps['questionFiles']; answer?: (input: EngineTurnInput) => Answer } = {}) {
  const h = setup();
  for (const provider of ['claude', 'codex'] as const) {
    const models = lists[provider];
    if (!models) continue;
    h.accounts.upsert(account(`acc_${provider}`, provider), false);
    h.engine(provider).lists.set(provider, models);
  }
  await h.catalog.refresh({ force: true });
  const runs: EngineTurnInput[] = [];
  const engines = {
    get: () => ({ run: async (input: EngineTurnInput) => { runs.push(input); return more.answer?.(input) ?? DONE; } }),
  } as unknown as EngineRegistry;
  const runner = createEngineRunner({ engines, router: h.router, accounts: h.accounts, settings: h.settings, catalog: h.catalog, paths: { temp: TEMP.dir }, clock: h.clock, ...(more.files ? { questionFiles: more.files } : {}) });
  return { h, runner, runs };
}

test('only frontier models connected: helper calls run on one of them instead of failing', async () => {
  const { runner, runs } = await runnerWith({ claude: [OPUS] });
  const out = await runner({ purpose: 'compact', system: 'Summarize.', prompt: 'Old lines …' });
  assert.equal(out.by, 'claude:claude-opus-5-5');
  assert.equal(runs.length, 1);
  assert.equal(runs[0].model, 'claude-opus-5-5');

  const structured = await runner({ purpose: 'decision', system: 'Decide.', prompt: 'Which?', schema: { type: 'object' } });
  assert.deepEqual(structured.structured, { ok: true });
});

test('outside the band the economy ranking still applies: the cheaper frontier model wins', async () => {
  const { runner } = await runnerWith({ codex: [ASTRA, SOL] });
  const out = await runner({ purpose: 'verify', system: 'Check.', prompt: 'Done?' });
  assert.equal(out.by, 'codex:gpt-6.1-sol'); // relCost 0.3 vs 1, neutral priors for cheap work
});

test('a cheap model inside the band still wins over frontier models', async () => {
  const { runner } = await runnerWith({ claude: [OPUS, HAIKU] });
  const out = await runner({ purpose: 'verify', system: 'Check.', prompt: 'Done?' });
  assert.equal(out.by, 'claude:claude-haiku-5-5');
});

test('no model at all: the router error reaches the caller', async () => {
  const { runner, runs } = await runnerWith({});
  await assert.rejects(runner({ purpose: 'compact', system: 'S', prompt: 'P' }), /No model is connected/);
  assert.equal(runs.length, 0);
});

test('helper turns work in a folder of their own below temp, made again when the scratch folder lost it', async () => {
  const { runner, runs } = await runnerWith({ claude: [HAIKU] });
  const helper = path.join(TEMP.dir, HELPER_DIR);
  rmSync(helper, { recursive: true, force: true });
  await runner({ purpose: 'compact', system: 'Summarize.', prompt: 'Old lines …' });
  assert.equal(runs[0].cwd, helper, 'never the temp root, where uploads and the CLI status probes live');
  assert.ok(statSync(helper).isDirectory(), 'made before the engine starts');
  rmSync(helper, { recursive: true, force: true });
  await runner({ purpose: 'verify', system: 'Check.', prompt: 'Done?' });
  assert.equal(runs[1].cwd, helper);
  assert.ok(existsSync(helper), 'made again');
  assert.deepEqual([runs[1].tools, runs[1].mcp], [[], undefined], 'still tool-less and without the MCP hub');
});

test('audit 23.10.: a helper call on a used-up or unreachable account goes once to another account; a model error does not', async () => {
  const h = setup();
  h.accounts.upsert(account('acc_claude', 'claude'), false);
  h.accounts.upsert(account('acc_codex', 'codex'), false);
  h.engine('claude').lists.set('claude', [HAIKU]);
  h.engine('codex').lists.set('codex', [SOL]);
  await h.catalog.refresh({ force: true });
  const runs: EngineTurnInput[] = [];
  let fail: Record<string, unknown> | undefined = { stop: 'limit', error: { code: 'rate_limited', message: 'The usage limit of this account was reached.' } };
  const engines = {
    get: () => ({ run: async (input: EngineTurnInput) => {
      runs.push(input);
      if (runs.length === 1 && fail) return { text: '', ...fail };
      return { text: 'ok', stop: 'done' };
    } }),
  } as unknown as EngineRegistry;
  const runner = createEngineRunner({ engines, router: h.router, accounts: h.accounts, settings: h.settings, catalog: h.catalog, paths: { temp: TEMP.dir }, clock: h.clock });
  const out = await runner({ purpose: 'compact', system: 'Summarize.', prompt: 'Old lines …' });
  assert.equal(runs.length, 2, 'one retry');
  assert.notEqual(runs[1].account.id, runs[0].account.id, 'on the other account');
  assert.equal(out.text, 'ok');

  runs.length = 0;
  fail = { stop: 'error', error: { code: 'internal', message: 'The model could not complete this turn.' } };
  await assert.rejects(runner({ purpose: 'compact', system: 'S', prompt: 'P' }), /could not complete/);
  assert.equal(runs.length, 1, 'a model failure is not retried elsewhere');
});

// ------------------------------------------------------------------ 19.12.2026: the files a question is about

const ASKED: TurnInputItem = { type: 'text', text: 'Who?' };
const DOCUMENT: TurnInputItem = { type: 'text', text: 'Document "plan.pdf":\nThe plan.' };
const PICTURE: TurnInputItem = { type: 'image', path: '/blobs/shot.png', mime: 'image/png' };
const NAMED: TurnInputItem = { type: 'text', text: '(Picture "shot.png" is attached, I cannot see pictures.)' };
const WHO = { purpose: 'decision', system: 'S', prompt: 'Who?' };

test('a call’s files go with its question: as pictures to a model that sees them, by name to one that does not', async () => {
  const asked: unknown[] = [];
  const files: EngineRunnerDeps['questionFiles'] = async (ids, totalMs, sees) => { asked.push([ids, totalMs, sees]); return sees ? [DOCUMENT, PICTURE] : [NAMED, DOCUMENT]; };
  const seeing = await runnerWith({ claude: [HAIKU] }, { files });
  await seeing.runner({ ...WHO, files: ['doc', 'pic'], deadlineMs: 12_000 });
  assert.deepEqual(seeing.runs.map((run) => run.input), [[ASKED, DOCUMENT, PICTURE]]);
  const blind = await runnerWith({ codex: [ASTRA] }, { files });
  await blind.runner({ ...WHO, files: ['doc', 'pic'], deadlineMs: 12_000 });
  assert.deepEqual(blind.runs.map((run) => run.input), [[ASKED, NAMED, DOCUMENT]]);
  assert.deepEqual(asked, [[['doc', 'pic'], 12_000, true], [['doc', 'pic'], 12_000, false]]);
  await seeing.runner(WHO);
  assert.deepEqual(seeing.runs[1].input, [ASKED], 'a question without files stays as it was');
  assert.equal(asked.length, 2);
});

test('files never cost the answer: refused pictures are left out once, and a question goes alone when its files cannot be read', async () => {
  const refused: Answer = { text: '', stop: 'error', error: { code: 'internal', message: 'This model takes no image input.' } };
  const files = async () => [DOCUMENT, PICTURE];
  const refusing = await runnerWith({ claude: [HAIKU] }, { files, answer: (input) => (input.input.some((item) => item.type === 'image') ? refused : DONE) });
  assert.deepEqual((await refusing.runner({ ...WHO, files: ['pic'] })).structured, { ok: true });
  assert.deepEqual(refusing.runs.map((run) => run.input), [[ASKED, DOCUMENT, PICTURE], [ASKED, DOCUMENT]]);

  const broken = await runnerWith({ claude: [HAIKU] }, { files, answer: () => refused });
  await assert.rejects(broken.runner({ ...WHO, files: ['pic'] }), /takes no image input/);
  assert.equal(broken.runs.length, 2, 'one more try, not a loop');

  const unread = await runnerWith({ claude: [HAIKU] }, { files: async () => { throw new Error('disk'); } });
  await unread.runner({ ...WHO, files: ['pic'] });
  assert.deepEqual(unread.runs.map((run) => run.input), [[ASKED]]);
});

test('a used-up account goes to the other account at once, with the pictures', async () => {
  const limit: Answer = { text: '', stop: 'limit', error: { code: 'rate_limited', message: 'The usage limit of this account was reached.' } };
  const answers = [limit];
  const { runner, runs } = await runnerWith({ claude: [HAIKU], codex: [SOL] }, { files: async () => [PICTURE], answer: () => answers.shift() ?? DONE });
  await runner({ ...WHO, files: ['pic'] });
  assert.equal(runs.length, 2);
  assert.notEqual(runs[0].account.id, runs[1].account.id);
  assert.deepEqual(runs[1].input, [ASKED, PICTURE]);
});

test('the router’s pick sees a task’s picture and document without a ChatGPT plan too (the whole decision hub)', async () => {
  const { h } = await runnerWith({ claude: [HAIKU] });
  const shot = path.join(TEMP.dir, 'shot.png');
  writeFileSync(shot, encodePng({ width: 4, height: 4, channels: 4, pixels: new Uint8Array(4 * 4 * 4).fill(200) }));
  const stored: Record<string, { name: string; mime: string; text?: string }> = { pic: { name: 'shot.png', mime: 'image/png' }, doc: { name: 'plan.pdf', mime: 'application/pdf', text: 'The plan.' } };
  const runs: EngineTurnInput[] = [];
  const s = {
    accounts: h.accounts, router: h.router, catalog: h.catalog, settings: h.settings, clock: h.clock, paths: { temp: TEMP.dir }, host: {},
    engines: { get: () => ({ run: async (input: EngineTurnInput) => { runs.push(input); return { text: '', stop: 'done', structured: { choice: 'b', confidence: 0.9 } }; } }) },
    files: { get: (id: string) => ({ id, ...stored[id] }), local: async () => shot, text: async (id: string, max: number) => stored[id].text?.slice(0, max) },
    secrets: { redact: (text: string) => text }, log: { info() {}, warn() {}, error() {}, debug() {} },
  } as unknown as RuntimeServices;
  const picked = await createDecisionHub(() => s).decide({ question: 'Who?', type: 'choice', options: ['a', 'b'], purpose: 'route', files: ['pic', 'doc'] });
  assert.equal(picked.choice, 'b');
  assert.deepEqual(runs[0].input.slice(1), [DOCUMENT, { type: 'image', path: shot, mime: 'image/png' }]);
});

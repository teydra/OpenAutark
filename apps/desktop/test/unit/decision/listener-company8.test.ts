// 2.1.84: company-8's "Verona" (21.12.2026) rebuilt over the real catalog and router. The person's 5 s voice message from
// the phone went to Tim (pinned to GPT-6.2 Sol, which cannot hear), so it was heard again – but the router's helper default
// sent it to the cheapest model that hears, Antigravity's Gemini Helium on a login without a licence, which answered 403
// SUBSCRIPTION_REQUIRED at once; nothing else was tried while GPT-6.3-Astra on the Codex Pro plan could have heard it.
// The state: Astra (Codex Pro), Gemini Helium and Gemini 4 Hydrogen (Antigravity, no plan named), a Google key whose only
// entry is gemini-3.8-flash for speech to text, four Anthropic keys, allowPaidFallback on.
// Owns: these assertions only. Never: real engines.

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { account, setup } from '../models/harness.ts';
import { createListener, listenOptions } from '../../../src/runtime/decision/listener.ts';
import { retakeAvoid } from '../../../src/runtime/voice/retake.ts';
import { RETAKE_SYSTEM } from '../../../src/runtime/voice/retake-prompt.ts';
import { Priors } from '../../../src/runtime/models/priors.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import type { EngineRegistry } from '../../../src/runtime/contracts.ts';
import type { EngineTurnInput } from '../../../src/runtime/engines/types.ts';
import type { EngineId } from '../../../src/shared/model/providers.ts';
import { tempDir } from '../store/helpers.ts';

const HELPER_TEMP = tempDir('wf-helper-');
after(() => HELPER_TEMP.cleanup());

const PRIORS = Priors.parse({
  version: 'test', categories: {},
  models: [
    { match: 'gpt-6.3-astra*', tier: 'frontier', relCost: 1, caps: { audioIn: true }, strengths: {} },
    { match: 'gpt-6.2-sol*', tier: 'frontier', relCost: 0.4, caps: { audioIn: false }, strengths: {} },
    { match: 'gemini-4-hydrogen*', tier: 'strong', relCost: 0.2, caps: { audioIn: true }, strengths: {} },
    { match: 'gemini-helium*', tier: 'small', relCost: 0.02, caps: { audioIn: true }, strengths: {} },
  ],
});

const AUDIO = { path: '/blobs/f7d8bb65', name: 'Dictation 2026-12-21 20-37.wav', mime: 'audio/wav' };
const HEARD = 'Okay, welchen Dienst nehmen wir, dass wir es nach ⟦?Freilassing|80%|Verona 15%|Ortsname⟧ senden können?';
const REFUSED = 'PERMISSION_DENIED (code 403): You do not have a valid license of this product. (#3501)';

async function company8() {
  const h = setup({ priors: PRIORS });
  h.accounts.upsert(account('acc_42v47smz', 'codex', { plan: 'pro' }), false);
  h.accounts.upsert(account('acc_xqyhdbnn', 'antigravity' as never, { auth: 'cli' }), false); // plan null: a plan sign-in all the same
  h.accounts.upsert(account('google', 'google' as never), false);
  for (const id of ['anthropic', 'anthropic-2']) h.accounts.upsert(account(id, 'anthropic' as never), false);
  h.engine('codex').lists.set('codex', [{ model: 'gpt-6.3-astra', name: 'GPT-6.3 Astra', efforts: ['low', 'high'] }, { model: 'gpt-6.2-sol', name: 'GPT-6.2 Sol', efforts: ['low', 'high'] }]);
  h.engine('acp').lists.set('antigravity', [{ model: 'gemini-4-hydrogen', name: 'Gemini 4 Hydrogen', efforts: ['low', 'high'] }, { model: 'gemini-helium', name: 'Gemini Helium', efforts: ['low', 'high'] }]);
  h.engine('compatible').lists.set('google', [{ model: 'models/gemini-3.8-flash', name: 'Gemini 3.8 Flash', efforts: ['none'] }, { model: 'models/gemini-4-argon', name: 'Gemini 4 Argon', efforts: ['none'] }]);
  h.engine('compatible').lists.set('anthropic', []);
  h.settings.update({
    routing: { allowPaidFallback: true },
    providers: {
      anthropic: { name: 'Anthropic API', protocol: 'anthropic', url: 'https://api.anthropic.com/v1', key: 'x' },
      'anthropic-2': { name: 'Anthropic API 2', protocol: 'anthropic', url: 'https://api.anthropic.com/v1', key: 'x' },
      google: { name: 'Google Gemini (dictation only, free tier)', key: 'x', models: [{ id: 'models/gemini-3.8-flash', uses: ['stt'] }] },
    },
  } as never);
  await h.catalog.refresh({ force: true });
  const runs: Array<{ engine: EngineId; model: string; account: string }> = [];
  const engines = {
    get: (engine: EngineId) => ({
      run: async (input: EngineTurnInput) => {
        runs.push({ engine, model: input.model, account: input.account.id });
        if (engine === 'acp') return { text: '', stop: 'error', error: { code: 'forbidden', message: REFUSED, details: { sent: true } } };
        return { text: HEARD, stop: 'done', usage: { inputTokens: 900, outputTokens: 30 } };
      },
    }),
  } as unknown as EngineRegistry;
  const listen = createListener({ engines, router: h.router, accounts: h.accounts, catalog: h.catalog, settings: h.settings, paths: { temp: HELPER_TEMP.dir }, clock: h.clock });
  return { h, listen, runs };
}

/** The ask voice/retake.ts makes: no pay-per-use key, speech to text, low effort, the strongest model that hears first. */
const retakeAsk = (avoid: string[]) => ({ audio: AUDIO, system: RETAKE_SYSTEM, prompt: 'Transcribe this voice message.', allowPaid: false, use: 'stt' as const, avoid, effort: 'low' as const });

test('company-8: the state lets a hearing-again run – Astra and both Antigravity models hear, the keys stay out', async () => {
  const { h } = await company8();
  const options = listenOptions(h.services, 'stt');
  const hearing = options.models.map((model) => model.id).sort();
  for (const id of ['codex:gpt-6.3-astra', 'antigravity:gemini-helium', 'antigravity:gemini-4-hydrogen']) assert.ok(hearing.includes(id), id);
  assert.ok(!hearing.includes('codex:gpt-6.2-sol'), 'Sol does not hear: Tim reads the text alone');
  assert.equal(options.free, true);
  const avoid = retakeAvoid(h.services);
  assert.ok(avoid, 'a free or plan account may hear it again');
  assert.ok(avoid.includes('google'), 'the Google key is billed per use: kept out');
});

test('company-8: the hearing-again goes to Astra first, not to the cheapest model that hears', async () => {
  const { h, listen, runs } = await company8();
  const heard = await listen({ ...retakeAsk(retakeAvoid(h.services)!), best: true });
  assert.equal(heard.text, HEARD);
  assert.equal(heard.modelId, 'codex:gpt-6.3-astra');
  assert.deepEqual(runs.map((run) => `${run.engine}:${run.model}`), ['codex:gpt-6.3-astra'], 'one turn, on Astra');
});

test('company-8: a refusal on one account goes on to the next that hears (failover), and only a fast failure does', async () => {
  const { h, listen, runs } = await company8();
  const heard = await listen(retakeAsk(retakeAvoid(h.services)!)); // the router's own pick, as before 2.1.84
  assert.equal(runs[0].engine, 'acp', 'the helper default still picks the cheapest model that hears');
  assert.equal(heard.modelId, 'codex:gpt-6.3-astra', 'after the 403 the next account hears it');
  assert.equal(runs.length, 2);
});

test('company-8: when every model that hears refuses, the first failure stands and names what was tried', async () => {
  const { h, runs } = await company8();
  const engines = { get: (engine: EngineId) => ({ run: async (input: EngineTurnInput) => { runs.push({ engine, model: input.model, account: input.account.id }); return { text: '', stop: 'error', error: { code: 'forbidden', message: REFUSED } }; } }) } as unknown as EngineRegistry;
  const listen = createListener({ engines, router: h.router, accounts: h.accounts, catalog: h.catalog, settings: h.settings, paths: { temp: HELPER_TEMP.dir }, clock: h.clock });
  const error = await listen({ ...retakeAsk(retakeAvoid(h.services)!), best: true }).then(() => undefined, (failed: unknown) => failed);
  assert.ok(error instanceof WorkforceError);
  assert.equal(error.message, REFUSED);
  const tried = (error.details as { tried?: Array<{ modelId?: string; accountId: string }> }).tried ?? [];
  assert.deepEqual(tried.map((one) => one.accountId), ['acc_42v47smz', 'acc_xqyhdbnn'], 'Astra first, then Antigravity; never the Google key');
  assert.ok(!runs.some((run) => run.account === 'google'));
});

test('a cancelled or timed-out hearing is not asked again elsewhere', async () => {
  const { h, runs } = await company8();
  const engines = { get: (engine: EngineId) => ({ run: async (input: EngineTurnInput) => { runs.push({ engine, model: input.model, account: input.account.id }); return { text: '', stop: 'interrupted' }; } }) } as unknown as EngineRegistry;
  const listen = createListener({ engines, router: h.router, accounts: h.accounts, catalog: h.catalog, settings: h.settings, paths: { temp: HELPER_TEMP.dir }, clock: h.clock });
  await assert.rejects(listen({ ...retakeAsk(retakeAvoid(h.services)!), best: true }), (error: unknown) => error instanceof WorkforceError && error.code === 'cancelled');
  assert.equal(runs.length, 1);
});

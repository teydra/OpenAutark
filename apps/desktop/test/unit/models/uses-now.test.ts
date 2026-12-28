// models.uses (runtime/models/uses.ts): what each use resolves to right now, through the resolvers the work goes through –
// "auto" shows what it really takes, a chosen model that cannot serve is named as gone, off is off, nothing is None;
// Decisions without a decision connection name the chat model that stands in, as one step left (B-072).
// Owns: nothing in production.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import { modelUses, useChoices } from '../../../src/runtime/models/uses.ts';
import { functionStatus } from '../../../src/runtime/models/functions.ts';
import { MODEL_USES, type ModelUse } from '../../../src/shared/model/models-uses.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { routesFor } from '../../../src/runtime/media/generate-route.ts';
import { shownChoice } from '../../../src/ui/settings/use-shown.ts';
import { account, standardSetup } from './harness.ts';

async function setupUses() {
  const h = await standardSetup();
  (h.services as unknown as { paths: unknown }).paths = { data: os.tmpdir() };
  h.settings.update({ routing: { work: 'auto' } });
  const read = async (use: ModelUse) => (await modelUses(h.services)).find((entry) => entry.use === use)!;
  return { h, read };
}

test('every use answers, in order', async () => {
  const { h } = await setupUses();
  assert.deepEqual((await modelUses(h.services)).map((entry) => entry.use), [...MODEL_USES]);
});

test('Work on "auto" with a plan: that plan, its best fit each turn', async () => {
  const { read } = await setupUses();
  const work = await read('work');
  assert.deepEqual([work.stored, work.kind, work.accountId, work.modelId, work.state], ['auto', 'plan', 'acc_claude', 'claude', 'ready']);
  assert.ok(work.name, 'names what it would take now');
});

test('a chosen model shows as itself; a choice that cannot serve is gone and something else stands in', async () => {
  const { h, read } = await setupUses();
  h.settings.update({ routing: { work: 'codex:gpt-6.1-sol' } });
  const chosen = await read('work');
  assert.deepEqual([chosen.kind, chosen.accountId, chosen.modelId, chosen.gone], ['model', 'acc_codex', 'codex:gpt-6.1-sol', undefined]);
  h.settings.update({ routing: { work: 'openai:gpt-gone' } });
  const gone = await read('work');
  assert.equal(gone.gone, 'openai:gpt-gone');
  assert.ok(gone.accountId, 'what stands in');
});

test('a plan chosen on Work; Decisions resolve through the helper route', async () => {
  const { h, read } = await setupUses();
  h.settings.update({ routing: { work: 'codex' } });
  const work = await read('work');
  assert.deepEqual([work.kind, work.accountId, work.modelId, work.gone], ['plan', 'acc_codex', 'codex', undefined]);
  h.settings.update({ routing: { decision: 'claude:claude-haiku-5-5' } });
  const decision = await read('decision');
  assert.deepEqual([decision.kind, decision.accountId, decision.modelId], ['model', 'acc_claude', 'claude:claude-haiku-5-5']);
});

test('Decisions without a decision model: the chat model that stands in, one step left, the AI as the action', async () => {
  const { h, read } = await setupUses();
  const auto = await read('decision');
  assert.deepEqual([auto.stored, auto.kind, auto.modelId, auto.state], ['auto', 'model', 'codex:gpt-6-luna', 'setup']);
  assert.equal(auto.note, `No decision model yet – ${auto.name}, a chat model, answers these calls`);
  assert.equal(auto.action?.kind, 'ai');
  h.settings.update({ routing: { decision: 'claude:claude-haiku-5-5' } });
  const chosen = await read('decision');
  assert.deepEqual([chosen.state, chosen.action?.kind], ['setup', 'ai'], 'a chat model chosen for decisions is still a stand-in');
  assert.match(chosen.note ?? '', /^No decision model yet – Claude Haiku 5\.5, a chat model/);
  h.accounts.upsert(account('typesafe', 'decision-api'), false);
  h.settings.update({ routing: { decision: 'typesafe:jev-1' } });
  const real = await read('decision');
  assert.deepEqual([real.accountId, real.name, real.state, real.note, real.action], ['typesafe', 'jev-1', 'ready', undefined, undefined], 'a decision connection is the decision model');
});

test('a use turned off is off; a media use nothing serves is None', async () => {
  const { h, read } = await setupUses();
  h.settings.update({ routing: { video: 'off' } });
  assert.deepEqual([(await read('video')).kind, (await read('video')).state], ['off', 'off']);
  const music = await read('music');
  assert.equal(music.kind, 'none');
  assert.equal(music.action?.kind, 'ai');
});

test('voice: This PC\'s speech while realtime is off', async () => {
  const { read } = await setupUses();
  const voice = await read('voice');
  assert.deepEqual([voice.kind, voice.thisPc], ['this-pc', true]);
  // B-072: the cell names the models that hear and speak, never the mode word
  const heard = [await read('stt'), await read('tts')].filter((now) => now.kind !== 'none' && now.kind !== 'off').map((now) => now.name);
  assert.equal(voice.name, heard.length ? heard.join(' + ') : undefined);
  assert.notEqual(voice.name, 'This PC\'s speech');
});

test('voice on "auto": without a realtime model a call is this PC\'s speech; a choice that cannot serve is gone', async () => {
  const { h, read } = await setupUses();
  h.settings.update({ voice: { realtime: 'auto' } });
  const plain = await read('voice');
  assert.deepEqual([plain.kind, plain.gone], ['this-pc', undefined]);
  h.settings.update({ routing: { voice: 'openai:gpt-realtime' } });
  assert.deepEqual([(await read('voice')).kind, (await read('voice')).gone], ['this-pc', 'openai:gpt-realtime']);
  h.accounts.upsert(account('acc_oa', 'openai'), false);
  const named = await read('voice');
  assert.deepEqual([named.kind, named.accountId, named.gone], ['model', 'acc_oa', undefined]);
  h.settings.update({ routing: { voice: 'acc_removed:gpt-realtime' } });
  const standIn = await read('voice');
  assert.deepEqual([standIn.accountId, standIn.gone], ['acc_oa', 'acc_removed:gpt-realtime'], 'another account stands in');
});

test('a chosen image model that cannot serve: the plan stands in, the choice is named as gone', async () => {
  const { h, read } = await setupUses();
  h.settings.update({ routing: { image: 'openai:gpt-image-gone' } });
  const image = await read('image');
  assert.deepEqual([image.kind, image.accountId, image.gone], ['plan', 'acc_codex', 'openai:gpt-image-gone']);
});

test('routesFor: a value naming the plan takes it first, whatever else is connected', () => {
  const account = { id: 'acc_plan', provider: 'codex', enabled: true, state: 'ok', auth: 'cli', plan: 'plus', limits: { readAt: Date.now(), windows: [{ name: 'week', windowMinutes: 10080, usedPercent: 10 }] } };
  const services = {
    settings: { get: () => ({ routing: { image: 'codex', tts: 'local', allowPaidFallback: false } }) },
    accounts: { candidates: () => [account], get: () => account },
    catalog: { list: () => [] },
    stt: { localModels: () => ({ engine: { ready: true }, models: [] }) },
  } as unknown as RuntimeServices;
  assert.equal(routesFor(services, 'image').first?.via, 'plan');
  assert.equal(routesFor(services, 'speech').first, undefined, 'a \local\ voice of an older version reads as auto: no speech model, no voice');
  assert.equal(functionStatus(services, 'tts').off, false);
});

test('21.11.2026: Speech to text names the ChatGPT plan\'s dictation while nothing or the plan is picked; this PC picked: not the plan', async () => {
  const { h, read } = await setupUses();
  const auto = await read('stt');
  assert.deepEqual([auto.kind, auto.accountId, auto.modelId, auto.name, auto.state], ['plan', 'acc_codex', 'codex', 'ChatGPT dictation', 'ready']);
  assert.ok(auto.choices?.some((choice) => choice.value === 'codex'), 'the AI sees the plan among the choices');
  h.settings.update({ routing: { stt: 'local' } });
  assert.notEqual((await read('stt')).kind, 'plan');
  h.settings.update({ routing: { stt: 'codex' } });
  assert.equal((await read('stt')).kind, 'plan');
  h.accounts.upsert(account('acc_codex', 'codex', { enabled: false }), false);
  const gone = await read('stt');
  assert.deepEqual([gone.kind === 'plan', gone.gone], [false, 'ChatGPT dictation'], 'no plan login: named as gone, the next way stands in');
});

test('Claude Code hears dictation only by its own choice and the yes here: shown on the plan, never by "auto"; off it is named as gone', async () => {
  const { h, read } = await setupUses();
  const pc = (claude?: object) => { (h.services as unknown as { stt: unknown }).stt = { localModels: () => ({ engine: { ready: true }, models: [], claude }) }; };
  const offered = async () => (await read('stt')).choices?.find((choice) => choice.value === 'claude');
  pc({ can: true, on: true, again: false });
  assert.notEqual((await read('stt')).modelId, 'claude', 'a yes alone picks nothing');
  assert.match((await offered())?.note ?? '', /Claude plan · unofficial/);
  h.settings.update({ routing: { stt: 'claude' } });
  const chosen = await read('stt');
  assert.deepEqual([chosen.kind, chosen.modelId, chosen.name, chosen.gone], ['plan', 'claude', 'Claude Code', undefined]);
  pc({ can: true, on: false, again: true });
  const resting = await read('stt');
  assert.equal(resting.gone, 'Claude Code');
  assert.notEqual(resting.modelId, 'claude');
  h.settings.update({ routing: { stt: 'auto' } });
  pc({ can: false, on: false, again: false });
  assert.equal(await offered(), undefined, 'not offered where it cannot hear');
});

test('every use carries its choices: auto, off where it can be off, the connected models', async () => {
  const { h } = await setupUses();
  const list = await modelUses(h.services);
  for (const now of list) assert.equal(now.choices?.[0]?.value, 'auto', now.use);
  assert.ok(list.find((now) => now.use === 'work')?.choices?.some((choice) => choice.value === 'codex:gpt-6.1-sol'));
  assert.ok(!list.find((now) => now.use === 'work')?.choices?.some((choice) => choice.value === 'off'), 'Work is never off');
});

test('CEO 20.12.2026 (3#5): no "Automatic" – nothing picked names the model that runs, a picked model leaves only the list', async () => {
  const { h } = await setupUses();
  const uses = await modelUses(h.services);
  const first = (use: ModelUse) => useChoices(h.services, uses)[use][0]!;
  for (const use of ['work', 'decision'] as const) {
    const runs = uses.find((now) => now.use === use)!;
    assert.equal(first(use).value, 'auto');
    assert.equal(first(use).label, runs.name, use);
  }
  for (const list of Object.values(useChoices(h.services, uses))) for (const choice of list) assert.doesNotMatch(choice.label, /automatic/i);
  h.settings.update({ routing: { work: 'codex:gpt-6.1-sol' } });
  const picked = useChoices(h.services, await modelUses(h.services)).work;
  assert.ok(!picked.some((choice) => choice.value === 'auto'), 'a picked use offers no "nothing picked" entry');
});

test('3#5: the select shows the running model as its own choice, not a second entry', () => {
  const choices = [{ value: 'auto', label: 'GPT Image' }, { value: 'off', label: 'Off' }, { value: 'codex', label: 'GPT Image on the ChatGPT plan' }];
  assert.deepEqual(shownChoice({ stored: 'auto', modelId: 'codex', choices }), { value: 'codex', choices: choices.slice(1) });
  assert.deepEqual(shownChoice({ stored: 'auto', modelId: 'other', choices }), { value: 'auto', choices });
  assert.deepEqual(shownChoice({ stored: 'off', modelId: undefined, choices }), { value: 'off', choices });
});
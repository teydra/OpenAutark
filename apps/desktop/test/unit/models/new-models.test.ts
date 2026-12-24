// A provider's new model is there by itself (owner 09.11.2026: "automatisch geladen, automatisch gefunden, automatisch
// verwendet"): a version newer than every curated one takes its predecessor's prior (models/priors.ts forNewer), cooling
// accounts are listed too (catalog-merge.ts isConnected) and a started catalog lists again on its own (catalog.ts). Claude Code
// and Codex keep themselves current (engines/cli-update.ts) – its tests are test/unit/engines/cli-update.test.ts.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { codexHearsAudio, codexHearsAudioNow, listCodexModels } from '../../../src/runtime/engines/codex/reads.ts';
import { Catalog } from '../../../src/runtime/models/catalog.ts';
import { resolvePin, routeOrder } from '../../../src/runtime/routing/pins.ts';
import { Priors } from '../../../src/runtime/models/priors.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { modelEntry } from '../../../src/ui/lib/model-name.ts';
import { account, setup, standardSetup } from './harness.ts';

const PRIORS = Priors.parse({
  version: 'test', categories: {},
  models: [
    { match: 'claude-fable-5-1*', name: 'Claude Fable 5.1', tier: 'frontier', smarts: 92, priceInputPerM: 10, priceOutputPerM: 50, strengths: { chat: 0.7, coding: 0.9 } },
    { match: 'claude-opus-5-5*', name: 'Claude Opus 5.5', tier: 'frontier', smarts: 94, relCost: 0.6, strengths: { chat: 0.5 } },
    { match: 'gpt-6.1-sol*', name: 'GPT-6.1 Sol', tier: 'frontier', relCost: 0.3, smarts: 93, strengths: { coding: 0.8 } },
    { match: 'gpt-6-sol*', name: 'GPT-6 Sol', tier: 'strong', relCost: 0.25, smarts: 88, strengths: { coding: 0.7 } },
    { match: 'gpt-6-luna*', name: 'GPT-6 Luna', tier: 'small', relCost: 0.03, smarts: 72, strengths: { 'cheap-chat': 0.8 } },
    { match: '*embed*', name: 'Embedding model', tier: 'local', relCost: 0, strengths: { embeddings: 0.8 } },
  ],
});

test('a version newer than every curated one takes its predecessor\'s prior without name and prices', () => {
  const fable = PRIORS.forNewer('claude-fable-5-2')!;
  assert.equal(fable.tier, 'frontier');
  assert.equal(fable.smarts, 92);
  assert.deepEqual(fable.strengths, { chat: 0.7, coding: 0.9 });
  assert.equal(fable.name, undefined, 'its own name comes from the provider');
  assert.equal(fable.priceInputPerM, undefined, 'the daily price list prices it');
  assert.equal(fable.relCost, undefined, 'a relative cost derived from the old prices goes with them');
  assert.equal(PRIORS.forNewer('claude-fable-5-2-1m')?.smarts, 92, 'a 1M variant follows the same predecessor');
  assert.equal(PRIORS.forNewer('anthropic/claude-fable-5.2')?.smarts, 92, 'a gateway id too');
  assert.equal(PRIORS.forNewer('claude-opus-6')?.smarts, 94);
  assert.equal(PRIORS.forNewer('claude-opus-6')?.relCost, 0.6, 'a curated relative cost (no prices) stays');
  assert.equal(PRIORS.forNewer('gpt-6.2-sol')?.smarts, 93, 'the newest curated version, not an older one');
  assert.equal(PRIORS.forNewer('gpt-7-luna')?.tier, 'small');
});

test('a new model carries its predecessor\'s note, marked as the predecessor\'s', () => {
  const priors = Priors.parse({
    version: 'test', categories: {},
    models: [
      { match: 'gpt-6.3-astra*', name: 'GPT-6.3 Astra', tier: 'frontier', smarts: 95, strengths: {}, note: 'Good for: leading.' },
      { match: 'gpt-6-luna*', tier: 'small', strengths: {} },
    ],
  });
  assert.equal(priors.forNewer('gpt-6.4-astra')?.note, 'GPT-6.3 Astra before it: Good for: leading.');
  assert.equal(priors.forNewer('gpt-6.4-astra')?.newer, true);
  assert.equal(priors.forNewer('gpt-7-luna')?.note, undefined, 'no note to pass on, none made up');
  assert.equal(priors.forModel('gpt-6.3-astra')?.newer, undefined);
});

test("a new version starts with half its predecessor's weaknesses: nobody has tried whether they are still there", () => {
  const priors = Priors.parse({ version: 'test', categories: {}, models: [
    { match: 'gpt-6.2-astra*', strengths: { coding: 0.6, 'video-animation': -0.7, 'cheap-chat': -0.8, writing: -1 } },
  ] });
  assert.deepEqual(priors.forNewer('gpt-6.3-astra')?.strengths, { coding: 0.6, 'video-animation': -0.35, 'cheap-chat': -0.8, writing: -1 }, 'its price and a "never" stay');
  assert.equal(priors.forModel('gpt-6.2-astra')?.strengths['video-animation'], -0.7, 'the predecessor keeps its own');
});

test('known, older or unrelated models take nothing from forNewer', () => {
  for (const model of ['claude-fable-5-1', 'claude-fable-5', 'claude-opus-5-5', 'gpt-6-sol', 'gpt-5.6-sol', 'gpt-6.1-sol-fast', 'gpt-7', 'some-embed-2', 'claude-fable']) {
    assert.equal(PRIORS.forNewer(model), undefined, model);
  }
});

test('the catalog scores and routes a model the priors do not know yet like its predecessor', async () => {
  const h = setup({ priors: PRIORS });
  h.accounts.upsert(account('acc_claude', 'claude'), false);
  h.engine('claude').lists.set('claude', [
    { model: 'claude-fable-5-1', name: 'Claude Fable 5.1', efforts: ['high'] },
    { model: 'claude-fable-5-2', name: 'Claude Fable 5.2', efforts: ['high'] },
  ]);
  await h.catalog.refresh({ force: true });
  const fable = h.catalog.get('claude:claude-fable-5-2')!;
  assert.equal(fable.name, 'Claude Fable 5.2');
  assert.equal(fable.tier, 'frontier');
  assert.equal(fable.smarts, 92);
  assert.equal(fable.strengths.coding, 0.9);
  const list = h.catalog.list().map((model) => model.id);
  assert.ok(list.indexOf('claude:claude-fable-5-2') < list.indexOf('claude:claude-fable-5-1'), 'the new version on top');
  assert.equal(h.catalog.get('claude:claude-fable-5-1')!.newer, 'claude:claude-fable-5-2');
});

test('a cooling account is listed again: listing costs no quota', async () => {
  const h = await standardSetup();
  h.accounts.upsert({ ...h.accounts.get('acc_claude')!, state: 'cooling', coolingUntil: Date.now() + 3_600_000 }, false);
  h.engine('claude').lists.set('claude', [{ model: 'claude-fable-5-2', name: 'Claude Fable 5.2', efforts: ['high'] }]);
  await h.catalog.refresh({ force: true });
  assert.ok(h.catalog.get('claude:claude-fable-5-2'), 'the cooling plan\'s new model is in the catalog');
  h.accounts.upsert({ ...h.accounts.get('acc_claude')!, state: 'needs_login' }, false);
  h.engine('claude').lists.set('claude', [{ model: 'claude-fable-6', name: 'Claude Fable 6', efforts: ['high'] }]);
  await h.catalog.refresh({ force: true });
  assert.equal(h.catalog.get('claude:claude-fable-6'), undefined, 'a signed-out account is not asked');
});

test('a started catalog lists every account again on its own', async () => {
  const h = setup();
  h.accounts.upsert(account('acc_codex', 'codex'), false);
  h.engine('codex').lists.set('codex', [{ model: 'gpt-6.1-sol', name: 'GPT-6.1 Sol', efforts: ['medium'] }]);
  const catalog = new Catalog({ services: () => h.services, priors: PRIORS, debounceMs: 0, priceFeed: false, relistMs: 20 });
  await catalog.refresh({ force: true });
  catalog.start();
  try {
    h.engine('codex').lists.set('codex', [
      { model: 'gpt-6.1-sol', name: 'GPT-6.1 Sol', efforts: ['medium'] },
      { model: 'gpt-6.2-sol', name: 'GPT-6.2 Sol', efforts: ['medium'] },
    ]);
    h.clock.advance(11 * 60_000); // past the 10-minute throttle of unforced refreshes
    await new Promise((resolve) => setTimeout(resolve, 80));
    await catalog.flush();
    assert.ok(catalog.get('codex:gpt-6.2-sol'), 'the provider\'s new model showed without a restart');
    assert.equal(catalog.get('codex:gpt-6.2-sol')!.smarts, 93);
  } finally {
    catalog.stop();
  }
});

test('a restart keeps the saved selection and starts no CLI for lists it has; they are read again when due', async (t) => {
  const h = await standardSetup();
  const codex = h.engine('codex');
  const saved = 'codex:gpt-6-luna';
  const lastFull = h.catalog.status().refreshedAt;
  h.clock.advance(60_000);
  const restarted = new Catalog({ services: () => h.services, priors: PRIORS, priceFeed: false });
  restarted.start();
  t.after(() => restarted.stop());
  await restarted.refresh({ startup: true });
  await restarted.flush();
  assert.deepEqual(codex.calls, ['acc_codex']);
  assert.deepEqual(h.engine('claude').calls, ['acc_claude']);
  assert.equal(h.settings.get().preferences.relistCodexOnQuickRestart, false);
  assert.equal(restarted.status().refreshedAt, lastFull);
  const selection = () => modelEntry(saved, restarted.list());
  assert.equal(selection()?.id, saved);

  h.clock.advance(14 * 60 * 60_000); // a night later: still no process while the app opens
  await restarted.refresh({ startup: true });
  assert.deepEqual(codex.calls, ['acc_codex']);
  assert.equal(selection()?.id, saved);
  await restarted.refresh(); // what the timer of start() calls
  assert.deepEqual(codex.calls, ['acc_codex', 'acc_codex']);
  assert.deepEqual(h.engine('claude').calls, ['acc_claude', 'acc_claude']);
  assert.equal(restarted.status().refreshedAt, h.clock.now());
  assert.equal(selection()?.id, saved);
  assert.deepEqual(h.secretUses, []);
});

test('a start asks at once only the account that has no stored list, and everyone on the very first start', async () => {
  const h = await standardSetup();
  h.clock.advance(14 * 60 * 60_000);
  h.accounts.upsert(account('acc_second', 'claude'), false);
  h.accounts.upsert(account('acc_out', 'claude', { state: 'needs_login' }), false);
  await h.catalog.refresh({ startup: true });
  assert.deepEqual(h.engine('claude').calls, ['acc_claude', 'acc_second']);
  assert.deepEqual(h.engine('codex').calls, ['acc_codex']);

  const first = setup();
  first.accounts.upsert(account('acc_claude', 'claude'), false);
  first.engine('claude').lists.set('claude', [{ model: 'claude-opus-5-5', name: 'Claude Opus 5.5', efforts: [] }]);
  await first.catalog.refresh({ startup: true });
  assert.deepEqual(first.engine('claude').calls, ['acc_claude']);
});

test('after a start the lists are read again when their 2 h are over, at the earliest 10 minutes in', async (t) => {
  const h = await standardSetup();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const opened = (): Catalog => {
    const catalog = new Catalog({ services: () => h.services, priors: PRIORS, priceFeed: false });
    catalog.start();
    return catalog;
  };
  const calls = h.engine('claude').calls;
  const pass = async (catalog: Catalog, minutes: number): Promise<void> => {
    h.clock.advance(minutes * 60_000);
    t.mock.timers.tick(minutes * 60_000);
    await catalog.flush();
  };
  h.clock.advance(30 * 60_000);
  const soon = opened();
  await pass(soon, 89);
  assert.equal(calls.length, 1, 'one hour 59 old');
  await pass(soon, 1);
  assert.equal(calls.length, 2, 'due');
  await pass(soon, 120);
  assert.equal(calls.length, 3, 'and every 2 h from then on');
  soon.stop();

  h.clock.advance(14 * 60 * 60_000);
  const morning = opened();
  await pass(morning, 9);
  assert.equal(calls.length, 3, 'the PC settles first');
  await pass(morning, 1);
  assert.equal(calls.length, 4);
  morning.stop();
});

test('opted-in quick restart discovers a newly visible Codex model on the same plan inside the full refresh throttle', async (t) => {
  const h = setup();
  h.settings.update({ preferences: { relistCodexOnQuickRestart: true } });
  const plan = account('acc_plan', 'codex');
  h.accounts.upsert(plan, false);
  h.accounts.upsert(account('acc_signed_out', 'codex', { state: 'needs_login' }), false);
  const later = 'quartz-orbit-42';
  h.accounts.upsert(account('acc_key', 'openai'), false);
  h.engine('openai').lists.set('openai', [{ model: later, name: 'Quartz Orbit', efforts: [] }]);
  let enabled = false;
  const calls: string[] = [];
  h.engine('codex').listModels = async (owner) => {
    calls.push(owner.id);
    return listCodexModels({
      async request<T>(method: string, params?: unknown) {
        assert.equal(method, 'model/list');
        assert.deepEqual(params, { limit: 100, includeHidden: false, cursor: null });
        return { data: [
          { model: 'original' },
          { model: later, displayName: 'Quartz Orbit', hidden: !enabled, supportedReasoningEfforts: [{ reasoningEffort: 'high' }] },
          { model: 'private', hidden: true },
        ] } as T;
      },
    }, new Map());
  };
  await h.catalog.refresh();
  const pin = `codex:${later}`;
  assert.ok(h.catalog.get('codex:original'));
  assert.ok(h.catalog.get(`openai:${later}`));
  assert.equal(resolvePin(h.catalog.list(), pin, routeOrder(h.services)), undefined);
  const lastFull = h.catalog.status().refreshedAt;
  enabled = true;
  h.clock.advance(60_000);
  const restarted = new Catalog({ services: () => h.services, priors: PRIORS, priceFeed: false });
  restarted.start();
  t.after(() => restarted.stop());
  await restarted.refresh({ startup: true });
  await restarted.refresh();
  assert.deepEqual(calls, [plan.id, plan.id]);
  assert.deepEqual(h.engine('openai').calls, ['acc_key']);
  assert.equal(restarted.status().refreshedAt, lastFull);
  const model = restarted.get(pin)!;
  assert.equal(resolvePin(restarted.list(), pin, routeOrder(h.services)), model);
  assert.equal(modelEntry('codex:original', restarted.list())?.id, 'codex:original');
  assert.equal(modelEntry(`openai:${later}`, restarted.list())?.id, `openai:${later}`);
  assert.equal(model.model, later);
  assert.equal(model.name, 'Quartz Orbit');
  assert.equal(model.engine, 'codex');
  assert.deepEqual(model.accounts, [plan.id]);
  assert.deepEqual(model.efforts, ['high']);
  assert.equal(model.available, true);
  assert.equal(restarted.get('codex:private'), undefined);
  assert.ok(h.of('models.updated').at(-1)?.some((m) => m.id === model.id));
  assert.deepEqual(h.secretUses, []);
});

test('startup merges pending Codex account changes and keeps the last listing on a read failure', async (t) => {
  const h = await standardSetup();
  h.settings.update({ preferences: { relistCodexOnQuickRestart: true } });
  h.catalog.start();
  t.after(() => h.catalog.stop());
  const codex = h.engine('codex');
  codex.lists.set('acc_codex', new Error('offline'));
  h.accounts.upsert({ ...h.accounts.get('acc_codex')!, plan: 'updated' });
  await h.catalog.refresh({ startup: true });
  await h.catalog.flush();
  assert.deepEqual(codex.calls, ['acc_codex', 'acc_codex']);
  assert.ok(h.warnings.some((w) => w.message === 'model list failed'));
  assert.deepEqual(h.catalog.get('codex:gpt-6.1-sol')?.accounts, ['acc_codex']);
  assert.deepEqual(h.engine('claude').calls, ['acc_claude']);
});

test('a malformed Codex page keeps that account’s listing while a valid empty list clears its peer', async () => {
  const h = setup();
  h.settings.update({ preferences: { relistCodexOnQuickRestart: true } });
  for (const id of ['acc_keep', 'acc_clear']) h.accounts.upsert(account(id, 'codex'), false);
  const codex = h.engine('codex');
  codex.lists.set('codex', [{ model: 'original', name: 'Original', efforts: [] }]);
  await h.catalog.refresh();
  assert.equal(h.catalog.get('codex:original')?.accounts.length, 2);

  codex.listModels = async (owner) => listCodexModels({
    async request<T>(_method: string, params?: unknown) {
      if (owner.id === 'acc_clear') return { data: [] } as T;
      return ((params as { cursor: string | null }).cursor === null
        ? { data: [{ model: 'partial' }], nextCursor: 'second' }
        : { data: null }) as T;
    },
  }, new Map());
  await h.catalog.refresh({ startup: true });
  assert.deepEqual(h.catalog.get('codex:original')?.accounts, ['acc_keep']);
  assert.equal(h.catalog.get('codex:partial'), undefined);
  assert.deepEqual(h.warnings.filter((w) => w.message === 'model list failed').map((w) => w.data?.accountId), ['acc_keep']);
});

test('Codex rejects malformed model/list replies and accepts empty or hidden-only listings', async () => {
  const read = (reply: unknown) => listCodexModels({ async request<T>() { return reply as T; } }, new Map());
  for (const reply of [null, {}, { data: {} }, { data: [null] }, { data: [{ model: ' ' }] },
    { data: [{ model: 'valid' }, {}] }, { data: [], nextCursor: 42 }]) {
    await assert.rejects(read(reply), /model\/list/);
  }
  assert.deepEqual(await read({ data: [], nextCursor: null }), []);
  assert.deepEqual(await read({ data: [{ model: 'private', hidden: true }] }), []);
});

test('a repeated Codex cursor fails before partial results change remembered efforts', async () => {
  const efforts = new Map([['original', ['high']]]);
  let calls = 0;
  await assert.rejects(listCodexModels({
    async request<T>() {
      calls++;
      return { data: [{ model: 'original' }], nextCursor: 'same' } as T;
    },
  }, efforts), /model\/list/);
  assert.equal(calls, 2);
  assert.deepEqual(efforts.get('original'), ['high']);
});

test('Codex commits 200 rows only when the last page is terminal', async () => {
  const h = setup();
  h.settings.update({ preferences: { relistCodexOnQuickRestart: true } });
  h.accounts.upsert(account('acc_bound', 'codex'), false);
  const codex = h.engine('codex');
  codex.lists.set('codex', [{ model: 'previous', name: 'Previous', efforts: [] }]);
  await h.catalog.refresh();

  const rows = Array.from({ length: 200 }, (_, i) => ({ model: `bound-${i}`, inputModalities: ['audio'] }));
  const efforts = new Map([['bound-0', ['high']]]);
  let calls = 0;
  const read = (nextCursor: string | null) => listCodexModels({
    async request<T>(_method: string, params?: unknown) {
      calls++;
      const { cursor } = params as { cursor: string | null };
      if (cursor === null) return { data: rows.slice(0, 100), nextCursor: 'second' } as T;
      assert.equal(cursor, 'second');
      return { data: rows.slice(100), nextCursor } as T;
    },
  }, efforts);
  codex.listModels = () => read('third');
  await h.catalog.refresh({ startup: true });
  assert.equal(calls, 2);
  assert.deepEqual(h.catalog.get('codex:previous')?.accounts, ['acc_bound']);
  assert.equal(h.catalog.get('codex:bound-0'), undefined);
  assert.deepEqual(efforts, new Map([['bound-0', ['high']]]));
  assert.equal(codexHearsAudio('bound-0'), false);
  assert.equal(await codexHearsAudioNow({
    async request<T>() { return { data: [rows[0]] } as T; },
  }, 'bound-0'), true, 'the failed listing did not suppress a later capability lookup');

  assert.equal((await read(null)).length, 200);
  assert.equal(efforts.size, 200);
  await assert.rejects(listCodexModels({
    async request<T>() { return { data: [...rows, { model: 'extra' }] } as T; },
  }, efforts), /model\/list/);
});

test('distinct empty continuation pages stop at the page limit without replacing the last good Codex listing', async () => {
  const h = setup();
  h.accounts.upsert(account('acc_pages', 'codex'), false);
  const efforts = new Map<string, string[]>();
  const codex = h.engine('codex');
  codex.listModels = () => listCodexModels({
    async request<T>() {
      return { data: [{ model: 'saved', inputModalities: ['audio'], supportedReasoningEfforts: [{ reasoningEffort: 'high' }] }] } as T;
    },
  }, efforts);
  await h.catalog.refresh();
  const kv = new KvRepo(h.db);
  const stored = () => kv.get('catalog', 'listing:acc_pages');
  const previous = stored();
  assert.ok(previous);

  let calls = 0;
  const read = (terminal: number) => listCodexModels({
    async request<T>() {
      calls++;
      const data = calls === 1 ? [{ model: 'saved', inputModalities: ['text'] }, { model: 'unfinished' }] : [];
      return { data, nextCursor: calls < terminal ? `cursor-${calls}` : null } as T;
    },
  }, efforts);
  codex.listModels = () => read(21);
  await h.catalog.refresh({ force: true });
  assert.equal(calls, 20);
  assert.match(String(h.warnings.find((w) => w.message === 'model list failed')?.data?.error), /page limit/);
  assert.deepEqual(stored(), previous);
  assert.deepEqual(h.catalog.get('codex:saved')?.accounts, ['acc_pages']);
  assert.equal(h.catalog.get('codex:unfinished'), undefined);
  assert.deepEqual(efforts, new Map([['saved', ['high']]]));
  assert.equal(codexHearsAudio('saved'), true);
  assert.equal(await codexHearsAudioNow({
    async request<T>() { return { data: [{ model: 'unfinished', inputModalities: ['audio'] }] } as T; },
  }, 'unfinished'), true, 'the partial listing did not mark a new model as listed');

  calls = 0;
  assert.equal((await read(20)).length, 2, 'a terminal page at the limit is complete');
  assert.equal(calls, 20);
});

test('Codex rejects blank cursors and cycles through distinct pages', async () => {
  for (const sequence of [[''], ['   '], ['a', 'b', 'a']]) {
    let calls = 0;
    await assert.rejects(listCodexModels({
      async request<T>() { return { data: [], nextCursor: sequence[calls++] ?? null } as T; },
    }, new Map()), /model\/list cursor/);
    assert.equal(calls, sequence.length);
  }
});

test('Codex validates supplied metadata before remembering any model in the listing', async () => {
  const efforts = new Map([['unchanged', ['low']]]);
  const read = (fields: object) => listCodexModels({
    async request<T>() {
      return { data: [{ model: 'unchanged', inputModalities: ['audio'] }, { model: 'candidate', ...fields }] } as T;
    },
  }, efforts);
  for (const fields of [
    { hidden: 'true' }, { hidden: 0 }, { hidden: null }, { displayName: {} },
    { inputModalities: 'audio' }, { inputModalities: ['text', false] },
    { defaultReasoningEffort: 1 }, { defaultReasoningEffort: '' }, { supportedReasoningEfforts: null },
    { supportedReasoningEfforts: [null] }, { supportedReasoningEfforts: [{}] },
    { supportedReasoningEfforts: [{ reasoningEffort: false }] },
    { supportedReasoningEfforts: [{ reasoningEffort: ' ' }] },
    { supportedReasoningEfforts: [{ reasoningEffort: 'low', description: 1 }] },
  ]) {
    await assert.rejects(read(fields), /model\/list entry/, JSON.stringify(fields));
    assert.deepEqual(efforts, new Map([['unchanged', ['low']]]));
    assert.equal(codexHearsAudio('unchanged'), false);
  }
  await read({ hidden: false, defaultReasoningEffort: 'future', supportedReasoningEfforts: [{ reasoningEffort: 'future' }] });
  assert.deepEqual(efforts.get('candidate'), ['future']);
});

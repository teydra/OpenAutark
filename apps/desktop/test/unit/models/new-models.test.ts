// A provider's new model is there by itself (owner 09.11.2026: "automatisch geladen, automatisch gefunden, automatisch
// verwendet"): a version newer than every curated one takes its predecessor's prior (models/priors.ts forNewer), cooling
// accounts are listed too (catalog-merge.ts isConnected) and a started catalog lists again on its own (catalog.ts). Claude Code
// and Codex keep themselves current (engines/cli-update.ts) – its tests are test/unit/engines/cli-update.test.ts.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { listCodexModels } from '../../../src/runtime/engines/codex/reads.ts';
import { Catalog } from '../../../src/runtime/models/catalog.ts';
import { resolvePin, routeOrder } from '../../../src/runtime/routing/pins.ts';
import { Priors } from '../../../src/runtime/models/priors.ts';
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

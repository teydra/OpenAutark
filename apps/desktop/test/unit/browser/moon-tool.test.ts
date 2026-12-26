// The agent's Moonwalk entry point with a scripted tab and provider. No real accounts, browser or network.
// Owns: where the job runs, what it may send or return, and when it must not start. Never: retests the page driver.

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import type { MoonView } from '../../../src/shared/model/moon-call.ts';
import { moonTool } from '../../../src/runtime/browser/moon-tool.ts';
import { Places } from '../../../src/runtime/browser/place.ts';
import { browserTools } from '../../../src/runtime/browser/tools.ts';
import { needsOf } from '../../../src/runtime/security/tool-gate.ts';
import { entered } from '../models/harness.ts';
import { answered, company, noPause, plan, provider } from '../moonwalk/ask-company.ts';
import { cleanupB055, scriptBrowser, textOf, toolCtx } from './b055-fakes.ts';

after(cleanupB055);

const url = 'https://shop.test/orders';
const job = 'How many orders are open?';
const page: MoonView = {
  id: 1, head: 'Orders', lines: ['3 orders are open', 'Private: test-marker'], raw: url, url,
  focus: null, ask: false, dialog: null, pending: false, things: [],
};

test('a browser tool for local agent turns, with the tab gate or the site of its optional start URL', () => {
  const tool = browserTools(scriptBrowser().browser).find((t) => t.name === 'browser.moonwalk')!;
  assert.equal(tool.localAgentOnly, true);
  assert.equal(tool.remote, undefined);
  assert.deepEqual(tool.hideArgs, ['job', 'url']);
  assert.deepEqual(Object.keys(tool.inputSchema.properties as object).sort(), ['human', 'job', 'tab', 'url', 'where']);
  assert.equal(tool.inputSchema.additionalProperties, false);
  const { ctx } = toolCtx();
  const gate = (args: Record<string, unknown>) => {
    const action = tool.describe!(args, ctx);
    assert.equal(action.external, true);
    assert.doesNotMatch(action.summary, /orders/i);
    return needsOf(tool, args, action, { agentId: ctx.agent.id });
  };
  assert.deepEqual(gate({ job }), [{ capability: 'web', web: 'tab' }]);
  assert.deepEqual(gate({ job, url }), [{ capability: 'web', site: 'shop.test' }]);
});

test('one job in this chat on the chosen tab; the model and the report get no private value', async () => {
  const t = toolCtx({ side: async ({ moon }) => {
    const op = moon!.call.op;
    return { ok: true, tab: 'web-1', moon: op === 'look' || op === 'go' ? { view: page } : {} };
  } });
  const h = await company([entered('acc_key', 'anthropic')]);
  const spend: number[] = [];
  Object.assign(h.services, {
    host: t.services.host, secrets: { redact: (s: string) => s.replaceAll('test-marker', '[masked]') },
    spend: { record: ({ amount }: { amount: number }) => spend.push(amount) },
  });
  const ctx = { ...t.ctx, services: h.services };
  const mock = provider(() => answered('= "Three orders. test-marker" "3 orders are open"'));
  const own = scriptBrowser();
  const places = new Places();
  const tool = moonTool(own.browser, places, { fetch: mock.fetch, pause: noPause });
  const out = await tool.run({ job, url, where: 'chat', tab: 'web-1', human: true }, ctx);
  assert.equal(places.of(ctx, {}), 'chat');
  assert.equal(own.launches.length, 0);
  assert.ok(t.sideCalls.every((c) => c.agent.id === ctx.agent.id && c.space === 'chat:ch_1' && c.tab === 'web-1'));
  assert.equal(new Set(t.sideCalls.map((c) => c.moon!.job)).size, 1);
  const calls = t.sideCalls.map((c) => c.moon!.call);
  assert.deepEqual(calls[0], { op: 'begin', human: true });
  assert.deepEqual(calls.find((c) => c.op === 'go'), { op: 'go', url, passed: true });
  assert.deepEqual(calls.at(-1), { op: 'end' });
  assert.equal(mock.sent.length, 1);
  assert.doesNotMatch(JSON.stringify(mock.sent[0]!.body), /test-marker/);
  assert.match(JSON.stringify(mock.sent[0]!.body), /3 orders are open/);
  assert.match(textOf(out), /DONE: Three orders\. \[masked\]/);
  assert.match(textOf(out), /Shown by: 3 orders are open/);
  assert.doesNotMatch(JSON.stringify(out), /test-marker|messages|key-of-/);
  const info = out.structured as { end: string; ms: number; dollars: number; calls: number };
  assert.equal(info.end, 'done');
  assert.equal(info.calls, 1);
  assert.ok(info.ms >= 0);
  assert.equal(info.dollars, spend[0] ?? 0);
});

test('a work stand-in alone is not the measured check pair; no page or model call, even for a read', async () => {
  const t = toolCtx({ side: async () => ({ ok: false }) });
  const h = await company([plan('acc_plan', 'codex')]);
  const ctx = { ...t.ctx, services: Object.assign(h.services, { host: t.services.host, secrets: t.services.secrets }) };
  const mock = provider(() => answered(''));
  const tool = moonTool(scriptBrowser().browser, new Places(), { fetch: mock.fetch, pause: noPause });
  await assert.rejects(tool.run({ job, where: 'chat' }, ctx), /Sonnet/);
  assert.equal(t.sideCalls.length, 0);
  assert.equal(mock.sent.length, 0);
});

test('no secrets, private URLs, local files, empty jobs or cancelled work', async () => {
  const { ctx } = toolCtx();
  const tool = moonTool(scriptBrowser().browser, new Places());
  for (const args of [{ job: ' ' }, { job: 'Use secret://sec_test' }, { job, url: 'https://name:pass@shop.test' }, { job, url: 'file:///local' }]) {
    await assert.rejects(tool.run(args, ctx), { code: 'bad_request' });
  }
  await assert.rejects(tool.run({ job }, { ...ctx, signal: AbortSignal.abort() }), { code: 'cancelled' });
});

test('an unreadable tab is released even when the first look failed', async () => {
  const t = toolCtx({ side: async ({ moon }) => moon!.call.op === 'look'
    ? { ok: false, error: 'The person took over.', personActive: true } : { ok: true, moon: {} } });
  const h = await company([entered('acc_key', 'anthropic')]);
  const ctx = { ...t.ctx, services: Object.assign(h.services, { host: t.services.host, secrets: t.services.secrets }) };
  const mock = provider(() => answered(''));
  const tool = moonTool(scriptBrowser().browser, new Places(), { fetch: mock.fetch });
  await assert.rejects(tool.run({ job, where: 'global' }, ctx), { code: 'conflict' });
  assert.deepEqual(t.sideCalls.map((c) => c.moon!.call.op), ['begin', 'look', 'end']);
  assert.equal(mock.sent.length, 0);
});

test('Sonnet alone does not start the browser either', async () => {
  const t = toolCtx({ side: async () => ({ ok: false }) });
  const h = await company([entered('acc_key', 'anthropic')]);
  const models = h.services.catalog.list().filter((model) => !model.model.includes('haiku'));
  Object.assign(h.services.catalog, { list: () => models });
  const ctx = { ...t.ctx, services: Object.assign(h.services, { host: t.services.host, secrets: t.services.secrets }) };
  const mock = provider(() => answered(''));
  const tool = moonTool(scriptBrowser().browser, new Places(), { fetch: mock.fetch });
  await assert.rejects(tool.run({ job, where: 'chat' }, ctx), /Haiku/);
  assert.equal(t.sideCalls.length, 0);
  assert.equal(mock.sent.length, 0);
});

test('a stop during a model call ends the job without executing its late commands', async () => {
  const t = toolCtx({ side: async ({ moon }) => ({ ok: true, moon: moon!.call.op === 'look' ? { view: page } : {} }) });
  const h = await company([entered('acc_key', 'anthropic')]);
  const stop = new AbortController();
  const ctx = { ...t.ctx, signal: stop.signal, services: Object.assign(h.services, { host: t.services.host, secrets: t.services.secrets }) };
  const mock = provider(() => {
    stop.abort();
    return answered('k Tab\n= "Finished."');
  });
  const tool = moonTool(scriptBrowser().browser, new Places(), { fetch: mock.fetch, pause: noPause });
  const out = await tool.run({ job, where: 'chat' }, ctx);
  assert.match(textOf(out), /STOPPED:/);
  assert.equal(mock.sent.length, 1);
  assert.ok(t.sideCalls.every((c) => c.moon!.call.op !== 'do'));
  assert.equal(t.sideCalls.at(-1)?.moon!.call.op, 'end');
});

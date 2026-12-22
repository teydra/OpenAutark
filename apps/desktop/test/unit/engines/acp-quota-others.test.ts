// 2.1.118: what is left of a Grok, Kimi or Copilot plan (engines/acp/quota.ts, accounts/limits.ts): each CLI's own answer as the
// plan's windows, what is left out of it, a malformed answer, a signed-out login, an older CLI. The shapes follow the CLIs' own
// sources (named at the normalizers) and their signed-out answers recorded on 2026-12-22 (Grok 1.0.116, Kimi Code 2.10.2,
// Copilot CLI 1.0.129); every number is made up.
// Owns: these assertions. Never: a real CLI, sign-in or address outside this PC.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { normalizeCopilotQuota, normalizeGrokBilling, normalizeKimiUsage } from '../../../src/runtime/accounts/limits.ts';
import { usageSummaries } from '../../../src/runtime/accounts/monitor.ts';
import { framedAnswer, QUOTA_EVERY_MS } from '../../../src/runtime/engines/acp/quota.ts';
import type { AccountLimits } from '../../../src/shared/model/providers.ts';
import { quotaLaunch, unasked } from './acp-quota-fixture.ts';
import { account, untilSeen } from './fakes.ts';

const NOW = Date.parse('2026-12-22T10:00:00Z');
const END = '2026-12-28T00:00:00Z';
const shares = (limits: AccountLimits | undefined) => limits?.windows.map((window) => [window.name, window.usedPercent, window.resetsAt]);

// ------------------------------------------------------------------ Grok Build: x.ai/billing in the running agent

const grok = (config: unknown) => ({ config, onDemandEnabled: false });
const period = (type: string) => ({ type, start: '2026-12-21T00:00:00Z', end: END });
const WEEKLY = period('USAGE_PERIOD_TYPE_WEEKLY'), MONTHLY = period('USAGE_PERIOD_TYPE_MONTHLY');

test('Grok: the plan\'s one period, a week or a month; past its end the plan is used up', () => {
  const read = (config: unknown) => shares(normalizeGrokBilling(grok(config), NOW));
  assert.deepEqual(read({ creditUsagePercent: 42.5, currentPeriod: WEEKLY }), [['weekly', 42.5, Date.parse(END)]]);
  assert.deepEqual(read({ creditUsagePercent: 7, currentPeriod: MONTHLY }), [['monthly', 7, Date.parse(END)]]);
  assert.deepEqual(read({ creditUsagePercent: 103, currentPeriod: WEEKLY }), [['weekly', 100, Date.parse(END)]]);
  assert.deepEqual(read({ monthlyLimit: { val: 2000 }, used: { val: 500 }, billingPeriodEnd: END }), [['monthly', 25, Date.parse(END)]], 'the shape before the percentage');
  assert.equal(shares(normalizeGrokBilling({ result: grok({ creditUsagePercent: 1, currentPeriod: WEEKLY }) }, NOW))?.length, 1);
});

test('Grok: an unknown period, share or answer is no reading', () => {
  for (const config of [
    null, undefined, 'x', [], {}, { creditUsagePercent: 10 }, { creditUsagePercent: 10, currentPeriod: period('USAGE_PERIOD_TYPE_UNSPECIFIED') },
    { creditUsagePercent: 10, currentPeriod: period('toString') }, { creditUsagePercent: -1, currentPeriod: WEEKLY }, { creditUsagePercent: NaN, currentPeriod: WEEKLY },
    { creditUsagePercent: '10', currentPeriod: WEEKLY }, { monthlyLimit: { val: 0 }, used: { val: 0 } }, { monthlyLimit: { val: 100 } }, { monthlyLimit: 100, used: 5 },
  ]) assert.equal(normalizeGrokBilling(grok(config), NOW), undefined, JSON.stringify(config));
  for (const answer of [undefined, null, 'text', [], {}]) assert.equal(normalizeGrokBilling(answer, NOW), undefined, JSON.stringify(answer));
});

test('Grok: the agent that already runs is asked, no process starts; a refusal (signed out, unknown question) is no reading', async () => {
  const { found, calls, clock } = await quotaLaunch('grok-cli', {});
  const asked: unknown[] = [];
  const conn = { request: async (method: string, params: unknown) => { asked.push([method, params]); return grok({ creditUsagePercent: 10, currentPeriod: WEEKLY }); } };
  assert.deepEqual(shares(await found.quota!(conn)), [['weekly', 10, Date.parse(END)]]);
  assert.equal(await found.quota!(conn), undefined, 'too soon');
  assert.deepEqual([asked, calls.length], [[['_x.ai/billing', {}]], 0]);
  for (const message of ['Authentication required', 'Method not found']) {
    clock.now += QUOTA_EVERY_MS;
    await assert.rejects(found.quota!({ request: async () => { throw new Error(message); } }), { message }, 'the account check drops it (acp-quota.test.ts)');
  }
});

// ------------------------------------------------------------------ Kimi Code: `kimi web --json` and its own API

const kimi = (usages: unknown) => ({ code: 0, msg: 'success', data: { kind: 'ok', quota: { usages } } });
const KIMI = kimi({ limit5h: { usedRatio: 0.12, resetAt: '2026-12-22T13:00:00Z' }, limit7d: { usedRatio: 0.345, resetAt: END }, monthTotal: { usedRatio: 0.5 }, monthCode: { usedRatio: 0.4 } });
const KIMI_SIGNED_OUT = { code: 0, msg: 'success', data: { kind: 'error', status: 401, message: 'Not signed in' } };
const WEB = 'web --json --port 0';

test('Kimi: five hours, the week and the month; what code took of the month is part of it and stays out', () => {
  assert.deepEqual(shares(normalizeKimiUsage(KIMI, NOW)), [['5h', 12, Date.parse('2026-12-22T13:00:00Z')], ['weekly', 34.5, Date.parse(END)], ['monthly', 50, undefined]]);
  assert.deepEqual(shares(normalizeKimiUsage(kimi({ limit7d: { usedRatio: 0 } }), NOW)), [['weekly', 0, undefined]]);
  for (const answer of [
    undefined, null, 'x', [], {}, kimi(undefined), kimi([]), kimi({}), kimi({ limit5h: 0.5 }), kimi({ limit5h: {} }), kimi({ limit5h: { usedRatio: '0.5' } }), kimi({ limit5h: { usedRatio: 1.5 } }),
    { ...KIMI, code: 1 }, { ...KIMI, data: { ...KIMI.data, kind: 'error' } }, KIMI_SIGNED_OUT,
  ]) assert.equal(normalizeKimiUsage(answer, NOW), undefined, JSON.stringify(answer));
});

/** Kimi's own server on this PC, answering its usage address with `body`. */
async function kimiServer(t: TestContext, body: string, status = 200) {
  const asked: unknown[] = [];
  const server = createServer((request, response) => { asked.push([request.method, request.url, request.headers.authorization]); response.writeHead(status).end(body); });
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  t.after(() => { server.closeAllConnections(); server.close(); });
  return { asked, origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}

test('Kimi: its server is started without a browser, asked once with its own password, and ended', async (t) => {
  const { asked, origin } = await kimiServer(t, JSON.stringify(KIMI));
  const { found, calls } = await quotaLaunch('kimi-cli', { '--version': '2.10.2\n', [WEB]: `${JSON.stringify({ origin, token: 'one-run' })}\nlistening\n` }, [WEB]);
  assert.deepEqual(shares(await found.quota!(unasked))?.map(([name]) => name), ['5h', 'weekly', 'monthly']);
  assert.deepEqual(asked, [['GET', '/api/v1/oauth/usage', 'Bearer one-run']]);
  assert.deepEqual(calls.map((call) => call.args.join(' ')), ['--version', WEB]);
  await untilSeen(() => calls[1].child.exitCode !== null, 'the end of the server');
});

test('Kimi: an older CLI is not asked; signed out, failing or talkative it gives no reading, and it is still ended', async (t) => {
  const old = await quotaLaunch('kimi-cli', { '--version': '2.6.9\n' });
  assert.equal(await old.found.quota!(unasked), undefined);
  assert.deepEqual(old.calls.map((call) => call.args.join(' ')), ['--version'], 'it would not know the option');
  for (const [body, status] of [[JSON.stringify(KIMI_SIGNED_OUT), 200], ['<html>', 200], [JSON.stringify(KIMI), 500]] as const) {
    const { origin } = await kimiServer(t, body, status);
    const { found, calls } = await quotaLaunch('kimi-cli', { '--version': '2.10.2\n', [WEB]: `${JSON.stringify({ origin, token: 'one-run' })}\n` }, [WEB]);
    assert.equal(await found.quota!(unasked), undefined, `${status} ${body}`);
    await untilSeen(() => calls[1].child.exitCode !== null, 'the end of the server');
  }
  for (const line of ['', 'Please sign in\n', '{"origin":"http://127.0.0.1:9"}\n', '{"token":"one-run"}\n', '[]\n', 1]) {
    const { found } = await quotaLaunch('kimi-cli', { '--version': '2.10.2\n', [WEB]: line });
    assert.equal(await found.quota!(unasked), undefined, String(line));
  }
});

test('Kimi: the password goes to an address of this PC only', async (t) => {
  const seen: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: URL) => { seen.push(url.href); return new Response(JSON.stringify(KIMI)); });
  const ask = async (origin: unknown) => (await quotaLaunch('kimi-cli', { '--version': '2.10.2\n', [WEB]: `${JSON.stringify({ origin, token: 'one-run' })}\n` })).found.quota!(unasked);
  for (const origin of ['http://example.org:80', 'https://127.0.0.1:1', 'http://127.0.0.1.example.org', 'http://127.0.0.1@example.org', 'file:///etc', 'nowhere', 5]) {
    assert.equal(await ask(origin), undefined, String(origin));
  }
  assert.deepEqual(seen, []);
  assert.ok(await ask('http://127.0.0.1:4100'));
  assert.deepEqual(seen, ['http://127.0.0.1:4100/api/v1/oauth/usage']);
});

// ------------------------------------------------------------------ Copilot CLI: `account.getQuota` of its headless server

const HEADLESS = '--headless --no-auto-update --stdio';
const copilot = (premium: unknown) => ({ quotaSnapshots: { chat: { remainingPercentage: 100, entitlementRequests: -1, isUnlimitedEntitlement: true }, premium_interactions: premium } });
const PREMIUM = { remainingPercentage: 81.3, entitlementRequests: 300, usedRequests: 56, isUnlimitedEntitlement: false, resetDate: '2026-12-22T09:59:59Z' };
const frame = (message: unknown) => { const body = JSON.stringify(message); return `Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`; };

test('Copilot: the month\'s premium requests, without the reset it reports wrongly; an unlimited plan has no share', () => {
  assert.deepEqual(normalizeCopilotQuota(copilot(PREMIUM), NOW), { readAt: NOW, windows: [{ name: 'monthly', windowMinutes: 43_200, usedPercent: 18.7 }] });
  for (const patch of [
    { isUnlimitedEntitlement: true }, { entitlementRequests: -1 }, { entitlementRequests: 0 }, { entitlementRequests: undefined },
    { remainingPercentage: undefined }, { remainingPercentage: '80' }, { remainingPercentage: 130 }, { remainingPercentage: -5 },
  ]) assert.equal(normalizeCopilotQuota(copilot({ ...PREMIUM, ...patch }), NOW), undefined, JSON.stringify(patch));
  for (const answer of [undefined, null, 'x', [], {}, { quotaSnapshots: [] }, copilot(undefined), copilot(3)]) assert.equal(normalizeCopilotQuota(answer, NOW), undefined, JSON.stringify(answer));
});

test('framedAnswer: the answer to request 1 once it is whole, past notes and other requests', () => {
  const answer = { jsonrpc: '2.0', id: 1, result: { name: 'Größe' } };
  const all = `starting …\n${frame({ jsonrpc: '2.0', method: 'log', params: { text: 'ü' } })}${frame({ jsonrpc: '2.0', id: 1, method: 'ask' })}${frame(answer)}`;
  assert.deepEqual(framedAnswer(all), answer);
  assert.deepEqual(framedAnswer(all.replaceAll('Content-Length', 'content-length')), answer);
  for (const text of ['', 'text', all.slice(0, -1), frame({ id: 2, result: 1 }), 'Content-Length: 4\r\n\r\nnope']) assert.equal(framedAnswer(text), undefined, text);
});

test('Copilot: asked over its headless server, which is ended with the answer; signed out, older or failing it gives no reading', async () => {
  const good = await quotaLaunch('copilot', { '--version': 'GitHub Copilot CLI 1.0.129\n', [HEADLESS]: frame({ jsonrpc: '2.0', id: 1, result: copilot(PREMIUM) }) }, [HEADLESS]);
  let sent = '';
  const asking = good.found.quota!(unasked);
  await untilSeen(() => good.calls.length === 2, 'the headless server');
  good.calls[1].child.stdin.on('data', (chunk: Buffer) => { sent += chunk.toString(); });
  assert.deepEqual(shares(await asking), [['monthly', 18.7, undefined]]);
  assert.equal(sent, frame({ jsonrpc: '2.0', id: 1, method: 'account.getQuota', params: {} }), 'that one question');
  assert.notEqual(good.calls[1].child.exitCode, null, 'ended');

  const old = await quotaLaunch('copilot', { '--version': '1.0.79\n' });
  assert.equal(await old.found.quota!(unasked), undefined);
  assert.equal(old.calls.length, 1);
  for (const answer of [frame({ jsonrpc: '2.0', id: 1, error: { code: -32603, message: 'Not authenticated' } }), 'Content-Length: 900\r\n\r\n{', '', 1]) {
    const { found } = await quotaLaunch('copilot', { '--version': '1.0.129\n', [HEADLESS]: answer });
    assert.equal(await found.quota!(unasked), undefined, String(answer));
  }
});

// ------------------------------------------------------------------ on the rail

test('a plan that counts by the month alone shows the month\'s share on the rail', () => {
  const limits = normalizeGrokBilling(grok({ creditUsagePercent: 30, currentPeriod: MONTHLY }), NOW)!;
  const [entry] = usageSummaries([account({ provider: 'grok-cli', limits })], NOW);
  assert.deepEqual([entry.weeklyRemainingPercent, entry.weeklyResetsAt, entry.limits?.stale], [70, Date.parse(END), false]);
});

// B-051 L7: the Tasks page's "No AI is connected yet" line (src/ui/onboarding/ai-notice.ts) – after the first run, while
// no model can answer, the page's one notice band says so with [Connect] (Settings › Models); it goes as
// soon as a model can answer. Regression: setup could be finished with nothing that answers and nothing said so.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { Account, ModelInfo } from '../../../src/shared/model/providers.ts';
import { AI_NOTICE_ID, AI_NOTICE_TEXT, PAID_NOTICE_TEXT, aiNotice, type AiNoticeInput } from '../../../src/ui/onboarding/ai-notice.ts';
import { resetClock } from '../../../src/ui/lib/limits.ts';
import { NOTICE_PRIORITY } from '../../../src/ui/shell/notices.ts';

const account = (extra: Partial<Account> = {}): Account => ({ id: 'acc', provider: 'codex', auth: 'cli', enabled: true, state: 'ok', priority: 0, ...extra }) as Account;
const model = (extra: Partial<ModelInfo> = {}): ModelInfo => ({ id: 'codex:m', provider: 'codex', model: 'm', name: 'M', available: true, strengths: {}, accounts: [], tier: 'small', ...extra }) as ModelInfo;
const input = (extra: Partial<AiNoticeInput> = {}): AiNoticeInput => ({
  onboarding: { completed: true, step: 'done' }, tasks: true, loaded: true, readable: true, models: [], accounts: [], ...extra,
});

test('after the first run with nothing that answers: one warn line on the Tasks page with Connect', () => {
  const opened: string[] = [];
  const notice = aiNotice(input({ accounts: [account({ state: 'needs_login' })] }), () => opened.push('models'));
  assert.equal(notice?.id, AI_NOTICE_ID);
  assert.equal(notice?.text, "No AI is connected yet – your team can't start.");
  assert.equal(AI_NOTICE_TEXT, notice?.text);
  assert.equal(notice?.tone, 'warn');
  assert.equal(notice?.priority, NOTICE_PRIORITY.setup);
  assert.equal(notice?.onDismiss, undefined, 'a status, not an offer to dismiss');
  assert.deepEqual(notice?.actions?.map((action) => action.label), ['Connect']);
  notice?.actions?.[0].run();
  assert.deepEqual(opened, ['models']);
});

test('gone as soon as a model can answer – a loaded model list or, before it, an account that serves one', () => {
  assert.equal(aiNotice(input({ models: [model()] }), () => undefined), null);
  assert.equal(aiNotice(input({ accounts: [account({ state: 'cooling' })] }), () => undefined), null);
  assert.notEqual(aiNotice(input({ models: [model({ available: false })], accounts: [account()] }), () => undefined), null, 'a loaded list decides');
});

test('only on the Tasks page, after the snapshots, after the first run, where the accounts can be read', () => {
  assert.equal(aiNotice(input({ tasks: false }), () => undefined), null, 'away from the Tasks page');
  assert.equal(aiNotice(input({ loaded: false }), () => undefined), null, 'before the snapshots: not "nothing connected"');
  assert.equal(aiNotice(input({ readable: false }), () => undefined), null, 'a phone that may not read the accounts');
  assert.equal(aiNotice(input({ onboarding: { completed: false, step: 'ai' } }), () => undefined), null, 'the first run shows its own card');
  assert.equal(aiNotice(input({ onboarding: undefined }), () => undefined), null, 'settings not loaded');
  assert.notEqual(aiNotice(input({ onboarding: { completed: false, step: 'done' } }), () => undefined), null, 'the cards are through');
});

test('registered once by the status line; Connect leads to Settings › Models', () => {
  const ui = path.resolve(import.meta.dirname, '..', '..', '..', 'src', 'ui');
  const sources = readFileSync(path.join(ui, 'shell', 'StatusLine.tsx'), 'utf8');
  assert.equal(sources.match(/registerAiNotice\(/g)?.length, 1);
  assert.match(readFileSync(path.join(ui, 'onboarding', 'ai-notice.ts'), 'utf8'), /navigate\(\{ view: 'settings', section: 'models' \}\)/);
});
test('08.12.2026: work waiting at the runtime\'s gate shows on the Tasks page and in its chat, though a model is still listed', () => {
  const opened: string[] = [];
  const held = { why: 'Ollama failing: The server is not reachable', taskIds: [] };
  for (const tasks of [true, false]) {
    const notice = aiNotice(input({ tasks, chat: !tasks, accounts: [account({ state: 'cooling' })], models: [model()], held }), () => opened.push('models'));
    assert.equal(notice?.id, AI_NOTICE_ID);
    assert.equal(notice?.text, 'Work is waiting: no AI model can run it. It starts by itself when one can.');
    assert.equal(notice?.detail, held.why);
    assert.deepEqual(notice?.actions?.map((action) => action.label), ['Set up a model']);
    notice?.actions?.[0].run();
  }
  assert.deepEqual(opened, ['models', 'models']);
  const now = Date.UTC(2026, 11, 8, 11);
  assert.equal(aiNotice(input({ held: { why: 'x', taskIds: [], until: now + 300_000 } }), () => undefined, now)?.text, `Work is waiting: no AI model can run it. Next try ${resetClock(now + 300_000, now)}.`);
  assert.equal(aiNotice(input({ held, tasks: false }), () => undefined), null, 'not beside the settings');
  assert.equal(aiNotice(input({ held, readable: false }), () => undefined), null);
});

test('09.12.2026 (task 3.4.32): a model that IS set up but pauses or is slow reads "slow or busy" – no Set up button; "no AI model can run it" only when none is set up', () => {
  const now = Date.UTC(2026, 11, 9, 10);
  const until = now + 300_000;
  const busy = aiNotice(input({ accounts: [account({ state: 'cooling' })], models: [model()], held: { why: 'Ollama paused until 11:05', taskIds: [], until, busy: true } }), () => assert.fail('no setup'), now);
  assert.equal(busy?.text, `The model is slow or busy – work starts again by itself. Next try ${resetClock(until, now)}.`);
  assert.equal(busy?.detail, 'Ollama paused until 11:05');
  assert.equal(busy?.actions, undefined, 'nothing to set up');
  const none = aiNotice(input({ held: { why: 'No model is connected.', taskIds: [], until } }), () => undefined, now);
  assert.equal(none?.text, `Work is waiting: no AI model can run it. Next try ${resetClock(until, now)}.`);
  assert.deepEqual(none?.actions?.map((action) => action.label), ['Set up a model']);
});

test('09.12.2026 (task 3.4.32): a model server on this PC that is not running says so in Settings\' own words – no "no AI model", no Set up button', () => {
  const held = { why: 'Ollama not running', taskIds: [], notRunning: 'Ollama' };
  const notice = aiNotice(input({ accounts: [account({ provider: 'ollama', state: 'unreachable' })], held }), () => assert.fail('no setup'));
  assert.equal(notice?.text, 'Ollama is not running on this PC. Start Ollama – your work goes on by itself.');
  assert.equal(notice?.detail, 'Ollama not running');
  assert.equal(notice?.actions, undefined);
});

test('held work: the gate\'s reason and retry time win over the quota and paid-key checks, which guide setup while nothing is held', () => {
  const now = Date.UTC(2026, 11, 8, 11);
  const reset = now + 3_600_000;
  const until = now + 300_000;
  const usedUp = account({ limits: { windows: [{ name: '5h', usedPercent: 100, windowMinutes: 300, resetsAt: reset }], readAt: now } });
  const key = account({ provider: 'anthropic', auth: 'api_key' });
  const off = { allowPaidFallback: false } as AiNoticeInput['routing'];
  const held = { why: 'Ollama paused', taskIds: [], until };
  for (const accounts of [[usedUp], [key]]) {
    const notice = aiNotice(input({ accounts, models: [model()], routing: off, held }), () => undefined, now);
    assert.equal(notice?.text, `Work is waiting: no AI model can run it. Next try ${resetClock(until, now)}.`);
    assert.equal(notice?.detail, 'Ollama paused');
    assert.deepEqual(notice?.actions?.map((action) => action.label), ['Set up a model']);
  }
  // Only the paid-use lock keeps it (the gate says so): the one switch in the app stays on the line, in a chat too.
  const allowed: string[] = [];
  const why = 'Only paid use could run a model, and it is switched off.';
  const locked = aiNotice(input({ tasks: false, chat: true, accounts: [key], models: [model()], routing: off, held: { why, taskIds: [], paid: true } }), () => undefined, now, () => allowed.push('paid'));
  assert.equal(locked?.text, 'Work is waiting: only paid use could run it, and paid use is off.');
  assert.equal(locked?.detail, why);
  assert.deepEqual(locked?.actions?.map((action) => action.label), ['Allow']);
  locked?.actions?.[0].run();
  assert.deepEqual(allowed, ['paid']);
});

const at = Date.UTC(2026, 10, 24, 20);
const full = (reset: number, extra: Partial<Account> = {}): Account => account({
  ...extra, limits: { windows: [{ name: '5h', usedPercent: 100, windowMinutes: 300, resetsAt: reset }], readAt: at },
});

test('an exhausted account was Connected: show the quota notice on the Tasks page and in chats, with the earliest reset and an account picker', () => {
  const first = at + 60_000;
  const second = at + 120_000;
  const open: string[] = [];
  const accounts = [
    full(second), full(first, { id: 'claude', provider: 'claude' }),
    account({ id: 'off', enabled: false }), account({ id: 'media', provider: 'elevenlabs' }),
    account({ id: 'decision', provider: 'decision-api' }), account({ id: 'signed-out', state: 'needs_login' }),
  ];
  for (const tasks of [true, false]) {
    const notice = aiNotice(input({ tasks, chat: !tasks, accounts, models: [model()] }), () => open.push('models'), at);
    assert.equal(notice?.id, AI_NOTICE_ID);
    assert.equal(notice?.text, `Model accounts used up until ${resetClock(first, at)}`);
    assert.deepEqual(notice?.actions?.map((action) => action.label), ['Use another account']);
    notice?.actions?.[0].run();
  }
  assert.deepEqual(open, ['models', 'models']);
  assert.equal(aiNotice(input({ accounts, tasks: false }), () => {}, at), null, 'the notice is not shown alongside the settings picker');
  assert.equal(aiNotice(input({ accounts, readable: false }), () => {}, at), null, 'do not expose account health to an unauthorized window');
  assert.equal(aiNotice(input({ accounts, models: [model()] }), () => {}, first), null, 'an expired reset does not keep the banner');
});

test('a free accepted account, an unknown reading or explicitly permitted extra usage are not a quota outage', () => {
  const used = full(at + 60_000);
  const scoped = { ...used, limits: { ...used.limits!, windows: [{ ...used.limits!.windows[0], name: 'weekly-opus' }] } };
  const noBanner = (accounts: Account[]) => aiNotice(input({ models: [model()], accounts }), () => {}, at);
  assert.equal(noBanner([used, account({ id: 'other', provider: 'claude' })]), null);
  assert.equal(noBanner([used, account({ id: 'other', provider: 'claude', state: 'unknown' })]), null);
  assert.equal(noBanner([{ ...used, extraUsage: true }]), null);
  assert.equal(noBanner([scoped]), null, 'a model-specific window does not exhaust the account');
});

test('08.12.2026: a serving login billed per use is all there is and paid use is off – the line says so with Allow; an entered key asks nothing (22.12.2026)', () => {
  const key = account({ plan: 'api' }); // a CLI signed in with an API key
  const off = { allowPaidFallback: false } as AiNoticeInput['routing'];
  const allowed: string[] = [];
  const notice = aiNotice(input({ accounts: [key], models: [model()], routing: off }), () => undefined, Date.now(), () => allowed.push('paid'));
  assert.equal(notice?.id, AI_NOTICE_ID);
  assert.equal(notice?.text, "Your AI login is billed per use, and paid use is off – your team can't start.");
  assert.equal(PAID_NOTICE_TEXT, notice?.text);
  assert.equal(notice?.tone, 'warn');
  assert.deepEqual(notice?.actions?.map((action) => action.label), ['Allow']);
  notice?.actions?.[0].run();
  assert.deepEqual(allowed, ['paid']);
  assert.equal(aiNotice(input({ accounts: [key], models: [model()], routing: { allowPaidFallback: true } as AiNoticeInput['routing'] }), () => undefined), null, 'allowed: the team runs');
  assert.equal(aiNotice(input({ accounts: [account(), key], models: [model()], routing: off }), () => undefined), null, 'a plan beside it answers');
  assert.equal(aiNotice(input({ accounts: [account({ provider: 'anthropic', auth: 'api_key', state: 'error' })], routing: off }), () => undefined)?.text, AI_NOTICE_TEXT, 'a broken key: nothing answers, not a question of paying');
  assert.equal(aiNotice(input({ accounts: [key], models: [model()], routing: off, tasks: false, chat: true }), () => undefined), null, 'the Tasks page only');
  assert.equal(aiNotice(input({ accounts: [account({ provider: 'anthropic', auth: 'api_key', secretId: 'sec_1', personKey: 'sec_1' })], models: [model()], routing: off }), () => undefined), null, 'a key the person entered: the team runs on it');
  assert.equal(aiNotice(input({ accounts: [account({ provider: 'anthropic', auth: 'api_key', secretId: 'sec_1' })], models: [model()], routing: off }), () => undefined)?.text, PAID_NOTICE_TEXT, 'a key no person entered here: asked first');
});
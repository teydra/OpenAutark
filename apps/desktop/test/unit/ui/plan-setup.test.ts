// The model setup's plan buttons always add a sign-in, even when that provider already has accounts.
// Owns: regressions for new accounts, browser sign-in events, waiting, cancellation, the one test question after a sign-in
// (01.01.2027) and fixed action cells.
// Never: runs a real CLI, asks a real plan or reuses an existing account for the plan button.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { signal } from '@preact/signals';
import type { AccountTry } from '../../../src/shared/api/methods-providers.ts';
import { signInStopped, type Account, type DetectionReport } from '../../../src/shared/model/providers.ts';
import { accounts } from '../../../src/ui/lib/store.ts';
import { CLAUDE_FREE_TEXT, NO_CODEX_TEXT, noAnswerText, UNREAD_TEXT } from '../../../src/ui/onboarding/plan-answer.ts';
import { clearPlanSignInError, planFlow, planTileBusy, rowRefusal } from '../../../src/ui/onboarding/plan-status.ts';
import {
  GOOGLE_ALREADY, INSTALL_WAIT_MS, PLAN_LABELS, SIGN_IN_TEXT, START_WAIT_MS, TRY_WAIT_MS, cliMissing, installTooLong, startPlanSetup, startTooLong,
  type PlanEnv, type PlanProvider, type PlanRpc, type PlanView,
} from '../../../src/ui/onboarding/plan-setup.ts';

const account = (id: string, provider: string, extra: Partial<Account> = {}): Account =>
  ({ id, provider, label: `${provider} ${id}`, auth: 'cli', enabled: true, state: 'ok', priority: 0, detected: false, createdAt: 1, ...extra }) as Account;
const report = (clis: DetectionReport['clis']): DetectionReport => ({ clis, localServers: [], envKeys: [], checkedAt: 1 });
const missing = (provider: PlanProvider) => report([{ provider }]);
const installed = (provider: PlanProvider) => report([{ provider, path: `C:/bin/${provider}.exe` }]);
const SIGN_IN_URL = 'https://auth.openai.com/oauth/authorize?state=test';
/** The page accounts.login hands back when the person asks for it again. */
const RENEWED_URL = 'https://auth.openai.com/oauth/authorize?state=renewed';
const flush = () => new Promise((resolve) => setImmediate(resolve));
async function until(check: () => boolean, label: string): Promise<void> {
  for (let i = 0; i < 100 && !check(); i += 1) await flush();
  assert.ok(check(), label);
}

/** A flow over fake runtime calls, real signals and a fake focus (its listener lives exactly as long as the browser wait). */
function harness(options: { accounts?: Account[]; report?: DetectionReport | null; rpc?: Partial<PlanRpc> } = {}) {
  const accounts = signal<Account[]>(options.accounts ?? []);
  const calls: Array<[string, unknown]> = [];
  const views: PlanView[] = [];
  const failures = signal<Record<string, { message: string; at: number }>>({});
  const focus = new Set<() => void>();
  let waits = 0;
  const record = <T>(name: string, arg: unknown, answer: () => Promise<T>) => { calls.push([name, arg]); return answer(); };
  const rpc: PlanRpc = {
    add: (provider) => record<Awaited<ReturnType<PlanRpc['add']>>>('add', provider, () => options.rpc?.add?.(provider) ?? Promise.resolve({ ...account('acc_new', provider, { state: 'needs_login' }), signInUrl: SIGN_IN_URL })),
    recheck: () => record('recheck', undefined, () => Promise.resolve({})),
    login: (id) => record('login', id, () => Promise.resolve({ started: true, url: RENEWED_URL })),
    try: (id) => record<AccountTry>('try', id, () => options.rpc?.try?.(id) ?? Promise.resolve({ ok: true, ms: 900, model: 'small' })),
  };
  const env: PlanEnv = {
    rpc, accounts, report: () => options.report ?? null, failures,
    focus: (fire) => { waits += 1; focus.add(fire); return () => { focus.delete(fire); }; },
    show: (view) => views.push(view),
  };
  return { accounts, calls, views, focus, failures, waits: () => waits, env };
}

test('ChatGPT plan with a missing CLI: one add call installs and signs in (no separate install), the line says Installing until add answers', async () => {
  let answer: (() => void) | undefined;
  const h = harness({ report: missing('codex'), rpc: { add: (provider) => new Promise((resolve) => { answer = () => resolve({ ...account('acc_new', provider, { state: 'needs_login' }), signInUrl: SIGN_IN_URL }); }) } });
  const flow = startPlanSetup('codex', h.env);
  assert.deepEqual(h.calls, [['add', 'codex']], 'the runtime\'s add is the one install path');
  assert.deepEqual([h.views.length, h.views[0].step, h.views[0].text], [1, 'install', 'Installing the ChatGPT connection… (1–2 min)'], 'progress while add installs');
  answer!();
  await until(() => h.views.some((view) => view.url), 'the sign-in page came back');
  assert.deepEqual(h.calls, [['add', 'codex']]);
  const waiting = h.views.at(-1)!;
  assert.deepEqual([waiting.step, waiting.text, waiting.url], ['sign-in', SIGN_IN_TEXT, SIGN_IN_URL]);
  assert.equal(h.waits(), 1);
  assert.equal(h.focus.size, 1);
  [...h.focus][0]();
  assert.deepEqual(h.calls.at(-1), ['recheck', undefined]);
  h.accounts.value = [account('acc_new', 'codex', { state: 'needs_login' }), account('acc_other', 'openai', { auth: 'api_key' })];
  await flush();
  assert.equal(h.views.at(-1)!.step, 'sign-in', 'unrelated account changes leave the flow waiting');
  h.accounts.value = [account('acc_new', 'codex')];
  assert.deepEqual(await flow.done, { ok: true, accountId: 'acc_new' });
  assert.deepEqual(h.calls, [['add', 'codex'], ['recheck', undefined], ['try', 'acc_new']], 'the new account is asked once');
  const [checking, done] = h.views.slice(-2);
  assert.deepEqual([checking.step, checking.text, checking.tone, checking.url], ['check', 'Signed in. Checking that ChatGPT answers…', undefined, undefined]);
  assert.deepEqual([done.step, done.text, done.tone, done.url], ['done', 'ChatGPT account signed in, and it answers.', 'ok', undefined]);
  assert.equal(h.focus.size, 0);
});

test('on a phone (2.1.101): the program is asked for and fetched before the add, a no or a failure starts no sign-in', async () => {
  const size = { fetchMb: 155, keepMb: 415 };
  const onPhone = { ...report([{ provider: 'codex', download: size }]), phone: true as const };
  const order: unknown[] = [];
  const h = harness({ report: onPhone });
  h.env.fetch = async (provider, asked, tell) => { order.push([provider, asked, h.calls.length]); tell('Getting Codex: 5 of 155 MB'); return true; };
  const deadlines: number[] = [];
  h.env.deadline = (ms) => { deadlines.push(ms); return () => undefined; };
  const flow = startPlanSetup('codex', h.env);
  await until(() => h.waits() === 1, 'the sign-in waits for the browser');
  assert.deepEqual([order, h.calls], [[['codex', size, 0]], [['add', 'codex']]]);
  assert.ok(h.views.some((view) => view.step === 'install' && view.text === 'Getting Codex: 5 of 155 MB'));
  assert.ok(!h.views.some((view) => view.text.startsWith('Installing')), 'it is there already when the add runs');
  assert.deepEqual(deadlines, [START_WAIT_MS], 'the download has no deadline here');
  flow.cancel();

  const no = harness({ report: onPhone });
  no.env.fetch = async () => false;
  assert.deepEqual(await startPlanSetup('codex', no.env).done, { ok: false, reason: 'cancelled', message: '' });
  const full = harness({ report: onPhone });
  full.env.fetch = async () => { throw new Error('Not enough room on this phone.'); };
  assert.deepEqual(await startPlanSetup('codex', full.env).done, { ok: false, reason: 'install', message: 'Not enough room on this phone.' });
  assert.deepEqual([full.views.at(-1)!.text, full.views.at(-1)!.tone], ['Not enough room on this phone.', 'error']);
  assert.deepEqual([no.calls, full.calls], [[], []]);
});

test('both plan buttons add a new account in every existing account state, then add another on the next click', async () => {
  const states: Account['state'][] = ['ok', 'needs_login', 'cooling', 'error', 'disabled', 'unknown'];
  for (const provider of ['claude', 'codex'] as const) {
    for (const state of states) {
      const existing = account('acc_existing', provider, { state, enabled: state !== 'disabled', detected: true });
      let additions = 0;
      const h = harness({ report: installed(provider), accounts: [existing],
        rpc: { add: async () => account(`acc_new_${++additions}`, provider, { state: 'needs_login' }) } });
      for (let click = 1; click <= 2; click += 1) {
        const before = h.accounts.peek();
        const flow = startPlanSetup(provider, h.env);
        await until(() => h.waits() === click, `${provider}/${state}: click ${click} starts a sign-in`);
        assert.deepEqual(h.calls.filter(([name]) => name !== 'try'), Array.from({ length: click }, () => ['add', provider]), 'every click adds; existing accounts are never signed in');
        h.accounts.value = [...before, account(`acc_new_${click}`, provider)];
        assert.deepEqual(await flow.done, { ok: true, accountId: `acc_new_${click}` });
        assert.equal(h.views.at(-1)!.text, `${provider === 'codex' ? 'ChatGPT' : 'Claude'} account signed in, and it answers.`);
        assert.deepEqual(h.calls.at(-1), ['try', `acc_new_${click}`], 'only the new account is asked');
        assert.equal(h.accounts.peek()[0], existing, 'the existing account stays untouched');
      }
      assert.equal(h.focus.size, 0);
    }
  }
});

test('while the sign-in waits for the browser the plan tile is clickable again; install and start keep it busy (Stanislaus 20.12.2026)', async () => {
  let answer: (() => void) | undefined;
  const h = harness({ report: missing('codex'), rpc: { add: (provider) => new Promise((resolve) => { answer = () => resolve({ ...account('acc_new', provider, { state: 'needs_login' }), signInUrl: SIGN_IN_URL }); }) } });
  const flow = startPlanSetup('codex', h.env);
  assert.equal(h.views[0].browser, undefined, 'installing: not yet in the browser');
  assert.equal(planTileBusy({ running: 'codex', view: h.views[0] }, 'codex'), true, 'a click during the install stays disabled');
  answer!();
  await until(() => h.focus.size === 1, 'waiting for the browser');
  const waiting = h.views.at(-1)!;
  assert.equal(waiting.browser, true);
  assert.equal(planTileBusy({ running: 'codex', view: waiting }, 'codex'), false, 'a closed browser: the button opens a fresh sign-in');
  assert.equal(planTileBusy({ running: 'codex', view: waiting }, 'claude'), false);
  assert.equal(planTileBusy({ running: 'codex', view: { ...waiting, provider: 'claude' } }, 'codex'), true, 'another plan\'s wait frees only its own tile');
  assert.equal(planTileBusy({ running: null, view: undefined }, 'codex'), false);
  flow.cancel();
  await flow.done;
  assert.ok(readFileSync(path.resolve(import.meta.dirname, '..', '..', '..', 'src', 'ui', 'settings', 'ModelSetup.tsx'), 'utf8').includes('planTileBusy(flow, tile)'), 'the tile asks planTileBusy');
});

test('a sign-in without a printed page keeps the inert link cell', async () => {
  const h = harness({ rpc: { add: async () => account('acc_new', 'codex', { state: 'needs_login' }) } });
  const flow = startPlanSetup('codex', h.env);
  await until(() => h.focus.size === 1, 'waiting');
  assert.equal(h.views.at(-1)!.url, undefined);
  flow.cancel();
  await flow.done;
});

test('a sign-in that cannot start shows the runtime error', async () => {
  const h = harness({ rpc: { add: async () => { throw new Error('Could not start the sign-in.'); } } });
  assert.deepEqual(await startPlanSetup('codex', h.env).done, { ok: false, reason: 'sign-in', message: 'Could not start the sign-in.' });
  assert.equal(h.views.at(-1)!.tone, 'error');
  assert.deepEqual(h.calls, [['add', 'codex']]);
});

test('a sign-in already completed by the add result or an earlier event skips the wait and never tests an answer', async () => {
  for (const eventFirst of [false, true]) {
    const h = harness();
    h.env.rpc.add = async () => {
      if (eventFirst) h.accounts.value = [account('acc_new', 'claude')];
      return account('acc_new', 'claude', { state: eventFirst ? 'needs_login' : 'ok' });
    };
    assert.deepEqual(await startPlanSetup('claude', h.env).done, { ok: true, accountId: 'acc_new' });
    assert.equal(h.waits(), 0);
    assert.equal(h.views.at(-1)!.text, 'Claude account signed in, and it answers.');
  }
});

test('Claude Free: signed in, and the line says at once why it cannot work and what to do, without a question', async () => {
  const h = harness();
  const flow = startPlanSetup('claude', h.env);
  await until(() => h.focus.size === 1, 'waiting');
  h.accounts.value = [account('acc_new', 'claude', { state: 'error', plan: 'free' })];
  assert.deepEqual(await flow.done, { ok: false, reason: 'plan', message: CLAUDE_FREE_TEXT });
  const last = h.views.at(-1)!;
  assert.deepEqual([last.text, last.tone, last.refused, last.accountId], ['Signed in, but Claude Code needs a Claude Pro or Max plan. Upgrade, or pick another AI.', 'error', 'check', 'acc_new']);
  assert.deepEqual(h.calls, [['add', 'claude']]);
});

/** One sign-in whose test question gets `answers`, one after another. */
async function asked(provider: PlanProvider, answers: Array<AccountTry | Error>, extra: Partial<Account> = {}) {
  const h = harness({ report: installed(provider), rpc: { try: async () => { const next = answers.shift()!; if (next instanceof Error) throw next; return next; } } });
  const flow = startPlanSetup(provider, h.env);
  await until(() => h.focus.size === 1, 'waiting');
  h.accounts.value = [account('acc_new', provider, extra)];
  return { h, result: await flow.done, last: h.views.at(-1)! };
}

test('a plan too small to run agents is named as the reason, with the next step', async () => {
  const chatgpt = await asked('codex', [{ ok: false, reason: 'plan', why: 'plan', message: 'To use Codex with your ChatGPT plan, upgrade to Plus.' }]);
  assert.deepEqual(chatgpt.result, { ok: false, reason: 'plan', message: NO_CODEX_TEXT });
  assert.deepEqual([chatgpt.last.text, chatgpt.last.tone, chatgpt.last.refused], [NO_CODEX_TEXT, 'error', 'turn']);
  const claude = await asked('claude', [{ ok: false, reason: 'plan', message: 'Claude Code needs a paid plan.' }]);
  assert.equal(claude.last.text, CLAUDE_FREE_TEXT);
});

test('no network, a used-up limit, a slow answer or a lost connection never reads as a wrong plan: the sign-in stands', async () => {
  const cases: Array<[AccountTry | Error, string]> = [
    [{ ok: false, reason: 'limit', message: 'The plan limit is used up until 14:00.' }, 'Signed in. The plan limit is used up until 14:00.'],
    [{ ok: false, reason: 'error', message: 'No network.' }, noAnswerText('No network.')],
    [{ ok: false, reason: 'error', message: 'No answer within 60 s.' }, noAnswerText('No answer within 60 s.')],
    [new Error('The connection closed.'), noAnswerText('The connection closed.')],
  ];
  for (const [answer, text] of cases) {
    const { h, result, last } = await asked('codex', [answer]);
    assert.deepEqual(result, { ok: true, accountId: 'acc_new' }, text);
    assert.deepEqual([last.step, last.text, last.tone, last.refused], ['done', text, undefined, undefined]);
    assert.equal(h.calls.filter(([name]) => name === 'try').length, 1, 'asked once');
  }
});

test('a fresh plan whose quota is not read yet: one status check, then the question again; still unread says so', async () => {
  const paid: AccountTry = { ok: false, reason: 'paid', message: 'held' };
  const read = await asked('codex', [paid, { ok: true, ms: 800, model: 'small' }]);
  assert.deepEqual(read.h.calls.slice(1).map(([name]) => name), ['try', 'recheck', 'try']);
  assert.equal(read.last.tone, 'ok');
  const unread = await asked('codex', [paid, paid]);
  assert.deepEqual([unread.last.text, unread.last.tone, unread.result.ok], [UNREAD_TEXT, undefined, true]);
});

test('the question hangs: its deadline ends it and the sign-in stands; a cancel meanwhile says nothing more', async () => {
  const never = () => new Promise<never>(() => {});
  const h = harness({ report: installed('codex'), rpc: { add: async () => account('acc_new', 'codex'), try: never } });
  const deadlines: Array<{ ms: number; fire: () => void }> = [];
  const flow = startPlanSetup('codex', { ...h.env, deadline: (ms, fire) => { deadlines.push({ ms, fire }); return () => {}; } });
  await until(() => h.calls.some(([name]) => name === 'try'), 'asked');
  assert.equal(deadlines.at(-1)!.ms, TRY_WAIT_MS);
  deadlines.at(-1)!.fire();
  assert.deepEqual(await flow.done, { ok: true, accountId: 'acc_new' });
  assert.match(h.views.at(-1)!.text, /^Signed in, but the test question got no answer: /);

  let answer: ((value: AccountTry) => void) | undefined;
  const left = harness({ report: installed('codex'), rpc: { add: async () => account('acc_new', 'codex'), try: () => new Promise((resolve) => { answer = resolve; }) } });
  const gone = startPlanSetup('codex', left.env);
  await until(() => answer !== undefined, 'asked');
  gone.cancel();
  const shown = left.views.length;
  answer!({ ok: false, reason: 'plan', message: 'x' });
  assert.deepEqual(await gone.done, { ok: false, reason: 'cancelled', message: '' });
  assert.equal(left.views.length, shown);
});

test('a passing status-check error keeps waiting for the sign-in event', async () => {
  const h = harness();
  const flow = startPlanSetup('codex', h.env);
  await until(() => h.focus.size === 1, 'waiting');
  h.accounts.value = [account('acc_new', 'codex', { state: 'error' })];
  await flush();
  assert.equal(h.views.at(-1)!.step, 'sign-in');
  assert.equal(h.focus.size, 1, 'still waiting');
  h.accounts.value = [account('acc_new', 'codex', { state: 'cooling' })];
  assert.deepEqual(await flow.done, { ok: true, accountId: 'acc_new' });
  assert.deepEqual(h.calls, [['add', 'codex'], ['try', 'acc_new']]);
});

test('the runtime\'s stop ends the wait with its reason and "Start again"; the card keeps no clock of its own (Vera 08.12.2026)', async () => {
  const h = harness();
  const flow = startPlanSetup('codex', h.env);
  await until(() => h.focus.size === 1, 'waiting');
  const text = 'Sign-in stopped after waiting 5 minutes. Press Start again and use the new link – an older link no longer works.';
  assert.equal(signInStopped(5 * 60_000), text);
  h.failures.value = { acc_new: { message: text, at: 1 } }; // account.sign_in_failed from the runtime's clock
  assert.deepEqual(await flow.done, { ok: false, reason: 'sign-in', message: text });
  const last = h.views.at(-1)!;
  assert.deepEqual([last.text, last.tone, last.url, last.retry], [text, 'error', undefined, true]);
  assert.equal(h.focus.size, 0);
  assert.equal(await flow.again(), undefined, 'after the end: nothing');
  assert.deepEqual(h.calls, [['add', 'codex']]);
  const shown = h.views.length;
  h.accounts.value = [account('acc_new', 'codex')];
  await flush();
  assert.equal(h.views.length, shown, 'a late sign-in starts nothing');
  assert.deepEqual(h.calls, [['add', 'codex']]);
});

test('opening the sign-in page again asks the runtime and opens the page it hands back (Sara, Vera 08.12.2026)', async () => {
  const h = harness();
  const flow = startPlanSetup('codex', h.env);
  await until(() => h.focus.size === 1, 'waiting');
  assert.equal(await flow.again(), RENEWED_URL, 'the page accounts.login returns, not the one the card holds');
  assert.deepEqual(h.calls.at(-1), ['login', 'acc_new'], 'the runtime starts its wait over');
  assert.equal(h.focus.size, 1, 'still waiting');
  h.accounts.value = [account('acc_new', 'codex')];
  assert.deepEqual(await flow.done, { ok: true, accountId: 'acc_new' });
});

test('"Start again" on the same entry drops the old reason its row shows; a new one still ends the flow', async () => {
  const h = harness();
  const old = { message: signInStopped(5 * 60_000), at: 1 };
  h.failures.value = { acc_new: old }; // the stopped attempt before: add answers with that entry again
  const forgotten: string[] = [];
  const forget = (id: string) => { forgotten.push(id); h.failures.value = {}; };
  const flow = startPlanSetup('codex', { ...h.env, forget });
  await until(() => h.focus.size === 1, 'waiting');
  assert.deepEqual(forgotten, ['acc_new']);
  h.failures.value = { acc_new: { ...old, at: 2 } };
  assert.equal((await flow.done).ok, false);
  assert.deepEqual(forgotten, ['acc_new']);
});

test('a late sign-in clears only its own expired error, and retrying clears it immediately', async () => {
  const h = harness();
  const waiting = account('acc_new', 'claude', { state: 'needs_login' });
  accounts.value = [waiting];
  try {
    const flow = startPlanSetup('claude', { ...h.env, accounts, show: (view) => { planFlow.value = { running: null, view }; } });
    await until(() => h.focus.size === 1, 'waiting for the browser');
    h.failures.value = { acc_new: { message: signInStopped(5 * 60_000), at: 1 } };
    await flow.done;
    const error = planFlow.peek().view;
    assert.equal(error?.text, signInStopped(5 * 60_000));
    const other = account('acc_other', 'claude');
    accounts.value = [waiting, other];
    assert.equal(planFlow.peek().view, error, 'a different login with the same provider did not fix this one');
    accounts.value = [{ ...waiting, state: 'ok' }, other];
    assert.equal(planFlow.peek().view, undefined, 'late success clears the error without another plan-button click');
    accounts.value = [waiting, other];
    assert.equal(planFlow.peek().view, undefined, 'signing out again does not restore an old failure');
    planFlow.value = { running: null, view: error };
    clearPlanSignInError(other.id);
    assert.equal(planFlow.peek().view, error);
    clearPlanSignInError(waiting.id);
    assert.equal(planFlow.peek().view, undefined, 'the existing row can retry before the runtime answers');
  } finally {
    planFlow.value = { running: null };
    accounts.value = [];
  }
});

test('install failure: add\'s own install error reaches the line; Claude uses its own installer name', async () => {
  const h = harness({ report: missing('codex'), rpc: { add: async () => { throw new Error('Could not install Codex. Check your connection and try again.'); } } });
  assert.deepEqual(await startPlanSetup('codex', h.env).done, { ok: false, reason: 'install', message: 'Could not install Codex. Check your connection and try again.' });
  assert.deepEqual(h.calls, [['add', 'codex']]);
  assert.deepEqual([h.views.at(-1)!.step, h.views.at(-1)!.tone], ['install', 'error']);
  const claude = harness({ report: missing('claude'), rpc: { add: async () => account('acc_new', 'claude') } });
  await startPlanSetup('claude', claude.env).done;
  assert.equal(claude.views[0].text, 'Installing the Claude connection… (1–2 min)');
});

test('cancel while waiting stops the flow and shows nothing more', async () => {
  const h = harness();
  const flow = startPlanSetup('codex', h.env);
  await until(() => h.focus.size === 1, 'waiting');
  const shown = h.views.length;
  flow.cancel();
  assert.deepEqual(await flow.done, { ok: false, reason: 'cancelled', message: '' });
  assert.equal(h.views.length, shown);
  assert.equal(h.focus.size, 0);
});

test('cancelling during installation shows nothing more and waits for no sign-in', async () => {
  let addDone: (() => void) | undefined;
  const h = harness({ report: missing('codex'), rpc: { add: (provider) => new Promise((resolve) => { addDone = () => resolve(account('acc_new', provider, { state: 'needs_login' })); }) } });
  const flow = startPlanSetup('codex', h.env);
  flow.cancel();
  addDone!();
  assert.deepEqual(await flow.done, { ok: false, reason: 'cancelled', message: '' });
  assert.deepEqual([h.calls, h.views.length, h.waits()], [[['add', 'codex']], 1, 0]);
});

test('a removed sign-in ends the wait', async () => {
  const h = harness();
  const flow = startPlanSetup('codex', h.env);
  await until(() => h.focus.size === 1, 'waiting');
  h.accounts.value = [account('acc_new', 'codex', { state: 'needs_login' })];
  h.accounts.value = [];
  assert.deepEqual(await flow.done, { ok: false, reason: 'sign-in', message: 'The sign-in was removed – try again.' });
});

test('only an explicitly missing CLI triggers installation', () => {
  assert.equal(cliMissing(missing('codex'), 'codex'), true);
  assert.equal(cliMissing(installed('codex'), 'codex'), false);
  assert.equal(cliMissing(report([]), 'codex'), false, 'not listed: adding lets the runtime decide');
  assert.equal(cliMissing(null, 'claude'), false);
});

test('AF-024: a refused sign-in ends the flow with its reason, also one that arrived before add answered', async () => {
  const failures = signal<Record<string, { message: string; at: number }>>({});
  const h = harness({ report: installed('antigravity'), rpc: { add: async () => {
    failures.value = { acc_new: { message: 'Google refused it.', at: 1 } };
    return account('acc_new', 'antigravity', { state: 'needs_login' });
  } } });
  const flow = startPlanSetup('antigravity', { ...h.env, failures });
  assert.deepEqual(await flow.done, { ok: false, reason: 'sign-in', message: 'Google refused it.' });
  assert.equal(h.focus.size, 0);
});

test('AF-024: an install or a sign-in start that never answers ends in a clear error; a missing program gets one combined deadline', async () => {
  const never = () => new Promise<never>(() => {});
  for (const [rpc, report, ms, text] of [
    [{ add: never }, missing('antigravity'), INSTALL_WAIT_MS + START_WAIT_MS, installTooLong('antigravity')],
    [{ add: never }, installed('antigravity'), START_WAIT_MS, startTooLong('antigravity')],
  ] as const) {
    const h = harness({ report, rpc });
    const deadlines: Array<{ ms: number; fire: () => void }> = [];
    const flow = startPlanSetup('antigravity', { ...h.env, deadline: (after, fire) => { deadlines.push({ ms: after, fire }); return () => {}; } });
    await until(() => deadlines.length === 1, 'a deadline runs');
    assert.equal(deadlines[0].ms, ms);
    deadlines[0].fire();
    assert.equal((await flow.done as { message: string }).message, text);
  }
});

test('Google plan: a second click names the sign-in this PC already has', async () => {
  const existing = account('acc_g', 'antigravity');
  const h = harness({ report: installed('antigravity'), accounts: [existing], rpc: { add: async () => existing } });
  assert.deepEqual(await startPlanSetup('antigravity', h.env).done, { ok: true, accountId: 'acc_g' });
  assert.equal(h.views.at(-1)!.text, GOOGLE_ALREADY);
  assert.ok(!h.calls.some(([name]) => name === 'try'), 'a plan that was there before is not asked again');
});

test('the model setup keeps one tile per provider and the reserved sign-in link cell', () => {
  const ui = path.resolve(import.meta.dirname, '..', '..', '..', 'src', 'ui');
  const read = (file: string) => readFileSync(path.join(ui, file), 'utf8');
  assert.deepEqual(PLAN_LABELS, { claude: 'Claude plan', codex: 'ChatGPT plan', antigravity: 'Google plan' });
  assert.doesNotMatch(read('onboarding/plan-actions.tsx'), /PlanButtons|PlanSignIn/, 'the tiles replaced the plan buttons');
  const setup = read('settings/ModelSetup.tsx');
  for (const part of ['class="model-setup-tiles"', "'API key'", "'Local server'", 'aria-busy={working}', '<SignInLink url=']) assert.ok(setup.includes(part), part);
  assert.doesNotMatch(setup, /Add a connection|Best connected model/);
  const link = read('onboarding/sign-in-link.tsx');
  assert.ok(link.includes('class={`first-run-link inert${extra}`} aria-hidden="true">{OPEN_SIGN_IN}'), 'the placeholder holds the same text');
  const card = read('onboarding/AiCard.tsx');
  assert.ok(card.includes('disabled={busy !== null}') && card.includes('{without ? CONTINUE_WITHOUT_AI : ') && !card.includes('Skip'), 'no dead end without a usable model: the button says so and goes on');
  assert.ok(card.includes('<ModelSetup connections />'), 'first run and Settings share the setup');
  assert.doesNotMatch(setup, /uses=|\bdecision\b|\bembeddings\b/i);
  assert.ok(setup.includes('<ConnectionForm '));
});


test('a later sign-in clears the stopped plan line when its old account is gone', () => {
  accounts.value = [];
  planFlow.value = { running: null, view: { provider: 'codex', step: 'sign-in', text: 'Stopped', tone: 'error', retry: true, accountId: 'old' } };
  accounts.value = [account('new', 'codex')];
  assert.equal(planFlow.value.view, undefined);
  accounts.value = [];
});

test('a plan refused on the card: the line goes once that plan works, is removed, or is switched on again', () => {
  const hold = { reason: 'billing' as const, why: 'plan' as const, since: 1 };
  const view = (provider: string, refused: 'check' | 'turn'): PlanView => ({ provider: provider as PlanProvider, step: 'check', text: 'no', tone: 'error', accountId: 'acc_p', refused });
  const other = account('acc_o', 'claude');
  const held = account('acc_p', 'codex', { state: 'disabled', enabled: false, hold });
  const free = account('acc_p', 'claude', { state: 'error', plan: 'free' });
  for (const [refused, before, after, label] of [
    ['check', free, [account('acc_p', 'claude')], 'upgraded'], ['check', free, [other], 'removed'],
    ['turn', held, [other], 'removed'], ['turn', held, [account('acc_p', 'codex')], 'switched on again'],
  ] as const) {
    accounts.value = [refused === 'check' ? before : account('acc_p', before.provider), other]; // a hold may arrive after the answer
    planFlow.value = { running: null, view: view(before.provider, refused) };
    accounts.value = [before, other];
    assert.ok(planFlow.value.view, `${label}: the refusal still holds`);
    accounts.value = [...after];
    assert.equal(planFlow.value.view, undefined, label);
  }
  accounts.value = [];
});

test('another provider or a running flow does not clear the stopped line', () => {
  accounts.value = [];
  const view: PlanView = { provider: 'codex', step: 'sign-in', text: 'Stopped', tone: 'error', retry: true, accountId: 'old' };
  planFlow.value = { running: null, view };
  accounts.value = [account('other', 'claude')];
  assert.equal(planFlow.value.view, view);
  planFlow.value = { running: 'codex', view };
  accounts.value = [account('old', 'codex')];
  assert.equal(planFlow.value.view, view);
  planFlow.value = { running: null };
  accounts.value = [];
});

test('the stopped line shows once: the card says it, the account row stays silent for the same line (a tester, 0.3.52)', () => {
  const stopped = signInStopped(5 * 60_000);
  const failures = { acc_new: { message: stopped } };
  const row = { id: 'acc_new', state: 'needs_login' };
  const card = { provider: 'claude', step: 'sign-in', text: stopped, tone: 'error', accountId: 'acc_new', retry: true } as const;
  assert.equal(rowRefusal(row, failures, card), undefined, 'the card holds this line: one line, not two');
  assert.equal(rowRefusal(row, failures, undefined), stopped, 'no card line (a remount, another flow): the row still says why');
  assert.equal(rowRefusal(row, failures, { ...card, accountId: 'acc_other' }), stopped, 'the card speaks for another account');
  assert.equal(rowRefusal(row, failures, { ...card, text: 'Reworded later.' }), undefined, 'the card speaks for this account, whatever its words');
  assert.equal(rowRefusal(row, failures, { ...card, tone: 'ok' }), stopped, 'a card without an error line: the row says why');
  assert.equal(rowRefusal({ ...row, state: 'ok' }, failures, undefined), undefined, 'a signed-in account shows no old refusal');
});

test('the stopped line tells the person to press Start again and use the new link (a mail link opened after the stop is dead)', () => {
  for (const minutes of [5, 15]) {
    assert.equal(signInStopped(minutes * 60_000), `Sign-in stopped after waiting ${minutes} minutes. Press Start again and use the new link – an older link no longer works.`);
  }
});
